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
  console.error(' BLOQUEO DE SEGURIDAD (COSTOS ASIGNADOS TESTS)');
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

test('Etapa CO3 — Cada costo a su intervención, por la API (CNC-01 a CNC-18 y CNC-31 a CNC-35)', async (t) => {
  let client = await pool.connect();

  const suf = Date.now();
  const createdPlantaIds: number[] = [];
  const createdSectorIds: number[] = [];
  const createdMaquinaIds: number[] = [];
  const createdUsuarioIds: number[] = [];
  const createdProveedorIds: number[] = [];
  const createdRepuestoIds: number[] = [];
  const createdIntervencionIds: number[] = [];

  const inicio = (await client.query(
    'SELECT compras_email, actualizado_en FROM configuracion_sistema WHERE id = 1'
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

    const plId = Number((await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`CNC_PL_${suf}`])).rows[0].id);
    createdPlantaIds.push(plId);
    async function crearSector(nombre: string) {
      const id = Number((await client.query(
        'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`${nombre} ${suf}`, plId]
      )).rows[0].id);
      createdSectorIds.push(id);
      const maquina = Number((await client.query(
        'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
        [`CNC${id}-${suf}`, 'Máquina de prueba', id]
      )).rows[0].id);
      createdMaquinaIds.push(maquina);
      return { id, maquina };
    }
    const S1 = await crearSector('Sector CNC');

    async function crearUsuario(clave: string, perfilNombre: string) {
      const legajo = `CNC_${clave}_${suf}`;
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
    const C = await crearUsuario('Consulta', 'CONSULTA');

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

    async function crearRepuesto(o: { stock?: number; codigo?: string | null; costo?: number } = {}) {
      const n = createdRepuestoIds.length + 1;
      const codigo = o.codigo === undefined ? `ART${n}_${suf}` : o.codigo;
      const r = await pedir('POST', '/api/repuestos', A.token, {
        codigo: `CNC${n}_${suf}`, nombre: `Repuesto ${n} ${suf}`, unidad: 'unidad', costo_unitario: o.costo ?? 100, codigo_externo: codigo,
        lleva_stock: o.stock !== undefined, ...(o.stock !== undefined ? { stock_inicial: o.stock } : {}),
      });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      createdRepuestoIds.push(Number(r.cuerpo.id));
      return { id: Number(r.cuerpo.id), codigo: codigo as string, nombre: `Repuesto ${n} ${suf}` };
    }

    async function crearIntervencion(maquinaId = S1.maquina, iniciar = true) {
      const r = await pedir('POST', '/api/intervenciones', A.token, { maquina_id: maquinaId, descripcion: 'Falla prueba CNC', detiene_maquina: false });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      const id = Number(r.cuerpo.id);
      createdIntervencionIds.push(id);
      if (!iniciar) return id;
      const ini = await pedir('POST', `/api/intervenciones/${id}/iniciar`, A.token, { estado_esperado: 'PENDIENTE' });
      assert.strictEqual(ini.status, 200, JSON.stringify(ini.cuerpo));
      return id;
    }
    const usar = (int: number, repuestoId: number, cantidad: number, extra: Record<string, unknown> = {}) =>
      pedir('POST', `/api/intervenciones/${int}/repuestos`, A.token, { repuesto_id: repuestoId, cantidad, motivo_sin_pedido: 'COMPRA_URGENTE', ...extra });
    async function usarOk(int: number, repuestoId: number, cantidad: number, extra: Record<string, unknown> = {}) {
      const r = await usar(int, repuestoId, cantidad, extra);
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      return Number(r.cuerpo.id);
    }
    const costear = (int: number, body: unknown, token = A.token) => pedir('POST', `/api/intervenciones/${int}/costos`, token, body);
    async function costearOk(int: number, body: unknown) {
      const r = await costear(int, body);
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      return Number(r.cuerpo.id);
    }
    async function pedidoOk(int: number, body: unknown) {
      const r = await pedir('POST', `/api/intervenciones/${int}/pedidos`, A.token, body);
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      return Number(r.cuerpo.id);
    }
    async function solicitarOk(int: number, pedidos: number[]) {
      const r = await pedir('POST', `/api/intervenciones/${int}/solicitudes`, A.token, { pedido_ids: pedidos });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      return Number(r.cuerpo.id);
    }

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

    // Lecturas de la base
    const total = async (int: number) =>
      Number((await client.query('SELECT costo_total_estimado FROM intervenciones WHERE id = $1', [int])).rows[0].costo_total_estimado);
    /** [estado, motivo, intervención, repuesto, tipo de gasto, manual] del renglón de un comprobante. */
    const asignacion = async (num: number, orden = 1) => {
      const f = (await client.query(
        `SELECT a.* FROM renglon_asignaciones a
         JOIN comprobante_renglones r ON r.id = a.renglon_id JOIN comprobantes_costo c ON c.id = r.comprobante_id
         WHERE c.numero = $1 AND r.orden = $2`,
        [num, orden]
      )).rows[0];
      assert.ok(f, `El comprobante ${num} tiene su asignación`);
      const id = (v: unknown) => (v === null ? null : Number(v));
      return [f.estado, f.motivo_pendiente, id(f.intervencion_id), id(f.repuesto_id), f.tipo_gasto, f.manual];
    };
    const renglonId = async (num: number, orden = 1) =>
      Number((await client.query(
        'SELECT r.id FROM comprobante_renglones r JOIN comprobantes_costo c ON c.id = r.comprobante_id WHERE c.numero = $1 AND r.orden = $2',
        [num, orden]
      )).rows[0].id);
    const historial = async (int: number) =>
      (await client.query(
        `SELECT a.valor_nuevo, a.motivo, u.legajo FROM intervencion_auditoria a JOIN usuarios u ON u.id = a.realizado_por_usuario_id
         WHERE a.intervencion_id = $1 AND a.campo_modificado = 'costo_recibido' ORDER BY a.id`,
        [int]
      )).rows;
    const comprobanteA = (num: number) => `Factura A 0003-${String(num).padStart(8, '0')}`;
    const detalleCostos = async (int: number, token = A.token) => {
      const r = await pedir('GET', `/api/intervenciones/${int}/costos`, token);
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      return r.cuerpo;
    };
    const detalleRepuestos = async (int: number, token = A.token) => {
      const r = await pedir('GET', `/api/intervenciones/${int}/repuestos`, token);
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      return r.cuerpo;
    };

    // =========================================================================
    await t.test('CNC-01: Un uso y después la factura, y al revés: el uso sin costo, y el total es el de la factura', async () => {
      const rep = await crearRepuesto();
      for (const primero of ['uso', 'factura']) {
        const int = await crearIntervencion();
        const factura = { numero: numero(), renglones: [{ int, codigo: rep.codigo, cantidad: 4, unitario: 8500 }] };
        if (primero === 'factura') await importar(factura);
        const uso = await usar(int, rep.id, 4);
        assert.strictEqual(uso.status, 201, JSON.stringify(uso.cuerpo));
        assert.deepStrictEqual([uso.cuerpo.costo_unitario_aplicado, uso.cuerpo.importe, uso.cuerpo.costo_por_recibir], [0, 0, true], primero);
        if (primero === 'uso') {
          assert.strictEqual(await total(int), 0, 'Hasta que llega, nada');
          await importar(factura);
        }
        assert.strictEqual(await total(int), 34000, `Primero ${primero}`);
        assert.deepStrictEqual(await asignacion(factura.numero), ['ASIGNADO', null, int, rep.id, 'REPUESTOS', false]);
        const d = await detalleRepuestos(int);
        assert.deepStrictEqual(
          d.consumos.map((x: any) => [x.costo_por_recibir, x.costo_recibido, x.importe]),
          [[true, true, 0]]
        );
        assert.deepStrictEqual(d.recibidos.map((x: any) => [x.estado, x.importe, x.repuesto.id]), [['ASIGNADO', 34000, rep.id]]);
      }
    });

    // =========================================================================
    await t.test('CNC-02: Con el circuito, sin importes a mano: horas y ajustes sí; apagado, todo como hoy', async () => {
      const rep = await crearRepuesto();
      const int = await crearIntervencion();
      const conCosto = await usar(int, rep.id, 1, { costo_unitario: 500 });
      assert.deepStrictEqual([conCosto.status, conCosto.cuerpo.codigo], [422, 'COSTO_DEL_SISTEMA_CONTABLE'], JSON.stringify(conCosto.cuerpo));
      for (const [caso, body] of [
        ['servicio externo', { tipo: 'SERVICIO_EXTERNO', descripcion: 'Rebobinado', proveedor_id: provA.id, importe: 5000 }],
        ['transporte', { tipo: 'TRANSPORTE', descripcion: 'Flete', importe: 100 }],
        ['otro', { tipo: 'OTRO', descripcion: 'Varios', importe: 100 }],
      ] as const) {
        const r = await costear(int, body);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [409, 'COSTO_DEL_SISTEMA_CONTABLE'], `${caso}: ${JSON.stringify(r.cuerpo)}`);
      }
      // CO5 (D-051): las horas de un externo van en un requerimiento, con importe o sin él
      for (const [caso, body] of [
        ['horas de un externo con importe', { tipo: 'MANO_OBRA', proveedor_id: provA.id, horas: 2, importe: 5000 }],
        ['horas de un externo con valor hora', { tipo: 'MANO_OBRA', proveedor_id: provA.id, horas: 2, valor_hora: 5000 }],
        ['horas de un externo, solas', { tipo: 'MANO_OBRA', proveedor_id: provB.id, horas: 3 }],
      ] as const) {
        const r = await costear(int, body);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [422, 'USAR_REQUERIMIENTO'], `${caso}: ${JSON.stringify(r.cuerpo)}`);
      }
      // Al recibir tampoco, sea un material, un servicio o algo que entra al stock
      const conStock = await crearRepuesto({ stock: 0 });
      for (const pedido of [
        { repuesto_id: rep.id, cantidad: 1 },
        { repuesto_id: conStock.id, cantidad: 1 },
        { tipo: 'SERVICIO', descripcion: 'Rebobinado', cantidad: 1 },
      ]) {
        const pid = await pedidoOk(int, pedido);
        const conPrecio = await pedir('POST', `/api/intervenciones/${int}/pedidos/${pid}/recibir`, A.token, {
          costo_unitario: 700, ...('repuesto_id' in pedido && pedido.repuesto_id === conStock.id ? { ingresar_stock: true } : {}),
        });
        assert.deepStrictEqual([conPrecio.status, conPrecio.cuerpo.codigo], [422, 'COSTO_DEL_SISTEMA_CONTABLE'], JSON.stringify(conPrecio.cuerpo));
      }
      assert.strictEqual(await total(int), 0);

      await costearOk(int, { tipo: 'MANO_OBRA', usuario_id: O.id, horas: 2.5 });
      await costearOk(int, { tipo: 'AJUSTE', descripcion: 'Redondeo', importe: 250, motivo: 'Ajuste acordado' });
      const d = await detalleCostos(int);
      assert.deepStrictEqual([d.horas_mano_obra, d.resumen.mano_obra, d.resumen.ajuste, d.resumen.total], [2.5, 0, 250, 250]);
      assert.strictEqual(await total(int), 250);

      await apagado(async () => {
        const otra = await crearIntervencion();
        await usarOk(otra, rep.id, 2, { costo_unitario: 500 });
        await costearOk(otra, { tipo: 'SERVICIO_EXTERNO', descripcion: 'Rebobinado', proveedor_id: provA.id, importe: 5000 });
        await costearOk(otra, { tipo: 'MANO_OBRA', proveedor_id: provB.id, horas: 2, valor_hora: 100 });
        const pid = await pedidoOk(otra, { repuesto_id: rep.id, cantidad: 1 });
        const rec = await pedir('POST', `/api/intervenciones/${otra}/pedidos/${pid}/recibir`, A.token, { costo_unitario: 700, usar: { cantidad: 1 } });
        assert.strictEqual(rec.status, 200, JSON.stringify(rec.cuerpo));
        assert.strictEqual(await total(otra), 1000 + 5000 + 200 + 700);
        assert.ok((await detalleRepuestos(otra)).consumos.every((x: any) => x.costo_por_recibir === false));
      });
    });

    // =========================================================================
    await t.test('CNC-03: Un servicio y un artículo que no está en Repuestos se asignan solos, con su tipo', async () => {
      const int = await crearIntervencion();
      const material = await pedidoOk(int, { descripcion: 'Correa a medida según muestra', cantidad: 1 });
      const servicio = await pedidoOk(int, { tipo: 'SERVICIO', descripcion: 'Rebobinado de motor', cantidad: 1 });
      const req = await solicitarOk(int, [material, servicio]);
      const n = numero();
      const r = await importar({
        numero: n,
        renglones: [
          { int, req, codigo: `NADIE${suf}`, descripcion: 'Retén que no está', cantidad: 2, unitario: 1000 },
          { int, req, descripcion: ' CORREA a  medida segun muestra', unitario: 21000 },
          { int, req, descripcion: 'Rebobinado de motor', unitario: 185000 },
          { int, descripcion: 'Mano de obra del taller', unitario: 500 },
        ],
      });
      assert.deepStrictEqual([r.asignados, r.por_revisar, r.al_stock], [4, 0, 0]);
      assert.deepStrictEqual(await asignacion(n, 1), ['ASIGNADO', null, int, null, 'REPUESTOS', false]);
      assert.deepStrictEqual(await asignacion(n, 2), ['ASIGNADO', null, int, null, 'REPUESTOS', false]);
      assert.deepStrictEqual(await asignacion(n, 3), ['ASIGNADO', null, int, null, 'SERVICIO_EXTERNO', false]);
      assert.deepStrictEqual(await asignacion(n, 4), ['ASIGNADO', null, int, null, 'SERVICIO_EXTERNO', false]);
      const d = await detalleCostos(int);
      assert.deepStrictEqual([d.resumen.repuestos, d.resumen.servicio_externo, d.resumen.total], [23000, 185500, 208500]);
    });

    // =========================================================================
    const decidir = (rid: number, body: unknown, token = A.token, simular = false) =>
      pedir('PUT', `/api/costos-recibidos/renglones/${rid}/asignacion${simular ? '?simular=true' : ''}`, token, body);
    async function decidirOk(rid: number, body: unknown) {
      const r = await decidir(rid, body);
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      return r.cuerpo;
    }
    const automatico = (rid: number, token = A.token) => pedir('DELETE', `/api/costos-recibidos/renglones/${rid}/asignacion`, token);

    await t.test('CNC-04: "Es este repuesto" guardando el código: se unen también los renglones de otra intervención', async () => {
      const rep = await crearRepuesto({ codigo: null });
      const codigo = `NUEVO${suf}`;
      const [i1, i2] = [await crearIntervencion(), await crearIntervencion()];
      const [n1, n2, n3] = [numero(), numero(), numero()];
      await importar(
        { numero: n1, renglones: [{ int: i1, codigo, unitario: 1000 }] },
        { numero: n2, renglones: [{ int: i2, codigo: codigo.toLowerCase(), unitario: 1100 }] },
        { numero: n3, renglones: [{ codigo, unitario: 1200 }] }
      );
      await usarOk(i2, rep.id, 1);
      assert.strictEqual((await detalleRepuestos(i2)).costos_pendientes, 1, 'Todavía no se sabe que es ese repuesto');

      const r = await decidirOk(await renglonId(n1), { decision: 'ASIGNAR', intervencion_id: i1, repuesto_id: rep.id, guardar_codigo: true });
      assert.strictEqual(r.asignacion.repuesto.codigo_externo, codigo);
      assert.deepStrictEqual(await asignacion(n1), ['ASIGNADO', null, i1, rep.id, 'REPUESTOS', true]);
      assert.deepStrictEqual(await asignacion(n2), ['ASIGNADO', null, i2, rep.id, 'REPUESTOS', false], 'El de la otra intervención, solo');
      assert.deepStrictEqual(await asignacion(n3), ['PENDIENTE', 'SIN_INTERVENCION', null, rep.id, 'REPUESTOS', false], 'Y el que no tiene ninguna');
      assert.strictEqual((await detalleRepuestos(i2)).costos_pendientes, 0);
      assert.deepStrictEqual([await total(i1), await total(i2)], [1000, 1100], 'Los totales no cambian');

      // No se pisa el código de un repuesto ni se repite
      const otro = await crearRepuesto();
      const pisar = await decidir(await renglonId(n1), { decision: 'ASIGNAR', intervencion_id: i1, repuesto_id: otro.id, guardar_codigo: true });
      assert.deepStrictEqual([pisar.status, pisar.cuerpo.codigo], [409, 'REPUESTO_CON_CODIGO'], JSON.stringify(pisar.cuerpo));
      const sinCodigo = await crearRepuesto({ codigo: null });
      const repetir = await decidir(await renglonId(n1), { decision: 'ASIGNAR', intervencion_id: i1, repuesto_id: sinCodigo.id, guardar_codigo: true });
      assert.deepStrictEqual([repetir.status, repetir.cuerpo.codigo], [409, 'CODIGO_DUPLICADO'], JSON.stringify(repetir.cuerpo));

      // Desde la ficha del repuesto, lo mismo. Y al pasar a llevar stock, deja de sumar
      const ficha = await crearRepuesto({ codigo: null });
      const n4 = numero();
      await importar({ numero: n4, renglones: [{ int: i2, codigo: `FICHA${suf}`, unitario: 300 }] });
      assert.strictEqual((await asignacion(n4))[3], null);
      const put = await pedir('PUT', `/api/repuestos/${ficha.id}`, A.token, { codigo_externo: `FICHA${suf}` });
      assert.strictEqual(put.status, 200, JSON.stringify(put.cuerpo));
      assert.deepStrictEqual(await asignacion(n4), ['ASIGNADO', null, i2, ficha.id, 'REPUESTOS', false]);
      assert.strictEqual(await total(i2), 1400);
      const conStock = await pedir('PUT', `/api/repuestos/${ficha.id}`, A.token, { lleva_stock: true });
      assert.strictEqual(conStock.status, 200, JSON.stringify(conStock.cuerpo));
      assert.deepStrictEqual(await asignacion(n4), ['STOCK', null, i2, ficha.id, 'REPUESTOS', false]);
      assert.strictEqual(await total(i2), 1100);
    });

    // =========================================================================
    await t.test('CNC-05: Factura y remito del mismo artículo: el remito, por revisar, en los dos órdenes', async () => {
      for (const primero of ['FC', 'RI'] as const) {
        const int = await crearIntervencion();
        const codigo = `FYR_${primero}_${suf}`;
        const [fc, ri] = [numero(), numero()];
        const factura: Comprobante = { numero: fc, renglones: [{ int, codigo, unitario: 6000 }] };
        const remito: Comprobante = { tipo: 'RI', numero: ri, renglones: [{ int, codigo, unitario: 5800 }] };
        await importar(primero === 'FC' ? factura : remito);
        await importar(primero === 'FC' ? remito : factura);
        assert.deepStrictEqual((await asignacion(fc)).slice(0, 3), ['ASIGNADO', null, int], primero);
        assert.deepStrictEqual((await asignacion(ri)).slice(0, 3), ['PENDIENTE', 'FACTURA_Y_REMITO', int], primero);
        assert.strictEqual(await total(int), 6000, primero);
      }
    });

    // =========================================================================
    await t.test('CNC-06: Repuesto con stock: no suma, no mueve stock y actualiza el último costo', async () => {
      const rep = await crearRepuesto({ stock: 5, costo: 100 });
      const int = await crearIntervencion();
      await usarOk(int, rep.id, 2);
      assert.strictEqual(await total(int), 200, 'El uso lleva el último costo');
      const n = numero();
      const r = await importar({ numero: n, hace: 2, renglones: [{ int, codigo: rep.codigo, cantidad: 3, unitario: 150 }] });
      assert.deepStrictEqual([r.asignados, r.por_revisar, r.al_stock], [0, 0, 1]);
      assert.deepStrictEqual(await asignacion(n), ['STOCK', null, int, rep.id, 'REPUESTOS', false]);
      assert.strictEqual(await total(int), 200);
      const repuesto = async () =>
        (await client.query('SELECT cantidad_disponible::float AS stock, costo_unitario::float AS costo FROM repuestos WHERE id = $1', [rep.id])).rows[0];
      assert.deepStrictEqual(await repuesto(), { stock: 3, costo: 150 });
      const origen = (await client.query('SELECT origen, costo_unitario::float AS costo FROM repuesto_costos WHERE repuesto_id = $1 ORDER BY id DESC LIMIT 1', [rep.id])).rows[0];
      assert.deepStrictEqual(origen, { origen: 'COMPROBANTE', costo: 150 });
      // Una más vieja que llega después no lo cambia; una más nueva, sí
      await importar({ numero: numero(), hace: 9, renglones: [{ int, codigo: rep.codigo, unitario: 90 }] });
      assert.deepStrictEqual(await repuesto(), { stock: 3, costo: 150 });
      await importar({ numero: numero(), hace: 1, renglones: [{ int, codigo: rep.codigo, unitario: 160 }] });
      assert.deepStrictEqual(await repuesto(), { stock: 3, costo: 160 });
      assert.strictEqual(await total(int), 200);
    });

    // =========================================================================
    await t.test('CNC-07: Nota de crédito antes que su factura: espera, y se asigna sola al llegar', async () => {
      const int = await crearIntervencion();
      const codigo = `NC_${suf}`;
      const [nc, fc] = [numero(), numero()];
      const r = await importar({ tipo: 'NC', numero: nc, renglones: [{ int, codigo, unitario: 8500 }] });
      assert.deepStrictEqual([r.asignados, r.por_revisar], [0, 1]);
      assert.deepStrictEqual((await asignacion(nc)).slice(0, 3), ['PENDIENTE', 'ESPERA_FACTURA', int]);
      assert.strictEqual(await total(int), 0);
      await importar({ numero: fc, renglones: [{ int, codigo, cantidad: 4, unitario: 8500 }] });
      assert.deepStrictEqual((await asignacion(nc)).slice(0, 3), ['ASIGNADO', null, int]);
      assert.strictEqual(await total(int), 25500);
    });

    // =========================================================================
    await t.test('CNC-08: Lo cargado con importe antes de activar el circuito sigue sumando, y lo que puede ser lo mismo queda por revisar', async () => {
      const rep = await crearRepuesto();
      const int = await crearIntervencion();
      const uso = await apagado(async () => {
        const id = await usarOk(int, rep.id, 1, { costo_unitario: 1000 });
        await costearOk(int, { tipo: 'SERVICIO_EXTERNO', descripcion: 'Rebobinado', proveedor_id: provA.id, importe: 5000 });
        return id;
      });
      assert.strictEqual(await total(int), 6000);
      const [mismoRep, mismoProv, distinto] = [numero(), numero(), numero()];
      await importar(
        { numero: mismoRep, proveedor: provB, renglones: [{ int, codigo: rep.codigo, unitario: 1050 }] },
        { numero: mismoProv, proveedor: provA, renglones: [{ int, descripcion: 'Rebobinado de motor', unitario: 5000 }] },
        { numero: distinto, proveedor: provB, renglones: [{ int, descripcion: 'Otra cosa', unitario: 700 }] }
      );
      assert.deepStrictEqual((await asignacion(mismoRep)).slice(0, 2), ['PENDIENTE', 'POSIBLE_REPETIDO']);
      assert.deepStrictEqual((await asignacion(mismoProv)).slice(0, 2), ['PENDIENTE', 'POSIBLE_REPETIDO']);
      assert.deepStrictEqual((await asignacion(distinto)).slice(0, 2), ['ASIGNADO', null]);
      assert.strictEqual(await total(int), 6700);
      const d = await detalleCostos(int);
      assert.deepStrictEqual(d.recibidos.map((x: any) => x.estado).sort(), ['ASIGNADO', 'PENDIENTE', 'PENDIENTE']);
      // Al anular el uso cargado, la factura ya no puede ser lo mismo
      const anular = await pedir('POST', `/api/intervenciones/${int}/repuestos/${uso}/anular`, A.token, { motivo: 'Vino la factura' });
      assert.strictEqual(anular.status, 200, JSON.stringify(anular.cuerpo));
      assert.deepStrictEqual((await asignacion(mismoRep)).slice(0, 2), ['ASIGNADO', null]);
      assert.strictEqual(await total(int), 5000 + 700 + 1050);
    });

    // =========================================================================
    await t.test('CNC-09: Intervención finalizada y cancelada: se asigna sin reabrir, con su historial', async () => {
      const fin = await crearIntervencion();
      const f = await pedir('POST', `/api/intervenciones/${fin}/finalizar`, A.token, {
        estado_esperado: 'EN_PROCESO', trabajo_realizado: 'Arreglo terminado', ejecucion: 'INTERNA',
      });
      assert.strictEqual(f.status, 200, JSON.stringify(f.cuerpo));
      const can = await crearIntervencion();
      const c = await pedir('POST', `/api/intervenciones/${can}/cancelar`, A.token, { estado_esperado: 'EN_PROCESO', motivo: 'Era de otra máquina' });
      assert.strictEqual(c.status, 200, JSON.stringify(c.cuerpo));
      const sistema = String((await client.query('SELECT legajo FROM usuarios WHERE es_sistema LIMIT 1')).rows[0].legajo);
      for (const [int, estado] of [[fin, 'FINALIZADA'], [can, 'CANCELADA']] as const) {
        const n = numero();
        await importar({ numero: n, renglones: [{ int, descripcion: 'Rulemán 6204', unitario: 34000 }] });
        assert.strictEqual(await total(int), 34000, estado);
        assert.strictEqual((await client.query('SELECT estado FROM intervenciones WHERE id = $1', [int])).rows[0].estado, estado);
        const texto = `${comprobanteA(n)}, Rulemán 6204: $34.000`;
        assert.deepStrictEqual(await historial(int), [{ valor_nuevo: texto, motivo: null, legajo: sistema }]);
        // El historial de la API: el importe, solo para quien ve costos
        for (const [quien, esperado] of [[A, texto], [O, texto.replace(': $34.000', '')]] as const) {
          await client.query('UPDATE intervenciones SET responsable_usuario_id = $1 WHERE id = $2', [O.id, int]);
          const d = await pedir('GET', `/api/intervenciones/${int}`, quien.token);
          assert.strictEqual(d.status, 200, JSON.stringify(d.cuerpo));
          assert.ok(JSON.stringify(d.cuerpo).includes(JSON.stringify(esperado)), `${quien.legajo}: ${esperado}`);
          if (quien === O) assert.ok(!JSON.stringify(d.cuerpo).includes('$34.000'), 'Sin el importe');
        }
      }
    });

    // =========================================================================
    await t.test('CNC-10: Sin número pero con requerimiento: encuentra la intervención', async () => {
      const int = await crearIntervencion();
      const req = await solicitarOk(int, [await pedidoOk(int, { descripcion: 'Correa', cantidad: 1 })]);
      const inexistente = Number((await client.query('SELECT COALESCE(max(id), 0) + 1000000 AS n FROM intervenciones')).rows[0].n);
      const [n1, n2, n3] = [numero(), numero(), numero()];
      const r = await importar(
        { numero: n1, renglones: [{ req, descripcion: 'Correa', unitario: 100 }] },
        { numero: n2, renglones: [{ int: inexistente, req, descripcion: 'Correa', unitario: 200 }] },
        { numero: n3, renglones: [{ descripcion: 'Sin nada', unitario: 400 }] }
      );
      assert.deepStrictEqual([r.asignados, r.por_revisar, r.sin_intervencion], [2, 1, 1], JSON.stringify(r));
      assert.deepStrictEqual((await asignacion(n1)).slice(0, 3), ['ASIGNADO', null, int]);
      assert.deepStrictEqual((await asignacion(n2)).slice(0, 3), ['ASIGNADO', null, int]);
      assert.deepStrictEqual((await asignacion(n3)).slice(0, 3), ['PENDIENTE', 'SIN_INTERVENCION', null]);
      assert.strictEqual(await total(int), 300);
    });

    // =========================================================================
    await t.test('CNC-11: Cada decisión a mano, volver a automático, y la decisión que se conserva después de otra importación', async () => {
      const [i1, i2] = [await crearIntervencion(), await crearIntervencion()];
      const n = numero();
      await importar({ numero: n, renglones: [{ int: i1, descripcion: 'Flete', unitario: 3000 }] });
      const rid = await renglonId(n);

      // Ver cómo queda, sin guardar
      const vista = await decidir(rid, { decision: 'ASIGNAR', intervencion_id: i2, tipo_gasto: 'TRANSPORTE' }, A.token, true);
      assert.strictEqual(vista.status, 200, JSON.stringify(vista.cuerpo));
      assert.strictEqual(vista.cuerpo.simulada, true);
      assert.deepStrictEqual(vista.cuerpo.intervenciones, [
        { id: i1, total_antes: 3000, total_despues: 0 },
        { id: i2, total_antes: 0, total_despues: 3000 },
      ]);
      assert.deepStrictEqual([await total(i1), await total(i2)], [3000, 0]);
      assert.strictEqual((await asignacion(n))[5], false);

      // Es de otra intervención, con su tipo
      const r = await decidirOk(rid, { decision: 'ASIGNAR', intervencion_id: i2, tipo_gasto: 'TRANSPORTE' });
      assert.deepStrictEqual(r.asignacion.intervencion, { id: i2, eliminada: false });
      assert.deepStrictEqual([r.asignacion.manual, r.asignacion.usuario.id], [true, A.id]);
      assert.deepStrictEqual(await asignacion(n), ['ASIGNADO', null, i2, null, 'TRANSPORTE', true]);
      assert.deepStrictEqual([await total(i1), await total(i2)], [0, 3000]);
      assert.strictEqual((await historial(i1)).at(-1)!.valor_nuevo, `${comprobanteA(n)}, Flete: no suma, pasó a la intervención N.º ${i2}`);
      assert.strictEqual((await historial(i2)).at(-1)!.legajo, A.legajo);

      // Se conserva después de otra importación en las dos
      await importar({ numero: numero(), proveedor: provB, renglones: [{ int: i1, unitario: 10 }, { int: i2, unitario: 20 }] });
      assert.deepStrictEqual(await asignacion(n), ['ASIGNADO', null, i2, null, 'TRANSPORTE', true]);
      assert.deepStrictEqual([await total(i1), await total(i2)], [10, 3020]);

      // No corresponde, con su motivo
      for (const motivo of [undefined, 'No', 5]) {
        const mal = await decidir(rid, { decision: 'DESCARTAR', motivo });
        assert.deepStrictEqual([mal.status, mal.cuerpo.codigo], [422, 'DATOS_INVALIDOS'], JSON.stringify(mal.cuerpo));
      }
      const desc = await decidirOk(rid, { decision: 'DESCARTAR', motivo: 'Es de otra planta' });
      assert.deepStrictEqual([desc.asignacion.estado, desc.asignacion.motivo], ['DESCARTADO', 'Es de otra planta']);
      assert.deepStrictEqual([await total(i1), await total(i2)], [10, 20]);

      // Volver a automático: a la que dice el comprobante
      const auto = await automatico(rid);
      assert.strictEqual(auto.status, 200, JSON.stringify(auto.cuerpo));
      assert.deepStrictEqual(await asignacion(n), ['ASIGNADO', null, i1, null, 'SERVICIO_EXTERNO', false]);
      assert.deepStrictEqual([await total(i1), await total(i2)], [3010, 20]);

      // "Es otro gasto": un remito que parecía repetido se asigna a la misma
      const codigo = `DEC_${suf}`;
      const ri = numero();
      await importar(
        { numero: numero(), renglones: [{ int: i1, codigo, unitario: 100 }] },
        { tipo: 'RI', numero: ri, renglones: [{ int: i1, codigo, unitario: 100 }] }
      );
      assert.strictEqual(await total(i1), 3110);
      await decidirOk(await renglonId(ri), { decision: 'ASIGNAR', intervencion_id: i1 });
      assert.strictEqual(await total(i1), 3210);

      // Un total negativo no se guarda
      const nc = numero();
      const i3 = await crearIntervencion();
      await importar({ tipo: 'NC', numero: nc, renglones: [{ int: i3, unitario: 50 }] });
      const neg = await decidir(await renglonId(nc), { decision: 'ASIGNAR', intervencion_id: i3 });
      assert.deepStrictEqual([neg.status, neg.cuerpo.codigo], [409, 'TOTAL_NEGATIVO'], JSON.stringify(neg.cuerpo));
      assert.deepStrictEqual((await asignacion(nc)).slice(0, 2), ['PENDIENTE', 'ESPERA_FACTURA']);

      // Repetir lo mismo no agrega historial
      const antes = (await historial(i1)).length;
      await decidirOk(await renglonId(ri), { decision: 'ASIGNAR', intervencion_id: i1 });
      assert.strictEqual((await historial(i1)).length, antes);
    });

    // =========================================================================
    await t.test('CNC-12: Permisos y alcance', async () => {
      const int = await crearIntervencion();
      const n = numero();
      await importar({ numero: n, renglones: [{ int, unitario: 100 }] });
      const rid = await renglonId(n);
      const asignar = { decision: 'ASIGNAR', intervencion_id: int };
      const base = '/api/costos-recibidos';
      for (const [quien, token] of [['operario', O.token], ['consulta', C.token]] as const) {
        for (const [metodo, ruta, body] of [
          ['GET', `${base}/comprobantes`, undefined],
          ['GET', `${base}/por-revisar`, undefined],
          ['GET', `${base}/renglones/${rid}/opciones`, undefined],
          ['PUT', `${base}/renglones/${rid}/asignacion`, asignar],
          ['DELETE', `${base}/renglones/${rid}/asignacion`, undefined],
        ] as const) {
          const r = await pedir(metodo, ruta, token, body);
          assert.strictEqual(r.status, 403, `${quien}, ${metodo} ${ruta}: ${JSON.stringify(r.cuerpo)}`);
        }
      }
      // El responsable de mantenimiento, sí
      const resp = await decidir(rid, asignar, R.token);
      assert.strictEqual(resp.status, 200, JSON.stringify(resp.cuerpo));

      // Con los permisos, pero solo sobre lo que puede ver
      const P = await crearUsuario('Parcial', 'OPERARIO');
      for (const permiso of ['COSTOS_REGISTRAR', 'REPUESTOS_GESTIONAR']) {
        await client.query(
          `INSERT INTO usuario_permiso (usuario_id, permiso_id, efecto, alcance, otorgado_por_usuario_id)
           SELECT $1, id, 'CONCEDER', 'TODAS', $3 FROM permisos WHERE codigo = $2
           ON CONFLICT (usuario_id, permiso_id) DO UPDATE SET efecto = 'CONCEDER', alcance = 'TODAS'`,
          [P.id, permiso, A.id]
        );
      }
      const ajena = await decidir(rid, asignar, P.token);
      assert.deepStrictEqual([ajena.status, ajena.cuerpo.codigo], [404, 'INTERVENCION_NO_ENCONTRADA'], JSON.stringify(ajena.cuerpo));
      const soltar = await automatico(rid, P.token);
      assert.deepStrictEqual([soltar.status, soltar.cuerpo.codigo], [404, 'INTERVENCION_NO_ENCONTRADA']);
      const op = await pedir('GET', `${base}/renglones/${rid}/opciones`, P.token);
      assert.deepStrictEqual([op.status, op.cuerpo], [200, { opciones: [] }], 'No sugiere lo que no ve');
      await client.query('UPDATE intervenciones SET responsable_usuario_id = $1 WHERE id = $2', [P.id, int]);
      const propia = await decidir(rid, asignar, P.token);
      assert.strictEqual(propia.status, 200, JSON.stringify(propia.cuerpo));
      assert.deepStrictEqual(propia.cuerpo.intervenciones, [{ id: int, total_antes: null, total_despues: null }], 'Sin ver costos, sin totales');

      // Datos que no van
      for (const [caso, ruta, body, status, codigo] of [
        ['renglón que no existe', 999999999999, asignar, 404, 'RENGLON_NO_ENCONTRADO'],
        ['intervención que no existe', rid, { decision: 'ASIGNAR', intervencion_id: 999999999 }, 404, 'INTERVENCION_NO_ENCONTRADA'],
        ['intervención true', rid, { decision: 'ASIGNAR', intervencion_id: true }, 422, 'DATOS_INVALIDOS'],
        ['tipo que no existe', rid, { ...asignar, tipo_gasto: 'MANO_OBRA' }, 422, 'DATOS_INVALIDOS'],
        ['repuesto que no existe', rid, { ...asignar, repuesto_id: 999999999 }, 422, 'REPUESTO_INVALIDO'],
        ['guardar_codigo como texto', rid, { ...asignar, guardar_codigo: 'true' }, 422, 'DATOS_INVALIDOS'],
        ['decisión que no existe', rid, { decision: 'OTRA' }, 422, 'DATOS_INVALIDOS'],
      ] as const) {
        const r = await decidir(ruta, body);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [status, codigo], `${caso}: ${JSON.stringify(r.cuerpo)}`);
      }

      await apagado(async () => {
        for (const [metodo, ruta, body] of [
          ['GET', `${base}/por-revisar`, undefined],
          ['GET', `${base}/renglones/${rid}/opciones`, undefined],
          ['PUT', `${base}/renglones/${rid}/asignacion`, asignar],
          ['DELETE', `${base}/renglones/${rid}/asignacion`, undefined],
        ] as const) {
          const r = await pedir(metodo, ruta, A.token, body);
          assert.deepStrictEqual([r.status, r.cuerpo.codigo], [409, 'COMPRAS_NO_CONFIGURADO'], `${metodo} ${ruta}`);
        }
        assert.strictEqual(await total(int), 100, 'Lo asignado sigue contando');
      });
    });

    // =========================================================================
    await t.test('CNC-13: Importar mientras se carga un uso en la misma intervención: sin trabarse y con el total correcto', async () => {
      const rep = await crearRepuesto({ stock: 50, costo: 10 });
      const sinStock = await crearRepuesto();
      const [i1, i2] = [await crearIntervencion(), await crearIntervencion()];
      for (let vuelta = 0; vuelta < 3; vuelta++) {
        // El archivo trae las intervenciones al revés de su número, y los dos repuestos
        const [imp, u1, u2, h] = await Promise.all([
          subir([
            { numero: numero(), renglones: [{ int: i2, codigo: sinStock.codigo, unitario: 1000 }, { int: i1, codigo: sinStock.codigo, unitario: 2000 }] },
            { numero: numero(), renglones: [{ int: i1, codigo: rep.codigo, unitario: 10 }] },
          ]),
          usar(i1, rep.id, 1),
          usar(i2, sinStock.id, 1),
          costear(i1, { tipo: 'MANO_OBRA', usuario_id: O.id, horas: 1 }),
        ]);
        assert.deepStrictEqual([imp.status, u1.status, u2.status, h.status], [201, 201, 201, 201], JSON.stringify([imp.cuerpo, u1.cuerpo, u2.cuerpo, h.cuerpo]));
        assert.deepStrictEqual([await total(i1), await total(i2)], [(vuelta + 1) * 2010, (vuelta + 1) * 1000], `Vuelta ${vuelta + 1}`);
      }
    });

    // =========================================================================
    const rango = `desde=${new Date(Date.now() - 30 * 86400000).toISOString()}&hasta=${new Date(Date.now() + 86400000).toISOString()}`;
    async function reporte(cual: string, filtros: string) {
      const r = await pedir('GET', `/api/reportes/${cual}?${rango}&${filtros}`, A.token);
      assert.strictEqual(r.status, 200, `${cual}: ${JSON.stringify(r.cuerpo)}`);
      return r.cuerpo;
    }

    await t.test('CNC-14: Los reportes de costos, repuestos y evolución suman lo mismo que las intervenciones', async () => {
      const S2 = await crearSector('Sector CNC reportes');
      const rep = await crearRepuesto();
      const stock = await crearRepuesto({ stock: 5, costo: 100 });
      const [i1, i2] = [await crearIntervencion(S2.maquina), await crearIntervencion(S2.maquina)];
      await usarOk(i1, rep.id, 2);
      await usarOk(i1, stock.id, 1);
      await usarOk(i2, rep.id, 1);
      await costearOk(i2, { tipo: 'AJUSTE', descripcion: 'Redondeo', importe: 30, motivo: 'Ajuste acordado' });
      await importar(
        { numero: numero(), renglones: [{ int: i1, codigo: rep.codigo, cantidad: 2, unitario: 1000 }, { int: i1, codigo: `FUERA_${suf}`, unitario: 77 }] },
        { numero: numero(), hace: 5, renglones: [{ int: i1, descripcion: 'Rebobinado', unitario: 5000 }, { int: i1, codigo: stock.codigo, unitario: 100 }] },
        { tipo: 'NC', numero: numero(), renglones: [{ int: i1, codigo: rep.codigo, unitario: 1000 }] }
      );
      const suma = (await client.query(
        'SELECT SUM(costo_total_estimado)::float AS total, SUM(costo_repuestos)::float AS repuestos FROM intervenciones WHERE id = ANY($1)', [[i1, i2]]
      )).rows[0];
      assert.deepStrictEqual(suma, { total: 100 + 2000 + 77 + 5000 - 1000 + 30, repuestos: 1177 });

      const costos = await reporte('costos', `sector_id=${S2.id}`);
      assert.deepStrictEqual([costos.total, costos.por_tipo.repuestos, costos.por_tipo.servicio_externo, costos.por_tipo.ajuste], [suma.total, 1177, 5000, 30]);
      assert.strictEqual(costos.por_maquina[0].total, suma.total);
      const repuestos = await reporte('repuestos', `sector_id=${S2.id}`);
      assert.deepStrictEqual([repuestos.importe_total, repuestos.consumos], [suma.repuestos, 3]);
      assert.strictEqual(repuestos.por_repuesto.reduce((s: number, x: any) => s + x.importe, 0), suma.repuestos, 'Los renglones suman el total');
      const fuera = repuestos.por_repuesto.find((x: any) => x.repuesto === null);
      assert.deepStrictEqual([fuera.importe, fuera.cantidad, fuera.consumos], [77, 0, 0], 'Lo que no está en Repuestos, aparte');
      const evolucion = await reporte('evolucion', `sector_id=${S2.id}&agrupar=semana`);
      assert.strictEqual(evolucion.periodos.reduce((s: number, p: any) => s + p.costo.total, 0), suma.total);

      // 6.5: los usos que esperan su costo, en los dos reportes
      assert.deepStrictEqual([costos.costos_pendientes, repuestos.costos_pendientes], [1, 1], 'El de la segunda');
    });

    // =========================================================================
    await t.test('CNC-15: Reporte de compras: la factura cuenta una vez, el pedido del requerimiento no, el remito no', async () => {
      const S3 = await crearSector('Sector CNC compras');
      const rep = await crearRepuesto({ stock: 0 });
      const int = await crearIntervencion(S3.maquina);
      const p1 = await pedidoOk(int, { repuesto_id: rep.id, cantidad: 2, proveedor_id: provA.id });
      const p2 = await pedidoOk(int, { tipo: 'SERVICIO', descripcion: 'Rebobinado', cantidad: 1, proveedor_id: provB.id });
      const suelto = await pedidoOk(int, { descripcion: 'Arandelas', cantidad: 10, proveedor_id: provB.id });
      const req = await solicitarOk(int, [p1, p2]);
      for (const [pid, body] of [[p1, { ingresar_stock: true }], [p2, {}], [suelto, {}]] as const) {
        const r = await pedir('POST', `/api/intervenciones/${int}/pedidos/${pid}/recibir`, A.token, body);
        assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      }
      const compras = () => reporte('compras', `maquina_id=${S3.maquina}`);
      assert.deepStrictEqual((await compras()).filas.map((f: any) => f.descripcion), ['Arandelas'], 'Lo que fue en un requerimiento no cuenta');

      const [fc, fuera, ri, nc] = [numero(), numero(), numero(), numero()];
      await importar(
        { numero: fc, renglones: [{ int, req, codigo: rep.codigo, cantidad: 2, unitario: 500 }] },
        { numero: fuera, proveedor: provFuera, renglones: [{ int, req, descripcion: 'Rebobinado', unitario: 9000 }] },
        { tipo: 'RI', numero: ri, renglones: [{ int, descripcion: 'Grasa', unitario: 60 }] },
        { tipo: 'NC', numero: nc, renglones: [{ int, codigo: rep.codigo, unitario: 500 }] }
      );
      const r = await compras();
      const de = (num: number) => r.filas.filter((f: any) => f.comprobante?.endsWith(String(num).padStart(8, '0')));
      assert.deepStrictEqual(
        de(fc).map((f: any) => [f.comprobante, f.fecha, f.proveedor.id, f.repuesto.id, f.importe, f.origen.tipo, f.origen.intervencion.id]),
        [[comprobanteA(fc), haceDias(1), provA.id, rep.id, 1000, 'STOCK', int]],
        'La factura de algo con stock, una vez'
      );
      assert.deepStrictEqual(de(fuera).map((f: any) => [f.proveedor, f.importe, f.origen.tipo]), [[{ id: null, nombre: provFuera.nombre }, 9000, 'INTERVENCION']]);
      assert.deepStrictEqual(de(nc).map((f: any) => f.importe), [-500]);
      assert.deepStrictEqual(de(ri), [], 'Un remito interno no es una compra');
      assert.strictEqual(r.total, 1000 + 9000 - 500);
      assert.strictEqual(r.compras, 4);
      assert.ok(r.por_proveedor.some((g: any) => g.proveedor?.id === null && g.proveedor.nombre === provFuera.nombre && g.importe === 9000));

      await decidirOk(await renglonId(fuera), { decision: 'DESCARTAR', motivo: 'No es de mantenimiento' });
      assert.strictEqual((await compras()).total, 500, 'Lo descartado no cuenta');
    });

    // =========================================================================
    await t.test('CNC-16: Una preventiva completa: previstos pedidos, recibidos, tarea marcada y factura; el costo, una vez', async () => {
      const rep = await crearRepuesto();
      const tipoPreventivo = Number((await client.query(`SELECT id FROM tipos_intervencion WHERE codigo = 'PREVENTIVO'`)).rows[0].id);
      const planId = Number((await client.query(
        'INSERT INTO planes_mantenimiento (maquina_id, nombre, creado_por_usuario_id) VALUES ($1, $2, $3) RETURNING id',
        [S1.maquina, `Plan CNC ${suf}`, A.id]
      )).rows[0].id);
      const planTarea = Number((await client.query(
        `INSERT INTO plan_tareas (plan_id, orden, accion, frecuencia_valor, frecuencia_unidad, primera_fecha)
         VALUES ($1, 1, 'Cambiar rodamiento', 1, 'MESES', hoy_instalacion()) RETURNING id`,
        [planId]
      )).rows[0].id);
      const int = Number((await client.query(
        `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado, plan_mantenimiento_id)
         VALUES ($1, $2, $3, 'Preventivo CNC', 'PENDIENTE', $4) RETURNING id`,
        [S1.maquina, tipoPreventivo, A.id, planId]
      )).rows[0].id);
      createdIntervencionIds.push(int);
      const ini = await pedir('POST', `/api/intervenciones/${int}/iniciar`, A.token, { estado_esperado: 'PENDIENTE' });
      assert.strictEqual(ini.status, 200, JSON.stringify(ini.cuerpo));
      const tarea = Number((await client.query(
        `INSERT INTO intervencion_tareas (intervencion_id, plan_tarea_id, orden, accion, fecha_programada)
         VALUES ($1, $2, 1, 'Cambiar rodamiento', hoy_instalacion()) RETURNING id`,
        [int, planTarea]
      )).rows[0].id);
      const previsto = Number((await client.query(
        'INSERT INTO intervencion_tarea_repuestos (intervencion_tarea_id, repuesto_id, cantidad_prevista, orden) VALUES ($1, $2, 2, 1) RETURNING id',
        [tarea, rep.id]
      )).rows[0].id);

      const pid = await pedidoOk(int, { repuesto_id: rep.id, cantidad: 2 });
      const req = await solicitarOk(int, [pid]);
      const rec = await pedir('POST', `/api/intervenciones/${int}/pedidos/${pid}/recibir`, A.token, {});
      assert.strictEqual(rec.status, 200, JSON.stringify(rec.cuerpo));
      const marca = await pedir('PATCH', `/api/intervenciones/${int}/tareas/${tarea}`, A.token, { hecha: true, repuestos: [{ id: previsto, cantidad: 2 }] });
      assert.strictEqual(marca.status, 200, JSON.stringify(marca.cuerpo));
      let d = await detalleRepuestos(int);
      assert.deepStrictEqual(d.consumos.map((x: any) => [x.cantidad, x.importe, x.costo_por_recibir, x.costo_recibido]), [[2, 0, true, false]]);
      assert.deepStrictEqual([d.costos_pendientes, await total(int)], [1, 0]);

      await importar({ numero: numero(), renglones: [{ int, req, codigo: rep.codigo, cantidad: 2, unitario: 1700 }] });
      d = await detalleRepuestos(int);
      assert.deepStrictEqual(d.consumos.map((x: any) => x.costo_recibido), [true]);
      assert.deepStrictEqual([d.costos_pendientes, await total(int)], [0, 3400]);
    });

    // =========================================================================
    await t.test('CNC-17: Importar dos veces lo mismo no cambia nada ni escribe historial', async () => {
      const int = await crearIntervencion();
      const archivo: Comprobante[] = [
        { numero: numero(), renglones: [{ int, codigo: `DOS_${suf}`, unitario: 100 }, { unitario: 5 }] },
        { tipo: 'RI', numero: numero(), renglones: [{ int, codigo: `DOS_${suf}`, unitario: 100 }] },
      ];
      const simulado = await subir(archivo, true);
      assert.strictEqual(simulado.status, 200, JSON.stringify(simulado.cuerpo));
      assert.deepStrictEqual([await total(int), (await historial(int)).length], [0, 0], 'Simular no deja nada');
      const real = await importar(...archivo);
      for (const k of ['asignados', 'por_revisar', 'al_stock', 'total', 'advertencias']) {
        assert.deepStrictEqual(simulado.cuerpo[k], real[k], `simular da lo mismo: ${k}`);
      }
      const foto = async () => ({
        total: await total(int),
        historial: await historial(int),
        asignaciones: (await client.query(
          `SELECT row_to_json(a) AS f FROM renglon_asignaciones a JOIN comprobante_renglones r ON r.id = a.renglon_id
           JOIN comprobantes_costo c ON c.id = r.comprobante_id WHERE c.numero = ANY($1) ORDER BY a.renglon_id`,
          [archivo.map((x) => x.numero)]
        )).rows.map((x) => x.f),
      });
      const antes = await foto();
      assert.strictEqual(antes.total, 100);
      assert.strictEqual(antes.historial.length, 2, 'Una línea por renglón');
      const otra = await subir(archivo);
      assert.deepStrictEqual([otra.status, otra.cuerpo.nuevos, otra.cuerpo.repetidos, otra.cuerpo.asignados], [201, 0, 2, 0]);
      assert.deepStrictEqual(await foto(), antes);
    });

    // =========================================================================
    await t.test('CNC-18: costos_pendientes: antes, después de la factura, y con YA_DISPONIBLE', async () => {
      const [r1, r2, r3] = [await crearRepuesto(), await crearRepuesto(), await crearRepuesto({ stock: 5 })];
      const int = await crearIntervencion();
      const pendientes = async () => [(await detalleRepuestos(int)).costos_pendientes, (await detalleCostos(int)).costos_pendientes];
      assert.deepStrictEqual(await pendientes(), [0, 0]);
      await usarOk(int, r1.id, 1);
      await usarOk(int, r2.id, 1);
      await usarOk(int, r3.id, 1);
      assert.deepStrictEqual(await pendientes(), [2, 2], 'El que lleva stock no espera nada');
      await usarOk(int, r2.id, 1, { motivo_sin_pedido: 'YA_DISPONIBLE' });
      assert.deepStrictEqual(await pendientes(), [2, 2], 'Lo que ya tenían, tampoco');
      await importar({ numero: numero(), renglones: [{ int, codigo: r1.codigo, unitario: 10 }] });
      assert.deepStrictEqual(await pendientes(), [1, 1]);
      // Sin permiso para ver costos, los importes no van
      await client.query('UPDATE intervenciones SET responsable_usuario_id = $1 WHERE id = $2', [O.id, int]);
      for (const d of [await detalleRepuestos(int, O.token), await detalleCostos(int, O.token)]) {
        assert.strictEqual(d.costos_pendientes, 1);
        assert.deepStrictEqual(d.recibidos.map((x: any) => [x.estado, x.importe]), [['ASIGNADO', null]]);
      }
    });

    // =========================================================================
    await t.test('CNC-31: Al eliminar la intervención, sus costos automáticos quedan por revisar', async () => {
      // Solo se elimina una pendiente, sin empezar
      const int = await crearIntervencion(S1.maquina, false);
      const n = numero();
      await importar({ numero: n, renglones: [{ int, unitario: 100 }] });
      assert.deepStrictEqual((await asignacion(n)).slice(0, 3), ['ASIGNADO', null, int]);
      const el = await pedir('POST', `/api/intervenciones/${int}/eliminar`, A.token, { motivo: 'Cargada por error' });
      assert.strictEqual(el.status, 200, JSON.stringify(el.cuerpo));
      assert.deepStrictEqual((await asignacion(n)).slice(0, 3), ['PENDIENTE', 'SIN_INTERVENCION', null]);
    });

    // =========================================================================
    await t.test('CNC-32: Un ajuste que con lo nuevo daría negativo no hace fallar el archivo: eso queda por revisar', async () => {
      const [int, otra] = [await crearIntervencion(), await crearIntervencion()];
      const codigo = `AJ_${suf}`;
      const [ri, fc, bien] = [numero(), numero(), numero()];
      await importar({ tipo: 'RI', numero: ri, renglones: [{ int, codigo, unitario: 100 }] });
      await costearOk(int, { tipo: 'AJUSTE', descripcion: 'Bonificación', importe: -90, motivo: 'Bonificación acordada' });
      assert.strictEqual(await total(int), 10);
      // La factura desplaza al remito, y con el ajuste daría 80 − 90
      const r = await importar(
        { numero: fc, renglones: [{ int, codigo, unitario: 80 }] },
        { numero: bien, renglones: [{ int: otra, unitario: 55 }] }
      );
      assert.deepStrictEqual([r.asignados, r.por_revisar], [1, 1], JSON.stringify(r));
      assert.ok(r.advertencias.some((x: string) => x.includes(`N.º ${int} quedaría negativo`)), JSON.stringify(r.advertencias));
      assert.deepStrictEqual((await asignacion(fc)).slice(0, 3), ['PENDIENTE', 'SIN_PROCESAR', int]);
      assert.deepStrictEqual((await asignacion(ri)).slice(0, 3), ['ASIGNADO', null, int], 'Lo que ya estaba no se toca');
      assert.deepStrictEqual([await total(int), await total(otra)], [10, 55]);
    });

    // =========================================================================
    await t.test('CNC-33: Por revisar, el filtro por estado y las intervenciones sugeridas con su porqué', async () => {
      const porRevisar = async () => {
        const r = await pedir('GET', '/api/costos-recibidos/por-revisar', R.token);
        assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
        return r.cuerpo;
      };
      const rep = await crearRepuesto();
      const [conRep, conProv, cerrada, propia] = [await crearIntervencion(), await crearIntervencion(), await crearIntervencion(), await crearIntervencion()];
      await usarOk(conRep, rep.id, 1);
      const proveedor = await crearProveedor('Taller Ejemplo', 'PC');
      await pedidoOk(conProv, { descripcion: 'Correa', cantidad: 1, proveedor_id: proveedor.id });
      await usarOk(cerrada, rep.id, 1);
      const f = await pedir('POST', `/api/intervenciones/${cerrada}/finalizar`, A.token, {
        estado_esperado: 'EN_PROCESO', trabajo_realizado: 'Arreglo terminado', ejecucion: 'INTERNA',
      });
      assert.strictEqual(f.status, 200, JSON.stringify(f.cuerpo));

      const antes = await porRevisar();
      const [suelto, asignado] = [numero(), numero()];
      await importar(
        { numero: suelto, proveedor, renglones: [{ codigo: rep.codigo, unitario: 123.45 }] },
        { numero: asignado, proveedor, renglones: [{ int: propia, descripcion: 'Rebobinado', unitario: 10 }] }
      );
      const ahora = await porRevisar();
      assert.deepStrictEqual([ahora.cantidad - antes.cantidad, Math.round((ahora.importe - antes.importe) * 100)], [1, 12345]);

      const opciones = async (num: number) => {
        const r = await pedir('GET', `/api/costos-recibidos/renglones/${await renglonId(num)}/opciones`, A.token);
        assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
        return r.cuerpo.opciones as any[];
      };
      const sugeridas = await opciones(suelto);
      assert.deepStrictEqual(sugeridas.map((o) => [o.id, o.motivos]), [[cerrada, ['REPUESTO']], [conRep, ['REPUESTO']], [conProv, ['PROVEEDOR']]]);
      assert.strictEqual(sugeridas[0].estado, 'FINALIZADA');
      assert.strictEqual(sugeridas[2].total, 0);
      // Cerrada más de 60 días antes del comprobante: no se sugiere
      await client.query(`UPDATE intervenciones SET fecha_falla = $1::date, fecha_inicio = $1::date, fecha_finalizacion = $1::date WHERE id = $2`, [haceDias(70), cerrada]);
      assert.deepStrictEqual((await opciones(suelto)).map((o) => o.id), [conRep, conProv]);
      assert.deepStrictEqual((await opciones(asignado)).map((o) => [o.id, o.motivos[0]]).slice(0, 1), [[propia, 'COMPROBANTE']]);

      const lista = async (filtros: string) => {
        const r = await pedir('GET', `/api/costos-recibidos/comprobantes?limit=100&${filtros}`, R.token);
        assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
        return (r.cuerpo.comprobantes as any[]).filter((x) => x.numero === suelto || x.numero === asignado);
      };
      const pend = await lista('estado=PENDIENTE');
      assert.deepStrictEqual(pend.map((x) => x.numero), [suelto]);
      const a = pend[0].renglones[0].asignacion;
      assert.deepStrictEqual([a.estado, a.motivo_pendiente, a.intervencion, a.repuesto.id, a.tipo_gasto, a.manual], ['PENDIENTE', 'SIN_INTERVENCION', null, rep.id, 'REPUESTOS', false]);
      assert.deepStrictEqual((await lista('estado=ASIGNADO')).map((x) => x.numero), [asignado]);
      const mal = await pedir('GET', '/api/costos-recibidos/comprobantes?estado=OTRO', R.token);
      assert.deepStrictEqual([mal.status, mal.cuerpo.codigo], [422, 'DATOS_INVALIDOS']);
      // Asignado a mano, también sale por la intervención que se eligió
      await decidirOk(await renglonId(suelto), { decision: 'ASIGNAR', intervencion_id: conRep });
      assert.deepStrictEqual((await lista(`intervencion=${conRep}`)).map((x) => x.numero), [suelto]);
    });

    // =========================================================================
    await t.test('CNC-34: El tipo por el requerimiento: solo materiales, "Repuestos"; mezclado, servicio externo', async () => {
      const int = await crearIntervencion();
      const materiales = await solicitarOk(int, [
        await pedidoOk(int, { descripcion: 'Rulemán chico', cantidad: 1 }),
        await pedidoOk(int, { descripcion: 'Retén', cantidad: 1 }),
      ]);
      const mezclado = await solicitarOk(int, [
        await pedidoOk(int, { descripcion: 'Correa', cantidad: 1 }),
        await pedidoOk(int, { tipo: 'SERVICIO', descripcion: 'Rebobinado', cantidad: 1 }),
      ]);
      const n = numero();
      await importar({
        numero: n,
        renglones: [
          { int, req: materiales, descripcion: 'RODAMIENTO 6204 2RS', unitario: 100 },
          { int, req: mezclado, descripcion: 'CORREA TRAPEZOIDAL', unitario: 200 },
          { int, req: mezclado, descripcion: 'correa', unitario: 400 },
        ],
      });
      assert.deepStrictEqual(await asignacion(n, 1), ['ASIGNADO', null, int, null, 'REPUESTOS', false]);
      assert.deepStrictEqual(await asignacion(n, 2), ['ASIGNADO', null, int, null, 'SERVICIO_EXTERNO', false]);
      assert.deepStrictEqual(await asignacion(n, 3), ['ASIGNADO', null, int, null, 'REPUESTOS', false], 'Con la misma descripción, el del pedido');
      const d = await detalleCostos(int);
      assert.deepStrictEqual([d.resumen.repuestos, d.resumen.servicio_externo], [500, 200]);
    });

    // =========================================================================
    await t.test('CNC-35: El número y el requerimiento no coinciden: por revisar, sin sumar en ninguna, y asignado al elegir', async () => {
      // La primera, pendiente, para poder eliminarla al final; la otra, en proceso, para poder pedir
      const [dice, del] = [await crearIntervencion(S1.maquina, false), await crearIntervencion()];
      const req = await solicitarOk(del, [await pedidoOk(del, { descripcion: 'Correa', cantidad: 1 })]);
      const [n, igual] = [numero(), numero()];
      const archivo: Comprobante[] = [
        { numero: n, renglones: [{ int: dice, req, descripcion: 'Correa', unitario: 100 }] },
        { numero: igual, renglones: [{ int: del, req, descripcion: 'Correa', unitario: 7 }] },
      ];
      const simulado = await subir(archivo, true);
      const r = await importar(...archivo);
      assert.deepStrictEqual([r.asignados, r.por_revisar, r.sin_intervencion], [1, 1, 0], JSON.stringify(r));
      assert.ok(
        r.advertencias.includes(`Línea 2: dice N.º ${dice}, pero el requerimiento ${req} es de la N.º ${del}. Mantenimiento la elige a mano`),
        JSON.stringify(r.advertencias)
      );
      assert.deepStrictEqual(simulado.cuerpo.advertencias, r.advertencias);
      assert.deepStrictEqual(await asignacion(n), ['PENDIENTE', 'NO_COINCIDE', null, null, 'REPUESTOS', false]);
      assert.deepStrictEqual((await asignacion(igual)).slice(0, 3), ['ASIGNADO', null, del]);
      assert.deepStrictEqual([await total(dice), await total(del)], [0, 7]);
      for (const i of [dice, del]) assert.ok((await detalleCostos(i)).recibidos.every((x: any) => x.estado === 'ASIGNADO'), 'En el detalle de ninguna');
      assert.deepStrictEqual(await historial(dice), []);

      // En la lista, con los dos números
      const lista = await pedir('GET', `/api/costos-recibidos/comprobantes?limit=100&estado=PENDIENTE&intervencion=${dice}`, R.token);
      const enLista = lista.cuerpo.comprobantes.find((x: any) => x.numero === n).renglones[0].asignacion;
      const numeros = { intervencion: dice, requerimiento: req, intervencion_requerimiento: del };
      assert.deepStrictEqual([enLista.motivo_pendiente, enLista.no_coincide, enLista.intervencion], ['NO_COINCIDE', numeros, null]);

      // Las dos, primero entre las sugeridas, con su porqué
      const rid = await renglonId(n);
      const otraDelProveedor = await crearIntervencion();
      await pedidoOk(otraDelProveedor, { descripcion: 'Otra cosa', cantidad: 1, proveedor_id: provA.id });
      const opciones = async () => (await pedir('GET', `/api/costos-recibidos/renglones/${rid}/opciones`, A.token)).cuerpo.opciones as any[];
      const sugeridas = await opciones();
      assert.deepStrictEqual(sugeridas.slice(0, 2).map((o) => [o.id, o.motivos]), [[dice, ['COMPROBANTE']], [del, ['REQUERIMIENTO']]]);
      assert.ok(sugeridas.length > 2, 'Después, las del mismo proveedor');

      // Al elegir, suma ahí; al volver a automático, otra vez por revisar
      const d = await decidirOk(rid, { decision: 'ASIGNAR', intervencion_id: del });
      assert.strictEqual('no_coincide' in d.asignacion, false);
      assert.deepStrictEqual((await asignacion(n)).slice(0, 3), ['ASIGNADO', null, del]);
      assert.deepStrictEqual([await total(dice), await total(del)], [0, 107]);
      assert.deepStrictEqual((await opciones()).slice(0, 2).map((o) => o.id), [dice, del]);
      const vuelta = await automatico(rid);
      assert.deepStrictEqual([vuelta.status, vuelta.cuerpo.asignacion.no_coincide], [200, numeros], JSON.stringify(vuelta.cuerpo));
      assert.strictEqual(await total(del), 7);
      assert.match((await historial(del)).at(-1)!.valor_nuevo, /no suma, por revisar \(el requerimiento es de otra intervención\)$/);

      // Descartado: tampoco suma en ninguna
      await decidirOk(rid, { decision: 'DESCARTAR', motivo: 'No es de mantenimiento' });
      assert.deepStrictEqual((await asignacion(n)).slice(0, 3), ['DESCARTADO', null, null]);
      assert.strictEqual((await automatico(rid)).status, 200);

      // Un requerimiento que apareció después de asignarlo: al recalcular, deja de sumar
      await client.query(`UPDATE renglon_asignaciones SET estado = 'ASIGNADO', motivo_pendiente = NULL, intervencion_id = $2 WHERE renglon_id = $1`, [rid, dice]);
      await importar({ numero: numero(), renglones: [{ int: dice, unitario: 3 }] });
      assert.deepStrictEqual((await asignacion(n)).slice(0, 3), ['PENDIENTE', 'NO_COINCIDE', null]);
      assert.strictEqual(await total(dice), 3);

      // Con una de las dos eliminada, vale la otra: la que ya estaba y una nueva
      const el = await pedir('POST', `/api/intervenciones/${dice}/eliminar`, A.token, { motivo: 'Cargada por error' });
      assert.strictEqual(el.status, 200, JSON.stringify(el.cuerpo));
      assert.deepStrictEqual((await asignacion(n)).slice(0, 3), ['ASIGNADO', null, del]);
      assert.strictEqual(await total(del), 107);
      const otro = numero();
      await importar({ numero: otro, renglones: [{ int: dice, req, descripcion: 'Correa', unitario: 20 }] });
      assert.deepStrictEqual((await asignacion(otro)).slice(0, 3), ['ASIGNADO', null, del]);
      assert.strictEqual(await total(del), 127);
    });

    // =========================================================================
    // Etapa CO4 (D-050): lo que se avisa de cada costo, por su requerimiento
    // =========================================================================
    async function recibirOk(int: number, pid: number, body: unknown) {
      const r = await pedir('POST', `/api/intervenciones/${int}/pedidos/${pid}/recibir`, A.token, body);
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      return r.cuerpo;
    }
    /** Pedidos de repuestos sin código, uno por cantidad, en un solo requerimiento. */
    async function pedirSinCodigo(int: number, cantidades: number[]) {
      const pedidos: { id: number; cantidad: number }[] = [];
      for (const cantidad of cantidades) {
        const rep = await crearRepuesto({ codigo: null });
        pedidos.push({ id: await pedidoOk(int, { repuesto_id: rep.id, cantidad }), cantidad });
      }
      const req = await solicitarOk(int, pedidos.map((p) => p.id));
      const recibirYUsar = async () => {
        for (const p of pedidos) await recibirOk(int, p.id, { usar: { cantidad: p.cantidad } });
      };
      return { req, pedidos, recibirYUsar };
    }
    const pendientes = async (int: number) => {
      const [r, c] = [await detalleRepuestos(int), await detalleCostos(int)];
      assert.strictEqual(r.costos_pendientes, c.costos_pendientes, 'Las dos tarjetas, lo mismo');
      return r.costos_pendientes as number;
    };
    const porRequerimiento = async (int: number) => (await detalleRepuestos(int)).consumos.map((x: any) => x.costo_requerimiento);
    async function solicitudesDe(int: number, token = A.token) {
      const r = await pedir('GET', `/api/intervenciones/${int}/solicitudes`, token);
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      return r.cuerpo.solicitudes as any[];
    }

    await t.test('CL-01: Un pedido sin código y su factura con otra descripción: al recibirlo y usarlo, cero pendientes y el mismo total', async () => {
      const int = await crearIntervencion();
      const { req, recibirYUsar } = await pedirSinCodigo(int, [4]);
      await importar({ numero: numero(), renglones: [{ int, req, descripcion: 'RODAM BLIND', cantidad: 4, unitario: 8500 }] });
      assert.strictEqual(await total(int), 34000);
      await recibirYUsar();
      assert.deepStrictEqual([await pendientes(int), await total(int)], [0, 34000]);
      assert.deepStrictEqual(await porRequerimiento(int), [{ id: req, estado: 'INCLUIDO' }]);
      const uso = (await detalleRepuestos(int)).consumos[0];
      assert.deepStrictEqual([uso.costo_por_recibir, uso.costo_recibido, uso.importe], [true, false, 0], 'No se une con el renglón');

      // El orden al revés, y una factura que no dice el requerimiento: no se sabe
      const otra = await crearIntervencion();
      const p2 = await pedirSinCodigo(otra, [1]);
      await p2.recibirYUsar();
      assert.deepStrictEqual([await pendientes(otra), await porRequerimiento(otra)], [1, [null]]);
      await importar({ numero: numero(), renglones: [{ int: otra, descripcion: 'Sin requerimiento', unitario: 10 }] });
      assert.deepStrictEqual([await pendientes(otra), await porRequerimiento(otra)], [1, [null]]);
      // Una nota de crédito tampoco es el costo de un uso; un remito interno, sí
      await importar({ tipo: 'NC', numero: numero(), renglones: [{ int: otra, req: p2.req, descripcion: 'Bonificación', unitario: 1 }] });
      assert.strictEqual(await pendientes(otra), 1);
      await importar({ tipo: 'RI', numero: numero(), renglones: [{ int: otra, req: p2.req, descripcion: 'Del depósito', unitario: 20 }] });
      assert.deepStrictEqual([await pendientes(otra), await total(otra)], [0, 29]);
    });

    await t.test('CL-02: Dos usos y un renglón: 1 pendiente. Llega el otro: cero', async () => {
      const int = await crearIntervencion();
      const { req, recibirYUsar } = await pedirSinCodigo(int, [1, 2]);
      await recibirYUsar();
      assert.strictEqual(await pendientes(int), 2);
      await importar({ numero: numero(), renglones: [{ int, req, descripcion: 'Uno', unitario: 100 }] });
      assert.strictEqual(await pendientes(int), 1);
      const sinIdentificar = { id: req, estado: 'SIN_IDENTIFICAR' };
      assert.deepStrictEqual(await porRequerimiento(int), [sinIdentificar, sinIdentificar], 'No se sabe cuál');
      await importar({ numero: numero(), renglones: [{ int, req, descripcion: 'Otro', unitario: 200 }] });
      const incluido = { id: req, estado: 'INCLUIDO' };
      assert.deepStrictEqual([await pendientes(int), await porRequerimiento(int), await total(int)], [0, [incluido, incluido], 300]);
    });

    await t.test('CL-03: Uno con código y uno sin código en el mismo requerimiento', async () => {
      const int = await crearIntervencion();
      const [con, sin] = [await crearRepuesto(), await crearRepuesto({ codigo: null })];
      const [p1, p2] = [await pedidoOk(int, { repuesto_id: con.id, cantidad: 1 }), await pedidoOk(int, { repuesto_id: sin.id, cantidad: 1 })];
      const req = await solicitarOk(int, [p1, p2]);
      for (const p of [p1, p2]) await recibirOk(int, p, { usar: { cantidad: 1 } });
      // El del código cubre solo al suyo
      await importar({ numero: numero(), renglones: [{ int, req, codigo: con.codigo, unitario: 100 }] });
      let usos = (await detalleRepuestos(int)).consumos;
      assert.deepStrictEqual(usos.map((x: any) => [x.costo_recibido, x.costo_requerimiento]), [[true, null], [false, null]]);
      assert.strictEqual(await pendientes(int), 1);
      await importar({ numero: numero(), renglones: [{ int, req, descripcion: 'Sin código', unitario: 50 }] });
      usos = (await detalleRepuestos(int)).consumos;
      assert.deepStrictEqual(usos.map((x: any) => [x.costo_recibido, x.costo_requerimiento]), [[true, null], [false, { id: req, estado: 'INCLUIDO' }]]);
      assert.deepStrictEqual([await pendientes(int), await total(int)], [0, 150]);
    });

    await t.test('CL-04: Los reportes cuentan los mismos pendientes que la intervención', async () => {
      const S4 = await crearSector('Sector CL reportes');
      const [i1, i2] = [await crearIntervencion(S4.maquina), await crearIntervencion(S4.maquina)];
      const [r1, r2] = [await pedirSinCodigo(i1, [1, 1, 1]), await pedirSinCodigo(i2, [1])];
      await r1.recibirYUsar();
      await r2.recibirYUsar();
      const enReportes = async () => {
        const [c, r] = [await reporte('costos', `sector_id=${S4.id}`), await reporte('repuestos', `sector_id=${S4.id}`)];
        assert.strictEqual(c.costos_pendientes, r.costos_pendientes);
        return c.costos_pendientes;
      };
      assert.strictEqual(await enReportes(), 4);
      await importar({
        numero: numero(),
        renglones: [{ int: i1, req: r1.req, descripcion: 'Uno', unitario: 10 }, { int: i2, req: r2.req, descripcion: 'Otro', unitario: 10 }],
      });
      assert.deepStrictEqual([await pendientes(i1), await pendientes(i2), await enReportes()], [2, 0, 2]);

      // Por período: cada uso cuenta en uno solo, y entre todos dan lo mismo
      const usos = (await client.query('SELECT id FROM intervencion_repuestos WHERE intervencion_id = $1 ORDER BY id', [i1])).rows;
      await client.query(`UPDATE intervencion_repuestos SET creado_en = NOW() - INTERVAL '10 days' WHERE id = ANY($1)`, [usos.slice(0, 2).map((u) => u.id)]);
      const entre = async (desde: number, hasta: number) => {
        const f = (d: number) => new Date(Date.now() + d * 86400000).toISOString();
        const r = await pedir('GET', `/api/reportes/costos?desde=${f(desde)}&hasta=${f(hasta)}&sector_id=${S4.id}`, A.token);
        assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
        return r.cuerpo.costos_pendientes;
      };
      assert.deepStrictEqual([await entre(-20, -5), await entre(-5, 1), await entre(-20, 1)], [1, 1, 2]);
    });

    await t.test('CL-05: La factura antes de recibir: el pedido sigue "Pedido" y la intervención no cambia de estado', async () => {
      const int = await crearIntervencion();
      const { req, pedidos } = await pedirSinCodigo(int, [1]);
      const esperar = await pedir('POST', `/api/intervenciones/${int}/espera-repuestos`, A.token, { estado_esperado: 'EN_PROCESO', observacion: 'Esperando lo pedido' });
      assert.strictEqual(esperar.status, 200, JSON.stringify(esperar.cuerpo));
      const foto = async () => ({
        estado: (await client.query('SELECT estado FROM intervenciones WHERE id = $1', [int])).rows[0].estado,
        pedidos: (await client.query('SELECT id::int AS id, estado, recibido_en, consumo_id FROM pedidos_repuesto WHERE intervencion_id = $1', [int])).rows,
        estados: (await client.query('SELECT count(*)::int AS n FROM historial_estados_intervencion WHERE intervencion_id = $1', [int])).rows[0].n,
      });
      const antes = await foto();
      assert.deepStrictEqual([antes.estado, antes.pedidos], ['EN_ESPERA_REPUESTOS', [{ id: pedidos[0].id, estado: 'PEDIDO', recibido_en: null, consumo_id: null }]]);
      await importar({ numero: numero(), renglones: [{ int, req, descripcion: 'Correa', unitario: 700 }] });
      assert.deepStrictEqual(await foto(), antes);
      assert.strictEqual(await total(int), 700, 'El costo sí suma');
      assert.strictEqual((await solicitudesDe(int))[0].costo.comprobantes.length, 1);
    });

    await t.test('CL-06: Sin COSTOS_VER, ningún importe en la respuesta de los requerimientos', async () => {
      const int = await crearIntervencion();
      const { req } = await pedirSinCodigo(int, [1]);
      const vacio = { comprobantes: [], total: 0, por_revisar: 0 };
      assert.deepStrictEqual((await solicitudesDe(int))[0].costo, vacio);
      const [fc, ri] = [numero(), numero()];
      await importar(
        { numero: fc, hace: 2, renglones: [{ int, req, descripcion: 'Correa', unitario: 34000 }, { int, req, descripcion: 'Flete', unitario: 0.5 }] },
        { tipo: 'RI', numero: ri, renglones: [{ int, req, descripcion: 'Grasa', unitario: 6000 }, { int, descripcion: 'Sin requerimiento', unitario: 1 }] }
      );
      const costo = (await solicitudesDe(int))[0].costo;
      assert.deepStrictEqual(
        [costo.total, costo.por_revisar, costo.comprobantes.map((x: any) => [x.tipo, x.letra, x.punto_venta, x.numero, x.al_stock, x.importe])],
        [40000.5, 0, [['FC', 'A', 3, fc, false, 34000.5], ['RI', null, 0, ri, false, 6000]]]
      );
      await client.query('UPDATE intervenciones SET responsable_usuario_id = $1 WHERE id = $2', [O.id, int]);
      const sin = (await solicitudesDe(int, O.token))[0].costo;
      assert.deepStrictEqual([sin.total, sin.comprobantes.map((x: any) => x.importe)], [null, [null, null]]);
      assert.ok(!/34000|40000|6000/.test(JSON.stringify(sin)), JSON.stringify(sin));
    });

    await t.test('CL-07: por_intervencion: dos intervenciones, una por revisar y una al stock', async () => {
      const [i1, i2] = [await crearIntervencion(), await crearIntervencion()];
      const stock = await crearRepuesto({ stock: 0 });
      const repetido = numero();
      await importar({ numero: repetido, renglones: [{ int: i1, unitario: 999 }] });
      const archivo: Comprobante[] = [
        { numero: numero(), renglones: [{ int: i2, unitario: 100.25 }, { int: i1, unitario: 30 }, { descripcion: 'Sin intervención', unitario: 5 }] },
        { numero: numero(), renglones: [{ int: i1, unitario: 12 }, { int: i1, codigo: stock.codigo, cantidad: 2, unitario: 50 }] },
        // Ya estaba, con otro importe
        { numero: repetido, renglones: [{ int: i1, unitario: 1 }] },
      ];
      const maquina = { codigo: `CNC${S1.id}-${suf}`, nombre: 'Máquina de prueba' };
      const esperado = [
        { intervencion: { id: i1, maquina }, importe: 42 },
        { intervencion: { id: i2, maquina }, importe: 100.25 },
        { intervencion: null, importe: 100 },
      ];
      for (const simular of [true, false]) {
        const r = (await subir(archivo, simular)).cuerpo;
        assert.deepStrictEqual([r.asignados, r.por_revisar, r.al_stock], [3, 1, 1], JSON.stringify(r));
        assert.deepStrictEqual(r.por_intervencion, esperado);
        assert.deepStrictEqual(r.comprobantes_distintos, [comprobanteA(repetido).replace('Factura', 'la factura')]);
      }
      const otra = (await subir(archivo)).cuerpo;
      assert.deepStrictEqual([otra.nuevos, otra.por_intervencion], [0, []], 'Lo que ya estaba no figura');
    });

    await t.test('CL-08: Un uso cargado al marcar la tarea es del requerimiento, si el repuesto se pidió en uno solo', async () => {
      const tipoPreventivo = Number((await client.query(`SELECT id FROM tipos_intervencion WHERE codigo = 'PREVENTIVO'`)).rows[0].id);
      const planId = Number((await client.query(
        'INSERT INTO planes_mantenimiento (maquina_id, nombre, creado_por_usuario_id) VALUES ($1, $2, $3) RETURNING id',
        [S1.maquina, `Plan CL ${suf}`, A.id]
      )).rows[0].id);
      const planTarea = Number((await client.query(
        `INSERT INTO plan_tareas (plan_id, orden, accion, frecuencia_valor, frecuencia_unidad, primera_fecha)
         VALUES ($1, 1, 'Cambiar correa', 1, 'MESES', hoy_instalacion()) RETURNING id`,
        [planId]
      )).rows[0].id);
      for (const veces of [1, 2]) {
        const rep = await crearRepuesto({ codigo: null });
        const int = Number((await client.query(
          `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado, plan_mantenimiento_id)
           VALUES ($1, $2, $3, 'Preventivo CL', 'PENDIENTE', $4) RETURNING id`,
          [S1.maquina, tipoPreventivo, A.id, planId]
        )).rows[0].id);
        createdIntervencionIds.push(int);
        const ini = await pedir('POST', `/api/intervenciones/${int}/iniciar`, A.token, { estado_esperado: 'PENDIENTE' });
        assert.strictEqual(ini.status, 200, JSON.stringify(ini.cuerpo));
        const tarea = Number((await client.query(
          `INSERT INTO intervencion_tareas (intervencion_id, plan_tarea_id, orden, accion, fecha_programada)
           VALUES ($1, $2, 1, 'Cambiar correa', hoy_instalacion()) RETURNING id`,
          [int, planTarea]
        )).rows[0].id);
        const previsto = Number((await client.query(
          'INSERT INTO intervencion_tarea_repuestos (intervencion_tarea_id, repuesto_id, cantidad_prevista, orden) VALUES ($1, $2, 1, 1) RETURNING id',
          [tarea, rep.id]
        )).rows[0].id);
        let req = 0;
        for (let i = 0; i < veces; i++) {
          const pid = await pedidoOk(int, { repuesto_id: rep.id, cantidad: 1 });
          req = await solicitarOk(int, [pid]);
          await recibirOk(int, pid, {});
        }
        const marca = await pedir('PATCH', `/api/intervenciones/${int}/tareas/${tarea}`, A.token, { hecha: true, repuestos: [{ id: previsto, cantidad: 1 }] });
        assert.strictEqual(marca.status, 200, JSON.stringify(marca.cuerpo));
        assert.strictEqual(await pendientes(int), 1);
        await importar({ numero: numero(), renglones: [{ int, req, descripcion: 'Correa', unitario: 80 }] });
        assert.deepStrictEqual(
          [await pendientes(int), await porRequerimiento(int)],
          veces === 1 ? [0, [{ id: req, estado: 'INCLUIDO' }]] : [1, [null]],
          veces === 1 ? 'Pedido en uno solo' : 'Pedido en dos: no se sabe de cuál'
        );
      }
    });

    await t.test('CL-09: En el requerimiento, lo que fue al stock llegó, y lo que está por revisar se cuenta aparte', async () => {
      const [int, otra] = [await crearIntervencion(), await crearIntervencion()];
      const stock = await crearRepuesto({ stock: 0 });
      const req = await solicitarOk(int, [await pedidoOk(int, { repuesto_id: stock.id, cantidad: 2 })]);
      const costo = async () => (await solicitudesDe(int))[0].costo;
      // No coincide con la intervención: por revisar, y no llegó nada más
      await importar({ numero: numero(), renglones: [{ int: otra, req, descripcion: 'Correa', unitario: 9 }] });
      assert.deepStrictEqual(await costo(), { comprobantes: [], total: 0, por_revisar: 1 });
      const enLista = await pedir('GET', `/api/costos-recibidos/comprobantes?intervencion=${int}&estado=PENDIENTE`, A.token);
      assert.deepStrictEqual([enLista.status, enLista.cuerpo.total], [200, 1], 'El enlace de la tarjeta lo encuentra');
      await importar({ numero: numero(), renglones: [{ int, req, codigo: stock.codigo, cantidad: 2, unitario: 50 }] });
      const c = await costo();
      assert.deepStrictEqual([c.total, c.por_revisar, c.comprobantes.map((x: any) => [x.al_stock, x.importe])], [100, 1, [[true, 100]]]);
      assert.strictEqual(await total(int), 0);
    });
  } finally {
    client = await clienteSano(client);
    try {
      await client.query('UPDATE configuracion_sistema SET compras_email = $1, actualizado_en = $2 WHERE id = 1', [
        inicio.compras_email,
        inicio.actualizado_en,
      ]);
      // Lo recibido primero: sus asignaciones apuntan a las intervenciones, los repuestos y los usuarios
      if (createdUsuarioIds.length > 0) {
        const imps = (await client.query('SELECT id FROM importaciones_costos WHERE creado_por_usuario_id = ANY($1)', [createdUsuarioIds])).rows.map((r) => Number(r.id));
        const renglones = 'SELECT r.id FROM comprobante_renglones r JOIN comprobantes_costo c ON c.id = r.comprobante_id WHERE c.importacion_id = ANY($1::bigint[])';
        await client.query(`DELETE FROM renglon_asignaciones WHERE renglon_id IN (${renglones})`, [imps]);
        await client.query(`DELETE FROM comprobante_renglones WHERE id IN (${renglones})`, [imps]);
        await client.query('DELETE FROM comprobantes_costo WHERE importacion_id = ANY($1::bigint[])', [imps]);
        await client.query('DELETE FROM importaciones_costos WHERE id = ANY($1::bigint[])', [imps]);
      }
      const ints = [createdIntervencionIds];
      if (createdIntervencionIds.length > 0) {
        await client.query('DELETE FROM pedidos_repuesto WHERE intervencion_id = ANY($1)', ints);
        await client.query('DELETE FROM solicitudes_compra WHERE intervencion_id = ANY($1)', ints);
        await client.query(
          'DELETE FROM intervencion_tarea_repuestos WHERE intervencion_tarea_id IN (SELECT id FROM intervencion_tareas WHERE intervencion_id = ANY($1))',
          ints
        );
        await client.query('DELETE FROM intervencion_tareas WHERE intervencion_id = ANY($1)', ints);
        await client.query('DELETE FROM intervencion_repuestos WHERE intervencion_id = ANY($1)', ints);
      }
      if (createdRepuestoIds.length > 0) {
        await client.query('DELETE FROM movimientos_stock WHERE repuesto_id = ANY($1)', [createdRepuestoIds]);
        await client.query('DELETE FROM repuesto_costos WHERE repuesto_id = ANY($1)', [createdRepuestoIds]);
        await client.query('DELETE FROM repuestos WHERE id = ANY($1)', [createdRepuestoIds]);
      }
      if (createdIntervencionIds.length > 0) {
        await client.query('DELETE FROM intervencion_costos WHERE intervencion_id = ANY($1)', ints);
        await client.query('DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE intervencion_id = ANY($1))', ints);
        for (const tabla of [
          'notificaciones', 'intervencion_auditoria', 'movimientos_stock', 'intervencion_periodos_detencion',
          'historial_estados_intervencion', 'historial_estados_maquina',
        ]) {
          await client.query(`DELETE FROM ${tabla} WHERE intervencion_id = ANY($1)`, ints);
        }
        await client.query('DELETE FROM intervenciones WHERE id = ANY($1)', ints);
      }
      if (createdProveedorIds.length > 0) await client.query('DELETE FROM proveedores WHERE id = ANY($1)', [createdProveedorIds]);
      if (createdMaquinaIds.length > 0) {
        const maqs = [createdMaquinaIds];
        await client.query('DELETE FROM plan_tareas WHERE plan_id IN (SELECT id FROM planes_mantenimiento WHERE maquina_id = ANY($1))', maqs);
        await client.query('DELETE FROM planes_mantenimiento WHERE maquina_id = ANY($1)', maqs);
        await client.query('DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE maquina_id = ANY($1))', maqs);
        for (const tabla of ['notificaciones', 'intervencion_periodos_detencion', 'historial_estados_maquina']) {
          await client.query(`DELETE FROM ${tabla} WHERE maquina_id = ANY($1)`, maqs);
        }
        await client.query('DELETE FROM maquinas WHERE id = ANY($1)', maqs);
      }
      if (createdUsuarioIds.length > 0) {
        const us = [createdUsuarioIds];
        await client.query(
          'DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE usuario_id = ANY($1) OR generada_por_usuario_id = ANY($1))',
          us
        );
        await client.query('DELETE FROM notificaciones WHERE usuario_id = ANY($1) OR generada_por_usuario_id = ANY($1)', us);
        await client.query('DELETE FROM usuario_sector WHERE usuario_id = ANY($1)', us);
        await client.query('DELETE FROM auditoria_permisos WHERE sobre_usuario_id = ANY($1) OR realizado_por_usuario_id = ANY($1)', us);
        await client.query('DELETE FROM usuario_permiso WHERE usuario_id = ANY($1)', us);
        await client.query('DELETE FROM usuarios WHERE id = ANY($1)', us);
      }
      if (createdSectorIds.length > 0) await client.query('DELETE FROM sectores WHERE id = ANY($1)', [createdSectorIds]);
      if (createdPlantaIds.length > 0) await client.query('DELETE FROM plantas WHERE id = ANY($1)', [createdPlantaIds]);
    } finally {
      client.release();
    }
  }
});
