// Las pruebas nunca mandan un mail de verdad
process.env.EMAIL_TRANSPORTE = 'simulado';
// Timeout de bloqueo para la prueba de concurrencia
process.env.LOCK_TIMEOUT = '15s';

import { test } from 'node:test';
import assert from 'node:assert';
import bcrypt from 'bcryptjs';
import { sign } from 'hono/jwt';
import { pool } from '../functions/db.ts';
import { clienteSano } from './conexion.ts';
import app from '../functions/api.ts';
import { JWT_SECRET } from '../functions/config.ts';
import { aWindows1252 } from '../functions/compras/csvSolicitud.ts';
import { COLUMNAS_COSTOS, type ColumnaCostos } from '../functions/compras/leerCostos.ts';

// Identificación estricta de la rama de Neon
const dbUrl = process.env.DATABASE_URL || '';
const testBranchId = process.env.NEON_TEST_BRANCH_ID;

if (!testBranchId || !dbUrl.includes(testBranchId) || dbUrl.includes('ep-broad-fog-b5p3znyl')) {
  console.error('===============================================================');
  console.error(' BLOQUEO DE SEGURIDAD (REPOSICION TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

async function tokenDe(u: { id: number; legajo: string }) {
  return sign(
    { sub: String(u.id), legajo: u.legajo, sv: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
    JWT_SECRET,
    'HS256'
  );
}

interface Respuesta {
  status: number;
  cuerpo: any;
}

async function pedir(method: string, path: string, token: string | null, body?: unknown): Promise<Respuesta> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await app.request(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const texto = await r.text();
  let cuerpo: any = texto;
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    // no es JSON
  }
  return { status: r.status, cuerpo };
}

type Fila = Partial<Record<ColumnaCostos, string>>;

interface Renglon {
  int?: number | null;
  req?: number;
  codigo?: string;
  descripcion?: string;
  cantidad?: number;
  unitario: number;
}
interface Comprobante {
  tipo?: 'FC' | 'ND' | 'NC' | 'RI';
  numero: number;
  /** Días atrás; por omisión, 1. */
  hace?: number;
  /** El del catálogo, o uno que no está. */
  proveedor?: { codigo: string; cuit: string; nombre: string };
  renglones: Renglon[];
}

test('Etapa CO7 — Reponer stock (ST-01 a ST-13)', async (t) => {
  let client = await pool.connect();

  const suf = Date.now();
  const createdPlantaIds: number[] = [];
  const createdSectorIds: number[] = [];
  const createdMaquinaIds: number[] = [];
  const createdUsuarioIds: number[] = [];
  const createdProveedorIds: number[] = [];
  const createdRepuestoIds: number[] = [];

  const inicio = (await client.query(
    'SELECT compras_email, zona_horaria, actualizado_en FROM configuracion_sistema WHERE id = 1'
  )).rows[0];

  try {
    const COMPRAS = `compras_${suf}@sistema.test`;
    const ponerCompras = (email: string | null) =>
      client.query('UPDATE configuracion_sistema SET compras_email = $1 WHERE id = 1', [email]);
    /** Con el circuito apagado, y prendido otra vez al terminar. */
    async function apagado<T>(hacer: () => Promise<T>): Promise<T> {
      await ponerCompras(null);
      try {
        return await hacer();
      } finally {
        await ponerCompras(COMPRAS);
      }
    }
    await ponerCompras(COMPRAS);

    const passHash = await bcrypt.hash('pass123', 10);
    const perfil = async (nombre: string) =>
      Number((await client.query('SELECT id FROM perfiles WHERE nombre = $1', [nombre])).rows[0].id);
    const hoy = String((await client.query(`SELECT to_char(hoy_instalacion(), 'YYYY-MM-DD') AS d`)).rows[0].d);
    const haceDias = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

    const plId = Number((await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`ST_PL_${suf}`])).rows[0].id);
    createdPlantaIds.push(plId);
    async function crearSector(nombre: string) {
      const id = Number((await client.query(
        'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`${nombre} ${suf}`, plId]
      )).rows[0].id);
      createdSectorIds.push(id);
      const maquina = Number((await client.query(
        'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
        [`ST${id}-${suf}`, 'Máquina de prueba', id]
      )).rows[0].id);
      createdMaquinaIds.push(maquina);
      return { id, maquina };
    }
    const S1 = await crearSector('Sector ST');

    async function crearUsuario(clave: string, perfilNombre: string) {
      const legajo = `ST_${clave}_${suf}`;
      const id = Number((await client.query(
        `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
         VALUES ($1, $2, 'Prueba', $3, $4, TRUE, 1) RETURNING id`,
        [legajo, clave, passHash, await perfil(perfilNombre)]
      )).rows[0].id);
      createdUsuarioIds.push(id);
      await client.query('INSERT INTO usuario_sector (usuario_id, sector_id) VALUES ($1, $2)', [id, S1.id]);
      return { id, legajo, token: await tokenDe({ id, legajo }) };
    }
    const A = await crearUsuario('Admin', 'ADMINISTRADOR');
    const R = await crearUsuario('Resp', 'RESPONSABLE_MANTENIMIENTO');
    const O = await crearUsuario('Oper', 'OPERARIO');
    const S = await crearUsuario('Stock', 'OPERARIO');

    async function crearProveedor(nombre: string, clave: string) {
      const codigo = `${clave}${suf}`;
      const r = await pedir('POST', '/api/proveedores', A.token, { nombre: `${nombre} ${suf}`, codigo_externo: codigo });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      createdProveedorIds.push(Number(r.cuerpo.id));
      return { id: Number(r.cuerpo.id), codigo, cuit: `${createdProveedorIds.length}0${String(suf).slice(-9)}`, nombre: `${nombre} ${suf}` };
    }
    const provA = await crearProveedor('Rodamientos Ejemplo', 'PA');
    const provB = await crearProveedor('Bobinados Ejemplo', 'PB');
    const provFuera = { codigo: `PX${suf}`, cuit: `90${String(suf).slice(-9)}`, nombre: `Ferretería Ejemplo ${suf}` };

    // Los archivos del sistema contable
    const N = Number(String(suf).slice(-7)) * 100; // números de comprobante de esta corrida
    let siguiente = 0;
    const numero = () => N + ++siguiente;
    const importe = (n: number) => n.toFixed(2).replace('.', ',');
    const filasDe = (c: Comprobante): Fila[] => {
      const tipo = c.tipo ?? 'FC';
      const prov = tipo === 'RI' ? null : (c.proveedor ?? provA);
      const signo = tipo === 'NC' ? -1 : 1;
      return c.renglones.map((r, i) => ({
        tipo,
        letra: tipo === 'RI' ? '' : 'A',
        punto_venta: tipo === 'RI' ? '0' : '3',
        numero: String(c.numero),
        fecha: haceDias(c.hace ?? 1).split('-').reverse().join('/'),
        proveedor_codigo: prov?.codigo ?? '',
        proveedor_cuit: prov?.cuit ?? '',
        proveedor_nombre: prov?.nombre ?? '',
        renglon: String(i + 1),
        intervencion: r.int ? String(r.int) : '',
        requerimiento: r.req ? String(r.req) : '',
        articulo_codigo: r.codigo ?? '',
        descripcion: r.descripcion ?? 'Artículo de prueba',
        cantidad: String(signo * (r.cantidad ?? 1)),
        costo_unitario: importe(r.unitario),
        costo_total: importe(signo * (r.cantidad ?? 1) * r.unitario),
      }));
    };
    async function subir(comprobantes: Comprobante[], simular = false): Promise<Respuesta> {
      const filas = comprobantes.flatMap(filasDe);
      const bytes = aWindows1252(
        [COLUMNAS_COSTOS.join(';'), ...filas.map((f) => COLUMNAS_COSTOS.map((k) => f[k] ?? '').join(';'))].join('\r\n') + '\r\n'
      );
      const formulario = new FormData();
      formulario.append('archivo', new File([new Uint8Array(bytes)], `costos-${suf}.csv`, { type: 'text/csv' }));
      const r = await app.request(`/api/costos-recibidos/importaciones${simular ? '?simular=true' : ''}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${A.token}` },
        body: formulario,
      });
      return { status: r.status, cuerpo: JSON.parse(await r.text()) };
    }
    /** Importa y comprueba que entró todo. */
    async function importar(...comprobantes: Comprobante[]) {
      const r = await subir(comprobantes);
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      assert.deepStrictEqual([r.cuerpo.nuevos, r.cuerpo.con_error], [comprobantes.length, 0], JSON.stringify(r.cuerpo));
      return r.cuerpo;
    }

    /** La respuesta, comprobando el estado HTTP. */
    async function ok(r: Promise<Respuesta>, status = 200): Promise<any> {
      const x = await r;
      assert.strictEqual(x.status, status, JSON.stringify(x.cuerpo));
      return x.cuerpo;
    }
    const falla = async (r: Promise<Respuesta>, status: number, codigo: string, caso = '') => {
      const x = await r;
      assert.deepStrictEqual([x.status, x.cuerpo.codigo], [status, codigo], `${caso} ${JSON.stringify(x.cuerpo)}`);
      return x.cuerpo;
    };
    const enDias = (n: number) => haceDias(-n);
    const url = (int: number, resto: string) => `/api/intervenciones/${int}/${resto}`;

    async function crearIntervencion(maquinaId = S1.maquina) {
      const id = Number((await ok(pedir('POST', '/api/intervenciones', A.token, { maquina_id: maquinaId, descripcion: 'Falla prueba ST', detiene_maquina: false }), 201)).id);
      await ok(pedir('POST', url(id, 'iniciar'), A.token, { estado_esperado: 'PENDIENTE' }));
      return id;
    }
    let numeroRepuesto = 0;
    /** Un repuesto del catálogo: lleva stock salvo que se diga otra cosa. */
    async function crearRepuesto(o: Record<string, unknown> = {}) {
      numeroRepuesto++;
      const nombre = `Repuesto ST ${String(numeroRepuesto).padStart(2, '0')} ${suf}`;
      const r = await ok(
        pedir('POST', '/api/repuestos', A.token, { nombre, codigo: `ST${numeroRepuesto}-${suf}`, unidad: 'unidad', lleva_stock: true, ...o }),
        201
      );
      createdRepuestoIds.push(Number(r.id));
      return Number(r.id);
    }
    const ficha = async (id: number) => {
      const r = (await client.query('SELECT cantidad_disponible, costo_unitario FROM repuestos WHERE id = $1', [id])).rows[0];
      return { hay: Number(r.cantidad_disponible), costo: Number(r.costo_unitario) };
    };
    /** La reposición de los repuestos de la prueba, por id. */
    async function reposicion(dias = 30, token = A.token): Promise<Map<number, any>> {
      const r = await ok(pedir('GET', `/api/repuestos/reposicion?dias=${dias}`, token));
      return new Map(r.repuestos.map((x: any) => [x.repuesto.id, x]));
    }
    const pedirStock = (renglones: unknown[], extra: Record<string, unknown> = {}, token = A.token) =>
      pedir('POST', '/api/requerimientos', token, { renglones, ...extra });
    /** Un requerimiento para stock: su número y sus pedidos, en orden. */
    async function requerimiento(...renglones: [number, number][]) {
      const s = await ok(pedirStock(renglones.map(([repuesto_id, cantidad]) => ({ repuesto_id, cantidad }))), 201);
      const pedidos = (await client.query('SELECT id FROM pedidos_repuesto WHERE solicitud_id = $1 ORDER BY id', [s.id])).rows.map((p) => Number(p.id));
      return { req: Number(s.id), pedidos };
    }
    const recibir = (req: number, pedido: number, body: unknown, token = A.token) =>
      pedir('POST', `/api/requerimientos/${req}/pedidos/${pedido}/recibir`, token, body);
    const cancelar = (req: number, pedido: number, body: unknown = { motivo: 'No hace falta' }, token = A.token) =>
      pedir('POST', `/api/requerimientos/${req}/pedidos/${pedido}/cancelar`, token, body);
    const ver = (id: number, token = A.token) => pedir('GET', `/api/requerimientos/${id}`, token);
    const listar = (params: Record<string, string | number>, token = A.token) =>
      pedir('GET', `/api/requerimientos?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`, token);

    /** Los renglones de un comprobante, como los ve la API. */
    async function renglonesDe(num: number): Promise<any[]> {
      const { comprobantes } = await ok(pedir('GET', `/api/costos-recibidos/comprobantes?limit=100`, A.token));
      // Los de la prueba son los últimos
      return comprobantes.find((c: any) => c.numero === num).renglones;
    }
    const decidir = (renglon: number, body: unknown) => pedir('PUT', `/api/costos-recibidos/renglones/${renglon}/asignacion`, A.token, body);

    let numeroPlan = 0;
    async function crearPlan(maquinaId: number, tareas: unknown[]) {
      const r = await ok(
        pedir('POST', '/api/planes', A.token, { maquina_id: maquinaId, nombre: `Plan ST ${++numeroPlan}`, anticipacion_dias: 7, tareas }),
        201
      );
      return { id: Number(r.id), tareas: r.tareas.map((x: any) => Number(x.id)) as number[] };
    }
    const tarea = (repuestoId: number, cantidad: number, extra: Record<string, unknown>) => ({
      accion: 'Cambiar el repuesto',
      repuestos: [{ repuesto_id: repuestoId, cantidad }],
      ...extra,
    });
    const mensual = (primera: string) => ({ frecuencia_valor: 1, frecuencia_unidad: 'MESES', primera_fecha: primera });

    // =========================================================================
    await t.test('ST-01: Las columnas, con un ejemplo de cada filtro', async () => {
      const falta = await crearRepuesto({ stock_inicial: 2, stock_minimo: 5, proveedor_id: provA.id });
      const justo = await crearRepuesto({ stock_inicial: 5, stock_minimo: 5 });
      const quedaJusto = await crearRepuesto({ stock_inicial: 6, stock_minimo: 5 });
      const sinMinimo = await crearRepuesto({ stock_inicial: 1 });
      const sobra = await crearRepuesto({ stock_inicial: 20, stock_minimo: 5 });
      const sinStock = await crearRepuesto({ lleva_stock: false });
      const inactivo = await crearRepuesto({ stock_inicial: 1, stock_minimo: 5 });
      await client.query('UPDATE repuestos SET activo = FALSE WHERE id = $1', [inactivo]);
      await crearPlan(S1.maquina, [tarea(quedaJusto, 3, mensual(enDias(5))), tarea(sinMinimo, 4, mensual(enDias(5)))]);

      const filas = await reposicion();
      const cuentas = (id: number) => {
        const f = filas.get(id);
        return [f.hay, f.minimo, f.ya_pedido, f.preventivos, f.va_a_quedar, f.pedir, f.bajo_minimo, f.justo_en_minimo, f.quedan_justos];
      };
      assert.deepStrictEqual(cuentas(falta), [2, 5, 0, 0, 2, 3, true, false, false]);
      // Con exactamente el mínimo no está bajo, ni hay que pedir
      assert.deepStrictEqual(cuentas(justo), [5, 5, 0, 0, 5, 0, false, true, false]);
      assert.deepStrictEqual(cuentas(quedaJusto), [6, 5, 0, 3, 3, 2, false, false, true]);
      // Sin mínimo: solo lo que falta para los preventivos
      assert.deepStrictEqual(cuentas(sinMinimo), [1, null, 0, 4, -3, 3, false, false, true]);
      assert.deepStrictEqual(cuentas(sobra), [20, 5, 0, 0, 20, 0, false, false, false]);
      assert.deepStrictEqual([filas.has(sinStock), filas.has(inactivo)], [false, false]);
      assert.deepStrictEqual(filas.get(falta).proveedor, { id: provA.id, nombre: provA.nombre });

      const r = await ok(pedir('GET', '/api/repuestos/reposicion', A.token));
      assert.deepStrictEqual([r.dias, r.desde, r.hasta], [30, hoy, enDias(30)]);
      for (const dias of ['15', '30.5', 'abc', '']) {
        await falla(pedir('GET', `/api/repuestos/reposicion?dias=${dias}`, A.token), 422, 'DATOS_INVALIDOS', dias);
      }
    });

    // =========================================================================
    await t.test('ST-02: Preventivos: abiertos, proyectados y por uso, sin contar dos veces', async () => {
      const rep = await crearRepuesto({ stock_inicial: 10, stock_minimo: 1 });
      const plan = await crearPlan(S1.maquina, [tarea(rep, 2, mensual(enDias(5)))]);
      const total = async (dias = 30) => (await reposicion(dias)).get(rep).preventivos;
      const tipos = async (dias = 30) => (await reposicion(dias)).get(rep).detalle.preventivos.map((p: any) => [p.tipo, p.cantidad]);
      assert.deepStrictEqual([await total(30), await total(60), await total(90)], [2, 4, 6]);

      // Con su preventiva abierta, esa vez cuenta por la intervención y no por el plan
      const g = await ok(pedir('POST', `/api/planes/${plan.id}/generar`, A.token, { tarea_ids: plan.tareas }), 201);
      const int = Number(g.id ?? g.intervencion_id ?? g.intervencion?.id);
      assert.deepStrictEqual(await tipos(30), [['ABIERTA', 2]]);
      assert.strictEqual(await total(60), 4);
      const abierta = (await reposicion()).get(rep).detalle.preventivos[0];
      assert.deepStrictEqual([abierta.intervencion_id, abierta.previsto, abierta.pedido, abierta.maquina.id], [int, 2, 0, S1.maquina]);

      // Lo ya pedido para esa intervención se resta, sin bajar de 0, y no está en "Ya pedido"
      await ok(pedir('POST', url(int, 'iniciar'), A.token, { estado_esperado: 'PENDIENTE' }));
      const p = Number((await ok(pedir('POST', url(int, 'pedidos'), A.token, { repuesto_id: rep, cantidad: 1 }), 201)).id);
      assert.strictEqual(await total(), 1);
      const p2 = Number((await ok(pedir('POST', url(int, 'pedidos'), A.token, { repuesto_id: rep, cantidad: 7 }), 201)).id);
      const f = (await reposicion()).get(rep);
      assert.deepStrictEqual([f.preventivos, f.ya_pedido], [0, 0]);
      for (const x of [p, p2]) await ok(pedir('POST', url(int, `pedidos/${x}/cancelar`), A.token, { motivo: 'No hace falta' }));
      assert.strictEqual(await total(), 2);

      // Vencida, sin su intervención: cuenta una vez, además de la que viene
      const vencido = await crearRepuesto({ stock_inicial: 10 });
      await crearPlan(S1.maquina, [tarea(vencido, 1, { frecuencia_valor: 20, frecuencia_unidad: 'DIAS', primera_fecha: haceDias(3) })]);
      const v = (await reposicion()).get(vencido).detalle.preventivos.map((x: any) => [x.tipo, x.fecha]);
      assert.deepStrictEqual(v, [['VENCIDA', haceDias(3)], ['PROYECTADA', enDias(20)]]);

      // Por uso: solo la próxima, con su fecha estimada. Sin un ritmo, se dice que falta
      const porUso = await crearRepuesto({ stock_inicial: 10 });
      const medidor = async (extra: Record<string, unknown>) =>
        Number((await ok(pedir('POST', '/api/medidores', A.token, { maquina_id: S1.maquina, nombre: `Medidor ${extra.n}`, unidad: 'h', ...extra, n: undefined }), 201)).id);
      const conRitmo = await medidor({ n: 1, uso_estimado: { valor: 70, periodo: 'SEMANA' } });
      const sinRitmo = await medidor({ n: 2 });
      await ok(pedir('POST', `/api/medidores/${conRitmo}/lecturas`, A.token, { valor: 100 }), 201);
      const uso = (m: number) => ({ uso: { medidor_id: m, cada: 50, primera: 200, anticipacion: 10 } });
      await crearPlan(S1.maquina, [tarea(porUso, 3, uso(conRitmo))]);
      await crearPlan(S1.maquina, [tarea(porUso, 5, uso(sinRitmo))]);
      const u = (await reposicion(90)).get(porUso);
      assert.deepStrictEqual(
        [u.preventivos, u.planes_sin_fecha, u.detalle.preventivos.map((x: any) => [x.tipo, x.fecha, x.estimada])],
        [3, 1, [['PROYECTADA', enDias(10), true]]]
      );
      // Ya pasada de su uso: vencida, sin fecha
      await ok(pedir('POST', `/api/medidores/${conRitmo}/lecturas`, A.token, { valor: 210 }), 201);
      const pasada = (await reposicion(90)).get(porUso);
      assert.deepStrictEqual([pasada.preventivos, pasada.detalle.preventivos[0].tipo], [3, 'VENCIDA']);
    });

    // =========================================================================
    await t.test('ST-03: Lo ya pedido baja la sugerencia, y al cancelar vuelve', async () => {
      const rep = await crearRepuesto({ stock_inicial: 1, stock_minimo: 10 });
      const cuentas = async () => {
        const f = (await reposicion()).get(rep);
        return [f.ya_pedido, f.va_a_quedar, f.pedir];
      };
      assert.deepStrictEqual(await cuentas(), [0, 1, 9]);
      const { req, pedidos } = await requerimiento([rep, 6]);
      assert.deepStrictEqual(await cuentas(), [6, 7, 3]);
      const detalle = (await reposicion()).get(rep).detalle.pedidos;
      assert.deepStrictEqual(detalle, [{ requerimiento: req, pedido_id: pedidos[0], pedido_en: hoy, falta: 6 }]);
      // Lo que llega deja de estar pedido y pasa a estar
      await ok(recibir(req, pedidos[0], { cantidad: 2 }));
      assert.deepStrictEqual(await cuentas(), [4, 7, 3]);
      const otro = await requerimiento([rep, 3]);
      assert.deepStrictEqual(await cuentas(), [7, 10, 0]);
      await ok(cancelar(otro.req, otro.pedidos[0]));
      assert.deepStrictEqual(await cuentas(), [4, 7, 3]);
      await falla(cancelar(otro.req, otro.pedidos[0]), 409, 'PEDIDO_CERRADO');
      const s = await ok(ver(otro.req));
      assert.deepStrictEqual([s.material.estado, s.pedidos[0].motivo_cancelacion], ['CANCELADO', 'No hace falta']);

      // Con algo pedido no puede dejar de llevar stock
      const vacio = await crearRepuesto();
      const deVacio = await requerimiento([vacio, 1]);
      const f = await ok(pedir('GET', `/api/repuestos/${vacio}`, A.token));
      const sinControl = () =>
        pedir('PUT', `/api/repuestos/${vacio}`, A.token, { nombre: f.nombre, codigo: f.codigo, unidad: 'unidad', lleva_stock: false });
      await falla(sinControl(), 409, 'EN_USO');
      await ok(cancelar(deVacio.req, deVacio.pedidos[0]));
      await ok(sinControl());
    });

    // =========================================================================
    await t.test('ST-04: Pedir varios: un requerimiento, un mail y el CSV sin intervención', async () => {
      const a = await crearRepuesto({ codigo_externo: `EXT${suf}` });
      const b = await crearRepuesto();
      const s = await ok(
        pedirStock([{ repuesto_id: a, cantidad: 4, proveedor_id: provA.id }, { repuesto_id: b, cantidad: 2.5 }], { observacion: 'Para el depósito' }),
        201
      );
      assert.deepStrictEqual([s.enviado_ahora, s.estado_envio], [true, 'ENVIADO']);
      const g = (await client.query('SELECT * FROM solicitudes_compra WHERE id = $1', [s.id])).rows;
      assert.deepStrictEqual([g.length, g[0].intervencion_id, g[0].asunto], [1, null, `Requerimiento para stock N.º ${s.id}`]);
      for (const cuerpo of [g[0].texto, g[0].html]) {
        assert.ok(
          cuerpo.includes('Es para reponer stock: no lleva número de intervención. Al cargar la factura, anotá el requerimiento'),
          cuerpo
        );
        assert.ok(!/Máquina|Falla:|Sector|Intervención N/.test(cuerpo), cuerpo);
      }
      assert.ok(g[0].texto.includes(`anotá el requerimiento ${s.id}.`));

      const lineas = String(g[0].csv).trimEnd().split('\r\n').map((l) => l.split(';'));
      assert.deepStrictEqual([lineas.length, lineas.map((l) => l.length)], [3, [16, 16, 16]]);
      const col = (n: string) => lineas[0].indexOf(n);
      for (const [i, repuesto, cantidad] of [[1, a, '4'], [2, b, '2,5']] as const) {
        const nombre = (await client.query('SELECT nombre FROM repuestos WHERE id = $1', [repuesto])).rows[0].nombre;
        assert.deepStrictEqual(
          ['solicitud', 'intervencion', 'maquina', 'descripcion', 'cantidad'].map((n) => lineas[i][col(n)]),
          [String(s.id), '', '', nombre, cantidad]
        );
      }
      const csv = await app.request(`/api/requerimientos/${s.id}/csv`, { headers: { Authorization: `Bearer ${A.token}` } });
      assert.strictEqual(csv.status, 200);
      await falla(pedir('POST', `/api/requerimientos/${s.id}/reenviar`, A.token), 409, 'ENVIO_RECIENTE');
      await client.query(`UPDATE solicitudes_compra SET enviado_en = enviado_en - interval '1 hour' WHERE id = $1`, [s.id]);
      const reenvio = await ok(pedir('POST', `/api/requerimientos/${s.id}/reenviar`, A.token));
      assert.strictEqual(reenvio.enviado_ahora, true);

      // En la pantalla: sin intervención ni máquina, y con su filtro
      const lista = await ok(listar({ filtro: 'TODOS', para_stock: 'true', q: String(s.id), limit: 100 }));
      const fila = lista.requerimientos.find((r: any) => r.numero === Number(s.id));
      assert.deepStrictEqual([fila.intervencion, fila.maquina, fila.renglones, fila.material.estado], [null, null, 2, 'ESPERANDO']);
      assert.ok(lista.requerimientos.every((r: any) => r.intervencion === null && r.numero !== null));
      // Un requerimiento de una intervención no se maneja por esta ruta
      const int = await crearIntervencion();
      const p = Number((await ok(pedir('POST', url(int, 'pedidos'), A.token, { repuesto_id: a, cantidad: 1 }), 201)).id);
      const deInt = Number((await ok(pedir('POST', url(int, 'solicitudes'), A.token, { pedido_ids: [p] }), 201)).id);
      await falla(recibir(deInt, p, { cantidad: 1 }), 404, 'PEDIDO_NO_ENCONTRADO');
      await falla(pedir('POST', `/api/requerimientos/${deInt}/reenviar`, A.token), 404, 'SOLICITUD_NO_ENCONTRADA');
    });

    // =========================================================================
    await t.test('ST-05: Sin intervención no entra un servicio, un texto libre ni un repuesto sin stock', async () => {
      const rep = await crearRepuesto();
      const sinStock = await crearRepuesto({ lleva_stock: false });
      const inactivo = await crearRepuesto();
      await client.query('UPDATE repuestos SET activo = FALSE WHERE id = $1', [inactivo]);
      const antes = Number((await client.query('SELECT count(*) AS n FROM solicitudes_compra WHERE creado_por_usuario_id = $1', [A.id])).rows[0].n);
      for (const [caso, renglones, extra, codigo] of [
        ['un servicio', [{ tipo: 'SERVICIO', descripcion: 'Rebobinado', cantidad: 1 }], {}, 'DATOS_INVALIDOS'],
        ['texto libre', [{ descripcion: 'Una correa', cantidad: 1 }], {}, 'DATOS_INVALIDOS'],
        ['sin stock', [{ repuesto_id: sinStock, cantidad: 1 }], {}, 'REPUESTO_SIN_CONTROL_STOCK'],
        ['inactivo', [{ repuesto_id: inactivo, cantidad: 1 }], {}, 'REPUESTO_INVALIDO'],
        ['no existe', [{ repuesto_id: 999999999, cantidad: 1 }], {}, 'REPUESTO_INVALIDO'],
        ['true no es un id', [{ repuesto_id: true, cantidad: 1 }], {}, 'DATOS_INVALIDOS'],
        ['cantidad 0', [{ repuesto_id: rep, cantidad: 0 }], {}, 'DATOS_INVALIDOS'],
        ['repetido', [{ repuesto_id: rep, cantidad: 1 }, { repuesto_id: rep, cantidad: 2 }], {}, 'DATOS_INVALIDOS'],
        ['ninguno', [], {}, 'DATOS_INVALIDOS'],
        ['con intervención', [{ repuesto_id: rep, cantidad: 1 }], { intervencion_id: 1 }, 'DATOS_INVALIDOS'],
        ['proveedor que no existe', [{ repuesto_id: rep, cantidad: 1, proveedor_id: 999999999 }], {}, 'PROVEEDOR_INVALIDO'],
      ] as const) {
        await falla(pedirStock([...renglones], extra), 422, codigo, caso);
      }
      const despues = Number((await client.query('SELECT count(*) AS n FROM solicitudes_compra WHERE creado_por_usuario_id = $1', [A.id])).rows[0].n);
      assert.strictEqual(despues, antes);
      // La base también lo frena
      await assert.rejects(
        client.query(
          `INSERT INTO pedidos_repuesto (repuesto_id, cantidad, estado, tipo, creado_por_usuario_id, actualizado_por_usuario_id)
           VALUES ($1, 1, 'PENDIENTE', 'MATERIAL', $2, $2)`,
          [sinStock, A.id]
        ),
        { constraint: 'ck_pedidos_repuesto_lleva_stock' }
      );
      // Con el circuito apagado se ve la reposición, sin pedir
      await apagado(async () => {
        assert.ok((await reposicion()).has(rep));
        await falla(pedirStock([{ repuesto_id: rep, cantidad: 1 }]), 409, 'COMPRAS_NO_CONFIGURADO');
      });
    });

    // =========================================================================
    await t.test('ST-06: Recibir todo y en partes: el stock sube una sola vez por lo recibido', async () => {
      const rep = await crearRepuesto({ stock_inicial: 1 });
      const otro = await crearRepuesto();
      const { req, pedidos: [p, p2] } = await requerimiento([rep, 10], [otro, 3]);
      const movimientos = async (id: number) =>
        (await client.query(`SELECT delta FROM movimientos_stock WHERE repuesto_id = $1 AND tipo = 'INGRESO' AND comprobante IS NOT DISTINCT FROM 'R-1' ORDER BY id`, [id])).rows.map((m) => Number(m.delta));

      // Una parte: el resto sigue pendiente, por omisión
      const parte = await ok(recibir(req, p, { cantidad: 4, comprobante: 'R-1' }));
      assert.deepStrictEqual([parte.estado, parte.recepcion], ['PEDIDO', { recibida: 4, resto_no_viene: false }]);
      assert.deepStrictEqual([(await ficha(rep)).hay, (await ok(ver(req))).material.estado], [5, 'PARTE']);
      assert.ok((await ok(listar({ filtro: 'FALTA_LLEGAR', q: String(req) }))).requerimientos.some((r: any) => r.numero === req));

      // Más de lo que falta: se confirma
      const mas = await falla(recibir(req, p, { cantidad: 8, comprobante: 'R-1' }), 409, 'LLEGO_DE_MAS');
      assert.strictEqual((mas.detalles ?? mas).falta, 6);
      assert.strictEqual((await ficha(rep)).hay, 5);

      // Dos a la vez por lo mismo: entra uno solo
      const dos = await Promise.all([1, 2].map(() => recibir(req, p, { cantidad: 6, comprobante: 'R-1' })));
      assert.deepStrictEqual(dos.map((r) => r.status).sort(), [200, 409], JSON.stringify(dos));
      assert.deepStrictEqual([(await ficha(rep)).hay, await movimientos(rep)], [11, [4, 6]]);
      await falla(recibir(req, p, { cantidad: 1 }), 409, 'PEDIDO_CERRADO');

      // El resto no viene: queda recibido con lo que llegó, sin motivo
      const corto = await ok(recibir(req, p2, { cantidad: 1, resto: 'NO_VIENE' }));
      assert.deepStrictEqual([corto.estado, corto.recepcion, (await ficha(otro)).hay], ['RECIBIDO', { recibida: 1, resto_no_viene: true }, 1]);
      assert.strictEqual((await ok(ver(req))).material.estado, 'COMPLETO');

      // Decirlo después de una parte es lo mismo; y de más, con la confirmación, entra todo
      const b = await requerimiento([rep, 5], [otro, 2]);
      await ok(recibir(b.req, b.pedidos[0], { cantidad: 2 }));
      const cierre = await ok(cancelar(b.req, b.pedidos[0], {}));
      assert.deepStrictEqual([cierre.estado, cierre.recepcion, (await ficha(rep)).hay], ['RECIBIDO', { recibida: 2, resto_no_viene: true }, 13]);
      const quien = (await client.query('SELECT resto_no_viene_por_usuario_id AS u FROM pedidos_repuesto WHERE id = $1', [b.pedidos[0]])).rows[0].u;
      assert.strictEqual(Number(quien), A.id);
      const demas = await ok(recibir(b.req, b.pedidos[1], { cantidad: 3, confirmar_de_mas: true }));
      assert.deepStrictEqual([demas.estado, (await ficha(otro)).hay], ['RECIBIDO', 4]);

      // Sin costo, y con datos de verdad
      const c = await requerimiento([rep, 1]);
      for (const [body, codigo] of [
        [{ cantidad: 1, costo_unitario: 10 }, 'DATOS_INVALIDOS'],
        [{ cantidad: 1, resto: 'OTRO' }, 'DATOS_INVALIDOS'],
        [{ cantidad: 2, confirmar_de_mas: 'true' }, 'DATOS_INVALIDOS'],
        [{ cantidad: -1 }, 'DATOS_INVALIDOS'],
        [{ cantidad: 1, recibido_en: '2999-01-01T00:00:00Z' }, 'FECHA_INCOHERENTE'],
      ] as const) {
        await falla(recibir(c.req, c.pedidos[0], body), 422, codigo, JSON.stringify(body));
      }
      // Con el circuito apagado también se puede cerrar lo que quedó
      await apagado(() => ok(recibir(c.req, c.pedidos[0], { cantidad: 1 })));
      assert.strictEqual((await ficha(rep)).hay, 14);
    });

    // =========================================================================
    await t.test('ST-07: Factura antes y después de recibir: el stock no se mueve y el costo se actualiza', async () => {
      const antes = await crearRepuesto({ codigo_externo: `A7-${suf}` });
      const a = await requerimiento([antes, 5]);
      const n1 = numero();
      await importar({ numero: n1, renglones: [{ req: a.req, codigo: `A7-${suf}`, cantidad: 5, unitario: 120 }] });
      const [r1] = await renglonesDe(n1);
      assert.deepStrictEqual(
        [r1.asignacion.estado, r1.asignacion.intervencion, r1.asignacion.repuesto.id, r1.asignacion.falta_repuesto],
        ['STOCK', null, antes, undefined]
      );
      assert.deepStrictEqual(await ficha(antes), { hay: 0, costo: 120 });
      assert.strictEqual((await ok(ver(a.req))).material.estado, 'ESPERANDO');
      await ok(recibir(a.req, a.pedidos[0], { cantidad: 5 }));
      assert.deepStrictEqual(await ficha(antes), { hay: 5, costo: 120 });

      const despues = await crearRepuesto({ codigo_externo: `D7-${suf}`, costo_unitario: 50 });
      const d = await requerimiento([despues, 4]);
      await ok(recibir(d.req, d.pedidos[0], { cantidad: 4 }));
      assert.deepStrictEqual(await ficha(despues), { hay: 4, costo: 50 });
      // 4.5: lo que se usa antes de la factura lleva el costo anterior, y no se recalcula
      const int = await crearIntervencion();
      await ok(pedir('POST', url(int, 'repuestos'), A.token, { repuesto_id: despues, cantidad: 1, motivo_sin_pedido: 'YA_DISPONIBLE' }), 201);
      const n2 = numero();
      await importar({ numero: n2, renglones: [{ req: d.req, codigo: `D7-${suf}`, cantidad: 4, unitario: 80 }] });
      assert.deepStrictEqual(await ficha(despues), { hay: 3, costo: 80 });
      const usado = (await client.query('SELECT costo_unitario_aplicado AS c FROM intervencion_repuestos WHERE intervencion_id = $1', [int])).rows;
      assert.deepStrictEqual(usado.map((u) => Number(u.c)), [50]);
      // Un remito tampoco lo mueve, y el requerimiento muestra su factura
      await importar({ tipo: 'RI', numero: numero(), renglones: [{ req: d.req, codigo: `D7-${suf}`, cantidad: 4, unitario: 80 }] });
      assert.strictEqual((await ficha(despues)).hay, 3);
      assert.ok((await ok(ver(d.req))).solicitud.costo.comprobantes.length >= 1);
    });

    // =========================================================================
    await t.test('ST-08: Factura sin código, con uno y con varios renglones; con una intervención equivocada', async () => {
      const uno = await crearRepuesto();
      const x = await crearRepuesto({ costo_unitario: 5 });
      const y = await crearRepuesto();
      const solo = await requerimiento([uno, 2]);
      const varios = await requerimiento([x, 1], [y, 1]);
      const n1 = numero();
      const n2 = numero();
      const n3 = numero();
      const int = await crearIntervencion();
      const porRevisar = async () => (await ok(pedir('GET', '/api/costos-recibidos/por-revisar', A.token))).cantidad;
      const base = await porRevisar();

      // Un renglón pedido y uno facturado: es ese. El flete no cuenta
      const imp = await importar({ numero: n1, renglones: [
        { req: solo.req, descripcion: 'Rulemán', cantidad: 2, unitario: 300 },
        { req: solo.req, descripcion: 'Flete a planta', unitario: 90 },
      ] });
      assert.strictEqual(imp.sin_intervencion ?? 0, 0);
      const r1 = await renglonesDe(n1);
      assert.deepStrictEqual(
        r1.map((r) => [r.asignacion.estado, r.asignacion.repuesto?.id ?? null, r.asignacion.tipo_gasto, r.asignacion.falta_repuesto ?? false]),
        [['STOCK', uno, 'REPUESTOS', false], ['STOCK', null, 'TRANSPORTE', false]]
      );
      assert.strictEqual((await ficha(uno)).costo, 300);

      // Varios: falta decir cuál es, y no frena nada
      await importar({ numero: n2, renglones: [{ req: varios.req, descripcion: 'Retén', unitario: 40 }, { req: varios.req, descripcion: 'Correa', unitario: 60 }] });
      const r2 = await renglonesDe(n2);
      assert.deepStrictEqual(r2.map((r) => [r.asignacion.estado, r.asignacion.repuesto, r.asignacion.falta_repuesto]), [['STOCK', null, true], ['STOCK', null, true]]);
      assert.strictEqual(await porRevisar(), base);
      const enFiltro = async () =>
        (await ok(pedir('GET', `/api/costos-recibidos/comprobantes?estado=PENDIENTE&requerimiento=${varios.req}`, A.token))).comprobantes.length;
      assert.strictEqual(await enFiltro(), 1);

      // En "Revisar" se elige
      const op = await ok(pedir('GET', `/api/costos-recibidos/renglones/${r2[0].id}/opciones`, A.token));
      assert.deepStrictEqual([op.para_stock.requerimiento, op.para_stock.repuestos.map((r: any) => r.id)], [varios.req, [x, y]]);
      await falla(decidir(r2[0].id, { decision: 'STOCK' }), 422, 'DATOS_INVALIDOS');
      const sinStock = await crearRepuesto({ lleva_stock: false });
      await falla(decidir(r2[0].id, { decision: 'STOCK', repuesto_id: sinStock }), 422, 'REPUESTO_SIN_CONTROL_STOCK');
      const dicho = await ok(decidir(r2[0].id, { decision: 'STOCK', repuesto_id: x }));
      assert.deepStrictEqual([dicho.asignacion.estado, dicho.asignacion.repuesto.id, dicho.asignacion.manual], ['STOCK', x, true]);
      assert.strictEqual((await ficha(x)).costo, 40);
      await ok(decidir(r2[1].id, { decision: 'STOCK', repuesto_id: y }));
      assert.strictEqual(await enFiltro(), 0);

      // Con una intervención y un requerimiento para stock: no coincide, y se elige entre los dos
      await importar({ numero: n3, renglones: [{ int, req: solo.req, descripcion: 'Rulemán', cantidad: 2, unitario: 310 }] });
      const [r3] = await renglonesDe(n3);
      assert.deepStrictEqual(
        [r3.asignacion.estado, r3.asignacion.motivo_pendiente, r3.asignacion.no_coincide],
        ['PENDIENTE', 'NO_COINCIDE', { intervencion: int, requerimiento: solo.req, intervencion_requerimiento: null }]
      );
      const op3 = await ok(pedir('GET', `/api/costos-recibidos/renglones/${r3.id}/opciones`, A.token));
      assert.deepStrictEqual([op3.opciones[0].id, op3.para_stock.repuestos.map((r: any) => r.id)], [int, [uno]]);
      const aStock = await ok(decidir(r3.id, { decision: 'STOCK', repuesto_id: uno }));
      assert.strictEqual(aStock.asignacion.estado, 'STOCK');
      const aInt = await ok(decidir(r3.id, { decision: 'ASIGNAR', intervencion_id: int }));
      assert.deepStrictEqual([aInt.asignacion.estado, aInt.intervenciones[0].total_despues], ['ASIGNADO', 620]);

      // El código de un repuesto que no lleva stock: también falta decir cuál es
      const n4 = numero();
      await client.query('UPDATE repuestos SET codigo_externo = $1 WHERE id = $2', [`N8-${suf}`, sinStock]);
      await importar({ numero: n4, renglones: [{ req: varios.req, codigo: `N8-${suf}`, unitario: 10 }] });
      assert.strictEqual((await renglonesDe(n4))[0].asignacion.falta_repuesto, true);
      // Sin un requerimiento para stock, no se manda al stock a mano
      const n5 = numero();
      await importar({ numero: n5, renglones: [{ int, unitario: 10 }] });
      await falla(decidir((await renglonesDe(n5))[0].id, { decision: 'STOCK', repuesto_id: uno }), 409, 'REQUERIMIENTO_NO_ES_STOCK');
    });

    // =========================================================================
    await t.test('ST-09: Usar del stock no crea ningún requerimiento', async () => {
      const rep = await crearRepuesto({ stock_inicial: 5, costo_unitario: 30 });
      const int = await crearIntervencion();
      await ok(pedir('POST', url(int, 'repuestos'), A.token, { repuesto_id: rep, cantidad: 2, motivo_sin_pedido: 'YA_DISPONIBLE' }), 201);
      const n = (await client.query(
        `SELECT (SELECT count(*) FROM pedidos_repuesto WHERE intervencion_id = $1 OR repuesto_id = $2)::int AS pedidos,
                (SELECT count(*) FROM solicitudes_compra WHERE intervencion_id = $1)::int AS solicitudes`,
        [int, rep]
      )).rows[0];
      assert.deepStrictEqual([n, (await ficha(rep)).hay], [{ pedidos: 0, solicitudes: 0 }, 3]);
    });

    // =========================================================================
    await t.test('ST-10: Permisos y sectores', async () => {
      const rep = await crearRepuesto({ stock_inicial: 1 });
      const { req, pedidos: [p] } = await requerimiento([rep, 2]);
      const S2 = await crearSector('Otro sector ST');
      const plan2 = await crearPlan(S2.maquina, [tarea(rep, 1, mensual(enDias(3)))]);
      await crearPlan(S1.maquina, [tarea(rep, 1, mensual(enDias(4)))]);
      const int = await crearIntervencion();
      const pi = Number((await ok(pedir('POST', url(int, 'pedidos'), A.token, { repuesto_id: rep, cantidad: 1 }), 201)).id);
      const deInt = Number((await ok(pedir('POST', url(int, 'solicitudes'), A.token, { pedido_ids: [pi] }), 201)).id);

      // Sin REPUESTOS_GESTIONAR, nada
      for (const [m, u] of [['GET', '/api/repuestos/reposicion'], ['POST', '/api/requerimientos'], ['GET', `/api/requerimientos/${req}`],
        ['POST', `/api/requerimientos/${req}/reenviar`], ['GET', `/api/requerimientos/${req}/csv`],
        ['POST', `/api/requerimientos/${req}/pedidos/${p}/recibir`], ['POST', `/api/requerimientos/${req}/pedidos/${p}/cancelar`]] as const) {
        await falla(pedir(m, u, O.token, m === 'POST' ? {} : undefined), 403, 'PERMISO_INSUFICIENTE', u);
        assert.strictEqual((await pedir(m, u, null, m === 'POST' ? {} : undefined)).status, 401, u);
      }

      // Con ese permiso y sin ver intervenciones: solo los que son para stock
      for (const [codigo, efecto, alcance] of [['REPUESTOS_GESTIONAR', 'CONCEDER', 'TODAS'], ['INTERVENCIONES_VER', 'DENEGAR', 'TODAS']]) {
        await client.query(
          `INSERT INTO usuario_permiso (usuario_id, permiso_id, efecto, alcance, motivo, otorgado_por_usuario_id)
           VALUES ($1, (SELECT id FROM permisos WHERE codigo = $2), $3, $4, 'Prueba ST', $5)`,
          [S.id, codigo, efecto, alcance, A.id]
        );
      }
      const suya = (await ok(listar({ filtro: 'TODOS', limit: 100 }, S.token))).requerimientos;
      assert.ok(suya.some((r: any) => r.numero === req) && suya.every((r: any) => r.intervencion === null));
      await falla(ver(deInt, S.token), 404, 'SOLICITUD_NO_ENCONTRADA');
      const s = await ok(ver(req, S.token));
      assert.strictEqual(s.solicitud.puede_reenviar, true);
      // Las preventivas de todos los sectores suman; el enlace, solo si se puede ver
      const suyo = (await reposicion(30, S.token)).get(rep);
      assert.deepStrictEqual([suyo.preventivos, suyo.detalle.preventivos.map((x: any) => [x.plan, x.maquina])], [2, [[null, null], [null, null]]]);
      // R ve solo su sector
      const deR = (await reposicion(30, R.token)).get(rep);
      const maquinas = deR.detalle.preventivos.map((x: any) => x.maquina?.id ?? null);
      assert.strictEqual(deR.preventivos, 2);
      const alcanceR = (await client.query(
        `SELECT pp.alcance FROM perfil_permiso pp JOIN permisos p ON p.id = pp.permiso_id JOIN perfiles f ON f.id = pp.perfil_id
         WHERE f.nombre = 'RESPONSABLE_MANTENIMIENTO' AND p.codigo = 'INTERVENCIONES_VER'`
      )).rows[0].alcance;
      assert.deepStrictEqual(maquinas, [alcanceR === 'TODAS' ? S2.maquina : null, S1.maquina]);
      const deA = (await reposicion()).get(rep).detalle.preventivos;
      assert.deepStrictEqual(deA[0].plan.id, plan2.id);
      // Y puede pedir, recibir y cancelar
      await ok(recibir(req, p, { cantidad: 1 }, S.token));
      await ok(cancelar(req, p, {}, S.token));
      await ok(pedirStock([{ repuesto_id: rep, cantidad: 1 }], {}, S.token), 201);
    });

    // =========================================================================
    await t.test('ST-11: Un repuesto sin control de stock no aparece ni cambia nada', async () => {
      // La explicación de la pestaña vacía es de la pantalla: está en las pruebas del front
      const rep = await crearRepuesto({ lleva_stock: false });
      await crearPlan(S1.maquina, [tarea(rep, 3, mensual(enDias(2)))]);
      const int = await crearIntervencion();
      const p = Number((await ok(pedir('POST', url(int, 'pedidos'), A.token, { repuesto_id: rep, cantidad: 1 }), 201)).id);
      const req = Number((await ok(pedir('POST', url(int, 'solicitudes'), A.token, { pedido_ids: [p] }), 201)).id);
      assert.ok(!(await reposicion(90)).has(rep));
      const n = numero();
      await importar({ numero: n, renglones: [{ int, req, descripcion: 'Correa', unitario: 100 }] });
      const [r] = await renglonesDe(n);
      assert.deepStrictEqual([r.asignacion.estado, r.asignacion.intervencion.id, 'falta_repuesto' in r.asignacion], ['ASIGNADO', int, false]);
      const pedidoInt = (await ok(ver(req))).pedidos[0];
      assert.ok(!('recepcion' in pedidoInt));
    });

    // =========================================================================
    await t.test('ST-13: Usar un repuesto que lleva stock no pide el motivo; en los demás sigue igual', async () => {
      const con = await crearRepuesto({ stock_inicial: 5, costo_unitario: 30 });
      const sin = await crearRepuesto({ lleva_stock: false });
      const int = await crearIntervencion();
      const usar = (body: Record<string, unknown>) => pedir('POST', url(int, 'repuestos'), A.token, { cantidad: 1, ...body });
      const usado = await ok(usar({ repuesto_id: con }), 201);
      assert.deepStrictEqual([usado.motivo_sin_pedido, usado.movio_stock, usado.costo_por_recibir], [null, true, false]);
      assert.strictEqual((await ficha(con)).hay, 4);
      // Si viene, se valida y se guarda como antes
      await falla(usar({ repuesto_id: con, motivo_sin_pedido: 'CUALQUIERA' }), 422, 'DATOS_INVALIDOS');
      assert.strictEqual((await ok(usar({ repuesto_id: con, motivo_sin_pedido: 'YA_DISPONIBLE' }), 201)).motivo_sin_pedido, 'YA_DISPONIBLE');
      // Sin el motivo, el stock se controla igual
      await falla(usar({ repuesto_id: con, cantidad: 4 }), 409, 'STOCK_INSUFICIENTE');
      assert.strictEqual((await ficha(con)).hay, 3);
      await falla(usar({ repuesto_id: sin }), 422, 'MOTIVO_SIN_PEDIDO_REQUERIDO');
      assert.strictEqual((await ok(usar({ repuesto_id: sin, motivo_sin_pedido: 'COMPRA_URGENTE' }), 201)).motivo_sin_pedido, 'COMPRA_URGENTE');
      const usos = (await client.query('SELECT count(*)::int AS n FROM intervencion_repuestos WHERE intervencion_id = $1', [int])).rows[0].n;
      assert.strictEqual(usos, 3);
    });

    // =========================================================================
    await t.test('ST-12: La consulta no hace una vuelta a la base por repuesto', async () => {
      const contar = async () => {
        const real = pool.query.bind(pool);
        let n = 0;
        (pool as any).query = (...args: any[]) => {
          n++;
          return (real as any)(...args);
        };
        try {
          await ok(pedir('GET', '/api/repuestos/reposicion?dias=90', A.token));
        } finally {
          delete (pool as any).query;
        }
        return n;
      };
      const antes = await contar();
      assert.ok(antes > 0);
      const nuevos: number[] = [];
      for (let i = 0; i < 4; i++) nuevos.push(await crearRepuesto({ stock_inicial: 1, stock_minimo: 3 }));
      await requerimiento(...nuevos.map((r): [number, number] => [r, 1]));
      await crearPlan(S1.maquina, nuevos.map((r) => tarea(r, 1, mensual(enDias(2)))));
      assert.strictEqual(await contar(), antes);
    });
  } finally {
    client = await clienteSano(client);
    try {
      await client.query('UPDATE configuracion_sistema SET compras_email = $1, zona_horaria = $3, actualizado_en = $2 WHERE id = 1', [
        inicio.compras_email,
        inicio.actualizado_en,
        inicio.zona_horaria,
      ]);
      const us = [createdUsuarioIds];
      const maqs = [createdMaquinaIds];
      const reps = [createdRepuestoIds];
      const ints = [(await client.query('SELECT id FROM intervenciones WHERE maquina_id = ANY($1)', maqs)).rows.map((r) => Number(r.id))];
      // Lo recibido primero: sus asignaciones apuntan a las intervenciones, los repuestos y los usuarios
      const imps = (await client.query('SELECT id FROM importaciones_costos WHERE creado_por_usuario_id = ANY($1)', us)).rows.map((r) => Number(r.id));
      const renglones = 'SELECT r.id FROM comprobante_renglones r JOIN comprobantes_costo c ON c.id = r.comprobante_id WHERE c.importacion_id = ANY($1::bigint[])';
      await client.query(`DELETE FROM renglon_asignaciones WHERE renglon_id IN (${renglones})`, [imps]);
      await client.query(`DELETE FROM comprobante_renglones WHERE id IN (${renglones})`, [imps]);
      await client.query('DELETE FROM comprobantes_costo WHERE importacion_id = ANY($1::bigint[])', [imps]);
      await client.query('DELETE FROM importaciones_costos WHERE id = ANY($1::bigint[])', [imps]);
      await client.query(
        'DELETE FROM pedido_recepciones WHERE pedido_id IN (SELECT id FROM pedidos_repuesto WHERE creado_por_usuario_id = ANY($1))',
        us
      );
      await client.query('DELETE FROM pedidos_repuesto WHERE creado_por_usuario_id = ANY($1)', us);
      await client.query('DELETE FROM solicitudes_compra WHERE creado_por_usuario_id = ANY($1)', us);
      const avisos = 'SELECT id FROM notificaciones WHERE usuario_id = ANY($1) OR generada_por_usuario_id = ANY($1) OR intervencion_id = ANY($2) OR maquina_id = ANY($3) OR repuesto_id = ANY($4)';
      const deTodos = [us[0], ints[0], maqs[0], reps[0]];
      await client.query(`DELETE FROM notificacion_envios WHERE notificacion_id IN (${avisos})`, deTodos);
      await client.query(`DELETE FROM notificaciones WHERE id IN (${avisos})`, deTodos);
      await client.query(
        'DELETE FROM intervencion_tarea_repuestos WHERE intervencion_tarea_id IN (SELECT id FROM intervencion_tareas WHERE intervencion_id = ANY($1))',
        ints
      );
      for (const tabla of [
        'intervencion_tareas', 'intervencion_costos', 'intervencion_repuestos', 'intervencion_auditoria', 'movimientos_stock',
        'intervencion_periodos_detencion', 'historial_estados_intervencion', 'historial_estados_maquina',
      ]) {
        await client.query(`DELETE FROM ${tabla} WHERE intervencion_id = ANY($1)`, ints);
      }
      await client.query('DELETE FROM intervenciones WHERE id = ANY($1)', ints);
      const tareas = 'SELECT t.id FROM plan_tareas t JOIN planes_mantenimiento p ON p.id = t.plan_id WHERE p.maquina_id = ANY($1)';
      await client.query(`DELETE FROM avisos_vencimiento WHERE plan_tarea_id IN (${tareas})`, maqs);
      await client.query(`DELETE FROM plan_tarea_repuestos WHERE plan_tarea_id IN (${tareas})`, maqs);
      await client.query('DELETE FROM plan_tareas WHERE plan_id IN (SELECT id FROM planes_mantenimiento WHERE maquina_id = ANY($1))', maqs);
      await client.query('DELETE FROM planes_mantenimiento WHERE maquina_id = ANY($1)', maqs);
      await client.query('DELETE FROM lecturas_medidor WHERE medidor_id IN (SELECT id FROM medidores WHERE maquina_id = ANY($1))', maqs);
      await client.query('DELETE FROM medidores WHERE maquina_id = ANY($1)', maqs);
      await client.query('DELETE FROM movimientos_stock WHERE repuesto_id = ANY($1)', reps);
      await client.query('DELETE FROM repuesto_costos WHERE repuesto_id = ANY($1)', reps);
      await client.query('DELETE FROM repuestos WHERE id = ANY($1)', reps);
      await client.query('DELETE FROM proveedores WHERE id = ANY($1)', [createdProveedorIds]);
      for (const tabla of ['intervencion_periodos_detencion', 'historial_estados_maquina']) {
        await client.query(`DELETE FROM ${tabla} WHERE maquina_id = ANY($1)`, maqs);
      }
      await client.query('DELETE FROM maquinas WHERE id = ANY($1)', maqs);
      await client.query('DELETE FROM usuario_sector WHERE usuario_id = ANY($1)', us);
      await client.query('DELETE FROM auditoria_permisos WHERE sobre_usuario_id = ANY($1) OR realizado_por_usuario_id = ANY($1)', us);
      await client.query('DELETE FROM usuario_permiso WHERE usuario_id = ANY($1) OR otorgado_por_usuario_id = ANY($1)', us);
      await client.query('DELETE FROM usuarios WHERE id = ANY($1)', us);
      await client.query('DELETE FROM sectores WHERE id = ANY($1)', [createdSectorIds]);
      await client.query('DELETE FROM plantas WHERE id = ANY($1)', [createdPlantaIds]);
    } finally {
      client.release();
    }
  }
});
