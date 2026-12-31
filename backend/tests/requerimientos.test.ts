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
  console.error(' BLOQUEO DE SEGURIDAD (REQUERIMIENTOS TESTS)');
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

test('Etapa CO6 — Los requerimientos y quién hizo el trabajo (RQ-01 a RQ-12)', async (t) => {
  let client = await pool.connect();

  const suf = Date.now();
  const createdPlantaIds: number[] = [];
  const createdSectorIds: number[] = [];
  const createdMaquinaIds: number[] = [];
  const createdUsuarioIds: number[] = [];
  const createdProveedorIds: number[] = [];
  const createdIntervencionIds: number[] = [];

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

    const plId = Number((await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`RQ_PL_${suf}`])).rows[0].id);
    createdPlantaIds.push(plId);
    async function crearSector(nombre: string) {
      const id = Number((await client.query(
        'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`${nombre} ${suf}`, plId]
      )).rows[0].id);
      createdSectorIds.push(id);
      const maquina = Number((await client.query(
        'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
        [`RQ${id}-${suf}`, 'Máquina de prueba', id]
      )).rows[0].id);
      createdMaquinaIds.push(maquina);
      return { id, maquina };
    }
    const S1 = await crearSector('Sector RQ');

    async function crearUsuario(clave: string, perfilNombre: string) {
      const legajo = `RQ_${clave}_${suf}`;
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

    async function crearIntervencion(maquinaId = S1.maquina) {
      const r = await pedir('POST', '/api/intervenciones', A.token, { maquina_id: maquinaId, descripcion: 'Falla prueba RQ', detiene_maquina: false });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      const id = Number(r.cuerpo.id);
      createdIntervencionIds.push(id);
      const ini = await pedir('POST', `/api/intervenciones/${id}/iniciar`, A.token, { estado_esperado: 'PENDIENTE' });
      assert.strictEqual(ini.status, 200, JSON.stringify(ini.cuerpo));
      return id;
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
    const url = (int: number, resto: string) => `/api/intervenciones/${int}/${resto}`;
    const servicio = async (int: number, extra: Record<string, unknown> = {}) =>
      Number((await ok(pedir('POST', url(int, 'pedidos'), A.token, { tipo: 'SERVICIO', descripcion: 'Rebobinado de motor', cantidad: 1, ...extra }), 201)).id);
    const solicitar = (int: number, body: unknown, token = A.token) => pedir('POST', url(int, 'solicitudes'), token, body);
    const pedidoYEnviado = async (int: number, extra: Record<string, unknown> = {}) => {
      const pedido = await servicio(int, extra);
      const req = Number((await ok(solicitar(int, { pedido_ids: [pedido] }), 201)).id);
      return { pedido, req };
    };
    const realizar = (int: number, pedido: number, body: unknown, token = A.token) => pedir('POST', url(int, `pedidos/${pedido}/recibir`), token, body);
    const ponerHoras = (int: number, pedido: number, body: unknown, token = A.token) => pedir('POST', url(int, `pedidos/${pedido}/horas`), token, body);
    const costos = (int: number) => ok(pedir('GET', url(int, 'costos'), A.token));
    const finalizar = (int: number, extra: Record<string, unknown> = {}, token = A.token) =>
      pedir('POST', url(int, 'finalizar'), token, { estado_esperado: 'EN_PROCESO', trabajo_realizado: 'Trabajo de prueba', ejecucion: 'EXTERNA', ...extra });
    /** Lo guardado de cada requerimiento de la intervención. */
    const solicitudes = async (int: number) =>
      (await client.query('SELECT id::int AS id, asunto, texto, html, csv, estado_envio FROM solicitudes_compra WHERE intervencion_id = $1 ORDER BY id', [int])).rows;
    const auditorias = async (int: number) =>
      (await client.query('SELECT valor_nuevo, motivo FROM intervencion_auditoria WHERE intervencion_id = $1 ORDER BY id', [int])).rows;
    /** El reporte de costos de una máquina: [total, horas por persona]. */
    const reporte = async (maquina: number) => {
      const desde = new Date(Date.now() - 20 * 86400000).toISOString();
      const hasta = new Date(Date.now() + 60000).toISOString();
      const r = await ok(pedir('GET', `/api/reportes/costos?desde=${desde}&hasta=${hasta}&maquina_id=${maquina}`, A.token));
      return [r.total, r.horas_por_persona.map((h: any) => [h.persona, h.proveedor, h.horas, h.importe])];
    };
    const enlace = (p: { id: number; nombre: string }) => ({ id: p.id, nombre: p.nombre });
    const ddmmaaaa = (f: string) => f.split('-').reverse().join('/');

    const S2 = await crearSector('Otro sector RQ');
    const codigo = async (maquina: number) => String((await client.query('SELECT codigo FROM maquinas WHERE id = $1', [maquina])).rows[0].codigo);
    const M1 = await codigo(S1.maquina);
    const listar = (params: Record<string, string | number> = {}, token = A.token) =>
      pedir('GET', `/api/requerimientos?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`, token);
    /** Los números que salen, de lo que hay en esta prueba (se busca por la máquina). */
    const numeros = async (filtro: string, q = M1) =>
      (await ok(listar({ filtro, q, limit: 100 }))).requerimientos.map((r: any) => r.numero);
    const uno = (id: number, token = A.token) => pedir('GET', `/api/requerimientos/${id}`, token);
    const material = async (int: number, extra: Record<string, unknown> = {}) =>
      Number((await ok(pedir('POST', url(int, 'pedidos'), A.token, { descripcion: 'Correa de prueba', cantidad: 1, ...extra }), 201)).id);
    const pedirVarios = async (int: number, n: number, extra: Record<string, unknown> = {}) => {
      const pedidos: number[] = [];
      for (let i = 0; i < n; i++) pedidos.push(await material(int, { descripcion: `Correa ${i + 1}`, ...extra }));
      return { pedidos, req: Number((await ok(solicitar(int, { pedido_ids: pedidos }), 201)).id) };
    };
    const cancelar = (int: number, pedido: number, motivo = 'No hace falta') =>
      ok(pedir('POST', url(int, `pedidos/${pedido}/cancelar`), A.token, { motivo }));
    const ejecucionDe = async (int: number) => (await client.query('SELECT ejecucion FROM intervenciones WHERE id = $1', [int])).rows[0].ejecucion;
    const cambiosEjecucion = async (int: number) =>
      (await client.query(
        "SELECT valor_anterior, valor_nuevo, motivo FROM intervencion_auditoria WHERE intervencion_id = $1 AND campo_modificado = 'ejecucion' ORDER BY id", [int]
      )).rows.map((r) => [r.valor_anterior, r.valor_nuevo, r.motivo]);
    const hecho = { descripcion: 'Cambio de contactor', realizado_por_nombre: 'Electricista de prueba' };

    // =========================================================================
    await t.test('RQ-01: Estados: nada, una parte, completo y cancelado', async () => {
      const int = await crearIntervencion();
      const { pedidos, req } = await pedirVarios(int, 5);
      const estado = async () => {
        const r = await ok(uno(req));
        return [r.material.estado, r.material.recibidos, r.material.total];
      };
      assert.deepStrictEqual(await estado(), ['ESPERANDO', 0, 5]);
      await ok(realizar(int, pedidos[0], {}));
      await ok(realizar(int, pedidos[1], {}));
      assert.deepStrictEqual(await estado(), ['PARTE', 2, 5]);
      const fila = (await ok(listar({ q: M1 }))).requerimientos.find((r: any) => r.numero === req);
      assert.deepStrictEqual([fila.renglones, fila.primeros.map((p: any) => p.descripcion)], [5, ['Correa 1', 'Correa 2']]);
      assert.deepStrictEqual([fila.intervencion.id, fila.maquina.codigo, fila.creado_por.id], [int, M1, A.id]);
      // Los cancelados no cuentan
      for (const p of pedidos.slice(2)) await cancelar(int, p);
      assert.deepStrictEqual(await estado(), ['COMPLETO', 2, 2]);
      const otro = await pedirVarios(int, 2);
      for (const p of otro.pedidos) await cancelar(int, p);
      const c = await ok(uno(otro.req));
      assert.deepStrictEqual([c.material, c.pedidos.length], [{ estado: 'CANCELADO', recibidos: 0, total: 0 }, 2]);
      // Con la intervención cancelada, lo abierto ya no se espera
      const int2 = await crearIntervencion();
      const abierto = await pedirVarios(int2, 1);
      await ok(pedir('POST', url(int2, 'cancelar'), A.token, { estado_esperado: 'EN_PROCESO', motivo: 'Prueba cancelada' }));
      assert.strictEqual((await ok(uno(abierto.req))).material.estado, 'CANCELADO');
    });

    // =========================================================================
    await t.test('RQ-02: La factura llega antes: "Esperando" y la factura a la vez', async () => {
      const int = await crearIntervencion();
      const { pedidos, req } = await pedirVarios(int, 1);
      assert.ok((await numeros('FALTA_FACTURA')).includes(req));
      await importar({ numero: numero(), renglones: [{ int, req, descripcion: 'Correa 1', unitario: 1500 }] });
      const r = await ok(uno(req));
      assert.strictEqual(r.material.estado, 'ESPERANDO');
      assert.deepStrictEqual([r.solicitud.costo.comprobantes.length, r.solicitud.costo.total], [1, 1500]);
      // 1.6: y se llega a sus comprobantes
      const suyos = (n: number | string) => pedir('GET', `/api/costos-recibidos/comprobantes?requerimiento=${n}`, A.token);
      assert.deepStrictEqual((await ok(suyos(req))).comprobantes.map((c: any) => c.id), [r.solicitud.costo.comprobantes[0].id]);
      await falla(suyos('abc'), 422, 'DATOS_INVALIDOS');
      assert.ok((await numeros('FALTA_LLEGAR')).includes(req) && !(await numeros('FALTA_FACTURA')).includes(req));
      await ok(realizar(int, pedidos[0], {}));
      assert.ok(!(await numeros('FALTA_LLEGAR')).includes(req));
    });

    // =========================================================================
    await t.test('RQ-03: Cada filtro, los atrasados con la zona de la empresa, y la búsqueda', async () => {
      const int = await crearIntervencion(S2.maquina);
      const M2 = await codigo(S2.maquina);
      const { pedidos, req } = await pedirVarios(int, 1, { descripcion: `Polea única ${suf}` });
      const espera = await pedirVarios(int, 1);
      // Hoy en la isla más atrasada ya es ayer en la más adelantada
      const enZona = async (zona: string) => {
        await client.query('UPDATE configuracion_sistema SET zona_horaria = $1 WHERE id = 1', [zona]);
        return numeros('ATRASADOS', M2);
      };
      try {
        await client.query('UPDATE configuracion_sistema SET zona_horaria = $1 WHERE id = 1', ['Pacific/Pago_Pago']);
        await client.query('UPDATE pedidos_repuesto SET pedido_en = hoy_instalacion() - 1, esperado_para = hoy_instalacion() WHERE id = $1', [pedidos[0]]);
        assert.deepStrictEqual(await enZona('Pacific/Pago_Pago'), [], 'El día previsto todavía no está atrasado');
        assert.deepStrictEqual(await enZona('Pacific/Kiritimati'), [req]);
      } finally {
        await client.query('UPDATE configuracion_sistema SET zona_horaria = $1 WHERE id = 1', [inicio.zona_horaria]);
      }
      await client.query("UPDATE pedidos_repuesto SET pedido_en = hoy_instalacion() - 2, esperado_para = hoy_instalacion() - 1 WHERE id = $1", [pedidos[0]]);
      assert.deepStrictEqual(await numeros('ATRASADOS', M2), [req]);
      assert.strictEqual((await ok(uno(req))).atrasado, true);
      await ok(realizar(int, pedidos[0], {}));
      assert.deepStrictEqual(await numeros('ATRASADOS', M2), [], 'Recibido, ya no');
      assert.deepStrictEqual(await numeros('FALTA_LLEGAR', M2), [espera.req]);
      assert.deepStrictEqual(await numeros('TODOS', M2), [espera.req, req]);
      assert.deepStrictEqual((await ok(listar({ q: M2 }))).requerimientos.map((r: any) => r.numero), [espera.req], 'Sin filtro, lo que falta que llegue');
      // Uno que no salió no espera la factura
      await client.query("UPDATE solicitudes_compra SET estado_envio = 'ERROR', enviado_en = NULL WHERE id = $1", [espera.req]);
      assert.deepStrictEqual(await numeros('FALTA_FACTURA', M2), [req]);

      // La búsqueda: por requerimiento, intervención, máquina y descripción
      assert.ok((await numeros('TODOS', String(req))).includes(req));
      assert.deepStrictEqual((await numeros('TODOS', String(int))).filter((n: number) => [req, espera.req].includes(n)), [espera.req, req]);
      assert.deepStrictEqual(await numeros('TODOS', `POLEA ÚNICA ${suf}`.replace('Ú', 'ú')), [req]);
      assert.deepStrictEqual(await numeros('TODOS', `Polea_única ${suf}`), [], 'Los comodines se buscan como texto');
      await falla(listar({ filtro: 'OTRO' }), 422, 'DATOS_INVALIDOS');
      await falla(listar({ limit: 0 }), 422, 'DATOS_INVALIDOS');
      await falla(listar({ offset: -1 }), 422, 'DATOS_INVALIDOS');
    });

    // =========================================================================
    await t.test('RQ-04: Un servicio "ya vino" nace completo', async () => {
      const int = await crearIntervencion();
      const req = Number((await ok(solicitar(int, { servicios_realizados: [hecho] }), 201)).id);
      const r = await ok(uno(req));
      assert.deepStrictEqual(r.material, { estado: 'COMPLETO', recibidos: 1, total: 1 });
      assert.strictEqual(r.pedidos[0].realizacion.por.nombre, hecho.realizado_por_nombre);
      assert.ok(!(await numeros('FALTA_LLEGAR')).includes(req) && (await numeros('FALTA_FACTURA')).includes(req));
    });

    // =========================================================================
    await t.test('RQ-05: Sin COSTOS_VER, sin importes; y solo lo de sus sectores', async () => {
      const int = await crearIntervencion();
      const { req } = await pedirVarios(int, 1);
      await importar({ numero: numero(), renglones: [{ int, req, descripcion: 'Correa 1', unitario: 98765.43 }] });
      const ajena = await crearIntervencion(S2.maquina);
      const otro = await pedirVarios(ajena, 1);
      for (const u of [O, C]) await falla(listar({}, u.token), 403, 'PERMISO_INSUFICIENTE', u.legajo);

      const permiso = (usuario: number, cod: string, efecto: string, alcance: string) =>
        client.query(
          `INSERT INTO usuario_permiso (usuario_id, permiso_id, efecto, alcance, motivo, otorgado_por_usuario_id)
           VALUES ($1, (SELECT id FROM permisos WHERE codigo = $2), $3, $4, 'Prueba RQ', $5)`,
          [usuario, cod, efecto, alcance, A.id]
        );
      const N = await crearUsuario('SinCostos', 'RESPONSABLE_MANTENIMIENTO');
      await permiso(N.id, 'COSTOS_VER', 'DENEGAR', 'TODAS');
      await permiso(N.id, 'INTERVENCIONES_VER', 'CONCEDER', 'SECTORES');
      const propios = await ok(listar({ filtro: 'TODOS', limit: 100 }, N.token));
      const fila = propios.requerimientos.find((r: any) => r.numero === req);
      assert.deepStrictEqual([fila.solicitud.costo.comprobantes.length, fila.solicitud.costo.total], [1, null], 'Dice que llegó, sin importe');
      assert.ok(!JSON.stringify([propios, await ok(uno(req, N.token))]).includes('98765'));
      assert.ok(!propios.requerimientos.some((r: any) => r.numero === otro.req), 'Lo de otro sector no');
      await falla(uno(otro.req, N.token), 404, 'SOLICITUD_NO_ENCONTRADA');
      assert.ok((await ok(listar({ filtro: 'TODOS', limit: 100 }))).requerimientos.some((r: any) => r.numero === otro.req));
      for (const id of ['0', 'abc', '99999999999']) assert.strictEqual((await pedir('GET', `/api/requerimientos/${id}`, A.token)).status, 404, id);
    });

    // =========================================================================
    await t.test('RQ-06: Pedidos sin enviar, y pedidos viejos sin requerimiento', async () => {
      const int = await crearIntervencion();
      const p1 = await material(int);
      await material(int);
      const sinEnviar = async () => (await ok(listar({ q: M1 }))).sin_enviar.find((x: any) => x.intervencion_id === int);
      assert.deepStrictEqual(await sinEnviar(), { intervencion_id: int, maquina: { codigo: M1, nombre: 'Máquina de prueba' }, pedidos: 2 });
      const suelto = async (filtro: string) =>
        (await ok(listar({ filtro, q: M1, limit: 100 }))).requerimientos.find((r: any) => r.pedido_id === p1);
      assert.strictEqual(await suelto('TODOS'), undefined, 'Sin enviar no es un requerimiento');
      // Uno pedido antes de activar el circuito
      await client.query("UPDATE pedidos_repuesto SET estado = 'PEDIDO', pedido_en = hoy_instalacion() - 9, esperado_para = hoy_instalacion() - 1 WHERE id = $1", [p1]);
      for (const f of ['TODOS', 'FALTA_LLEGAR', 'ATRASADOS']) {
        const r = await suelto(f);
        assert.deepStrictEqual([r.numero, r.solicitud, r.material.estado, r.renglones], [null, null, 'ESPERANDO', 1], f);
      }
      assert.strictEqual(await suelto('FALTA_FACTURA'), undefined);
      assert.strictEqual((await sinEnviar()).pedidos, 1);
      await ok(realizar(int, p1, {}));
      assert.strictEqual(await suelto('FALTA_LLEGAR'), undefined);
      assert.strictEqual((await suelto('TODOS')).material.estado, 'COMPLETO');
    });

    // =========================================================================
    await t.test('RQ-07: Con el circuito apagado, todo como hoy', async () => {
      const int = await crearIntervencion();
      const { pedidos, req } = await pedirVarios(int, 1);
      await apagado(async () => {
        await falla(listar(), 409, 'COMPRAS_NO_CONFIGURADO');
        await falla(uno(req), 409, 'COMPRAS_NO_CONFIGURADO');
        const lista = await ok(pedir('GET', '/api/pedidos-repuesto', A.token));
        assert.ok(lista.some((p: any) => p.id === pedidos[0]));
        await ok(realizar(int, pedidos[0], {}));
      });
    });

    // =========================================================================
    await t.test('RQ-08: Corregir quién vino y la fecha, con las horas una sola vez en el reporte', async () => {
      const maquina = (await crearSector('Sector del reporte RQ')).maquina;
      const int = await crearIntervencion(maquina);
      const { pedido } = await pedidoYEnviado(int, { proveedor_id: provA.id });
      const dia = async () =>
        (await client.query(`SELECT to_char(recibido_en AT TIME ZONE (SELECT zona_horaria FROM configuracion_sistema WHERE id = 1), 'YYYY-MM-DD') AS d
                             FROM pedidos_repuesto WHERE id = $1`, [pedido])).rows[0].d;
      const vigentes = async () => (await costos(int)).renglones.filter((r: any) => !r.anulado).length;
      await falla(ponerHoras(int, pedido, { fecha: haceDias(1) }), 409, 'SERVICIO_SIN_REALIZAR');
      await ok(realizar(int, pedido, { horas: 5 }));
      // Quién, con sus horas; después la fecha sola, y todo junto
      let p = await ok(ponerHoras(int, pedido, { realizado_por_id: provB.id }));
      assert.deepStrictEqual(p.realizacion, { por: enlace(provB), horas: 5 });
      assert.deepStrictEqual(await reporte(maquina), [0, [[null, enlace(provB), 5, 0]]]);
      p = await ok(ponerHoras(int, pedido, { fecha: haceDias(2) }));
      assert.deepStrictEqual([p.realizacion, await dia()], [{ por: enlace(provB), horas: 5 }, haceDias(2)]);
      assert.strictEqual((await costos(int)).renglones.length, 2, 'La fecha sola no toca las horas');
      p = await ok(ponerHoras(int, pedido, { realizado_por_nombre: 'Taller de prueba', fecha: haceDias(3), horas: 4 }));
      assert.deepStrictEqual([p.realizacion, await dia()], [{ por: { id: null, nombre: 'Taller de prueba' }, horas: 4 }, haceDias(3)]);
      assert.strictEqual(await vigentes(), 1);
      assert.deepStrictEqual((await reporte(maquina))[1].map((h: any[]) => h[2]), [4]);

      // Si algo no va, no cambia nada
      await falla(ponerHoras(int, pedido, { realizado_por_id: provA.id, fecha: haceDias(-1) }), 422, 'FECHA_INCOHERENTE');
      await falla(ponerHoras(int, pedido, { realizado_por_id: provA.id, realizado_por_nombre: 'Otro' }), 422, 'DATOS_INVALIDOS');
      await falla(ponerHoras(int, pedido, { fecha: '2026-02-30' }), 422, 'DATOS_INVALIDOS');
      assert.deepStrictEqual([await dia(), await vigentes()], [haceDias(3), 1]);

      // Finalizada: con motivo y el permiso de corregir, y queda en el historial
      await ok(finalizar(int));
      await falla(ponerHoras(int, pedido, { fecha: haceDias(1) }), 422, 'MOTIVO_REQUERIDO');
      await falla(ponerHoras(int, pedido, { fecha: haceDias(1), motivo: 'Era ayer' }, R.token), 403, 'PERMISO_INSUFICIENTE');
      await ok(ponerHoras(int, pedido, { realizado_por_id: provA.id, fecha: haceDias(1), motivo: 'Vino otro' }));
      assert.deepStrictEqual(
        (await auditorias(int)).filter((a) => a.motivo === 'Vino otro').map((a) => a.valor_nuevo),
        [
          `Se corrigió "Rebobinado de motor". Antes: Taller de prueba, ${ddmmaaaa(haceDias(3))}. Ahora: ${provA.nombre}, ${ddmmaaaa(haceDias(1))}.`,
          'Se anuló: Mano de obra — Taller de prueba, 4 h: Rebobinado de motor',
          `Se agregó: Mano de obra — ${provA.nombre}, 4 h: Rebobinado de motor`,
        ]
      );
      assert.deepStrictEqual(await reporte(maquina), [0, [[null, enlace(provA), 4, 0]]]);
      assert.strictEqual((await solicitudes(int)).length, 1, 'Corregir no manda otro mail');
    });

    // =========================================================================
    await t.test('RQ-09: Paginado estable y sin una consulta por fila', async () => {
      const int = await crearIntervencion((await crearSector('Sector paginado RQ')).maquina);
      const reqs: number[] = [];
      for (let i = 0; i < 7; i++) reqs.push((await pedirVarios(int, 1)).req);
      // Con la misma hora, el orden lo da el número
      await client.query('UPDATE solicitudes_compra SET creado_en = NOW() WHERE intervencion_id = $1', [int]);
      const paginas: number[] = [];
      for (let offset = 0; offset < 9; offset += 3) {
        const r = await ok(listar({ q: int, filtro: 'TODOS', limit: 3, offset }));
        paginas.push(...r.requerimientos.filter((x: any) => x.intervencion.id === int).map((x: any) => x.numero));
      }
      assert.deepStrictEqual(paginas, [...reqs].reverse());

      const original = pool.query;
      const consultas = async (limit: number) => {
        let n = 0;
        (pool as any).query = function (this: unknown, ...a: unknown[]) {
          n++;
          return (original as any).apply(pool, a);
        };
        try {
          await ok(listar({ q: int, filtro: 'TODOS', limit }));
        } finally {
          (pool as any).query = original;
        }
        return n;
      };
      assert.strictEqual(await consultas(7), await consultas(1));
    });

    // =========================================================================
    await t.test('RQ-10: Quién lo hizo sale de lo cargado, al finalizar y al resolver ahora', async () => {
      const resolver = async (extra: Record<string, unknown>) => {
        const alta = await ok(pedir('POST', '/api/intervenciones', A.token, { maquina_id: S1.maquina, descripcion: 'Falla prueba RQ', detiene_maquina: false }), 201);
        createdIntervencionIds.push(Number(alta.id));
        await ok(pedir('POST', url(alta.id, 'resolver-ahora'), A.token, {
          estado_esperado: 'PENDIENTE', fecha_inicio: new Date().toISOString(), trabajo_realizado: 'Trabajo de prueba', ...extra,
        }));
        return ejecucionDe(Number(alta.id));
      };
      const cerrar = async (int: number, extra: Record<string, unknown>) => {
        const r = await ok(finalizar(int, extra));
        assert.strictEqual(r.intervencion.ejecucion, await ejecucionDe(int));
        return r.intervencion.ejecucion;
      };
      const horasPropias = (int: number, extra: Record<string, unknown> = {}) =>
        ok(pedir('POST', url(int, 'costos'), A.token, { tipo: 'MANO_OBRA', usuario_id: R.id, horas: 2, ...extra }), 201);
      const realizado = async () => {
        const int = await crearIntervencion();
        await ok(solicitar(int, { servicios_realizados: [hecho] }), 201);
        return int;
      };

      // Sin servicios: INTERNA, conteste lo que conteste
      await Promise.all([undefined, 'INTERNA', 'EXTERNA', 'MIXTA'].map(async (ejecucion) =>
        assert.strictEqual(await cerrar(await crearIntervencion(), { ejecucion }), 'INTERNA', String(ejecucion))
      ));
      // Con uno realizado, o cargado al cerrar: lo que se contesta. INTERNA lo contradice
      await Promise.all([['EXTERNA', 'EXTERNA'], ['MIXTA', 'MIXTA'], ['INTERNA', 'MIXTA']].map(async ([ejecucion, queda]) => {
        assert.strictEqual(await cerrar(await realizado(), { ejecucion }), queda, ejecucion);
        assert.strictEqual(await cerrar(await crearIntervencion(), { ejecucion, servicios_realizados: [hecho] }), queda, `al cerrar, ${ejecucion}`);
        assert.strictEqual(await resolver({ ejecucion, servicios_realizados: [hecho] }), queda, `resolver ahora, ${ejecucion}`);
      }));
      assert.strictEqual(await resolver({}), 'INTERNA');
      const sinDecir = await realizado();
      await falla(finalizar(sinDecir, { ejecucion: undefined }), 422, 'EJECUCION_REQUERIDA', 'No se supone nada');
      await falla(finalizar(sinDecir, { ejecucion: 'OTRA' }), 422, 'EJECUCION_REQUERIDA');
      // Con horas de la empresa ya no se pregunta
      await horasPropias(sinDecir);
      assert.strictEqual(await cerrar(sinDecir, { ejecucion: undefined }), 'MIXTA');

      // Un servicio cancelado no cuenta
      const cancelado = await crearIntervencion();
      const c = await pedidoYEnviado(cancelado);
      await cancelar(cancelado, c.pedido);
      assert.strictEqual(await cerrar(cancelado, { ejecucion: 'EXTERNA' }), 'INTERNA');

      // Uno enviado y sin marcar cuenta; marcarlo después no cambia nada
      const enviado = await crearIntervencion();
      const e = await pedidoYEnviado(enviado, { proveedor_id: provA.id });
      await falla(finalizar(enviado, { ejecucion: undefined }), 422, 'EJECUCION_REQUERIDA');
      assert.strictEqual(await cerrar(enviado, { ejecucion: 'EXTERNA' }), 'EXTERNA');
      await ok(realizar(enviado, e.pedido, {}));
      assert.deepStrictEqual([await ejecucionDe(enviado), await cambiosEjecucion(enviado)], ['EXTERNA', []]);
      // Y si después se cancela, pasa a INTERNA solo cuando no queda otro
      await Promise.all(['EXTERNA', 'MIXTA'].map(async (ejecucion) => {
        const int = await crearIntervencion();
        const a = await pedidoYEnviado(int);
        const b = await pedidoYEnviado(int);
        await cerrar(int, { ejecucion });
        await cancelar(int, a.pedido, 'No vino nadie');
        assert.strictEqual(await ejecucionDe(int), ejecucion, 'Queda el otro');
        await cancelar(int, b.pedido, 'Tampoco vino');
        assert.deepStrictEqual([await ejecucionDe(int), await cambiosEjecucion(int)], ['INTERNA', [[ejecucion, 'INTERNA', 'Tampoco vino']]]);
      }));

      // Lo olvidado, después de finalizar
      const olvidado = await crearIntervencion();
      await cerrar(olvidado, {});
      await ok(solicitar(olvidado, { servicios_realizados: [hecho], motivo: 'Faltaba el electricista' }), 201);
      assert.deepStrictEqual([await ejecucionDe(olvidado), await cambiosEjecucion(olvidado)], ['MIXTA', [['INTERNA', 'MIXTA', 'Faltaba el electricista']]]);
      const horasDespues = await realizado();
      await cerrar(horasDespues, { ejecucion: 'EXTERNA' });
      await horasPropias(horasDespues, { motivo: 'También trabajamos' });
      assert.deepStrictEqual(await cambiosEjecucion(horasDespues), [['EXTERNA', 'MIXTA', 'También trabajamos']]);
      const enLote = await realizado();
      await cerrar(enLote, { ejecucion: 'EXTERNA' });
      await ok(pedir('POST', url(enLote, 'costos/lote'), A.token, {
        renglones: [1, 2].map((horas) => ({ tipo: 'MANO_OBRA', usuario_id: R.id, horas, motivo: 'También en lote' })),
      }), 201);
      assert.deepStrictEqual(await cambiosEjecucion(enLote), [['EXTERNA', 'MIXTA', 'También en lote']]);
    });

    // =========================================================================
    await t.test('RQ-11: Las mixtas, en los dos filtros y una sola vez en los totales', async () => {
      const maquina = (await crearSector('Sector mixtas RQ')).maquina;
      const ids: Record<string, number> = {};
      for (const [clave, extra] of Object.entries({
        INTERNA: {}, EXTERNA: { servicios_realizados: [hecho], ejecucion: 'EXTERNA' }, MIXTA: { servicios_realizados: [hecho], ejecucion: 'MIXTA' },
      })) {
        ids[clave] = await crearIntervencion(maquina);
        await ok(finalizar(ids[clave], extra));
      }
      const filtrar = async (extra: string) => (await ok(pedir('GET', `/api/intervenciones?maquina_id=${maquina}${extra}`, A.token))).map((i: any) => i.id).sort((a: number, b: number) => a - b);
      assert.deepStrictEqual(await filtrar(''), [ids.INTERNA, ids.EXTERNA, ids.MIXTA]);
      assert.deepStrictEqual(await filtrar('&ejecucion=INTERNA'), [ids.INTERNA, ids.MIXTA]);
      assert.deepStrictEqual(await filtrar('&ejecucion=EXTERNA'), [ids.EXTERNA, ids.MIXTA]);
      await falla(pedir('GET', '/api/intervenciones?ejecucion=OTRA', A.token), 422, 'DATOS_INVALIDOS');
      const csv = (await pedir('GET', `/api/intervenciones/exportar?maquina_id=${maquina}&ejecucion=EXTERNA`, A.token)).cuerpo as string;
      assert.deepStrictEqual(csv.trim().split('\r\n').slice(1).map((l) => Number(l.split(';')[0])).sort((a, b) => a - b), [ids.EXTERNA, ids.MIXTA]);

      const desde = new Date(Date.now() - 86400000).toISOString();
      const hasta = new Date(Date.now() + 60000).toISOString();
      const grupos = await ok(pedir('GET', `/api/reportes/tiempos?agrupar=ejecucion&desde=${desde}&hasta=${hasta}&maquina_id=${maquina}`, A.token));
      assert.deepStrictEqual(grupos.map((g: any) => [g.ejecucion, g.cantidad]), [['EXTERNA', 1], ['INTERNA', 1], ['MIXTA', 1]]);
    });

    // =========================================================================
    await t.test('RQ-12: Con el circuito apagado se contesta, con las tres opciones', async () => {
      for (const ejecucion of ['INTERNA', 'EXTERNA', 'MIXTA']) {
        const int = await crearIntervencion();
        await apagado(() => ok(finalizar(int, { ejecucion })));
        assert.strictEqual(await ejecucionDe(int), ejecucion);
      }
      const int = await crearIntervencion();
      await apagado(() => falla(finalizar(int, { ejecucion: undefined }), 422, 'EJECUCION_REQUERIDA'));
    });

    // =========================================================================
    await t.test('RQ-13: Los textos del mail y la espera de un servicio en el historial', async () => {
      const int = await crearIntervencion();
      const s = await pedidoYEnviado(int, { proveedor_id: provA.id });
      const esperar = () => ok(pedir('POST', url(int, 'espera-repuestos'), A.token, { estado_esperado: 'EN_PROCESO', observacion: 'Esperando el servicio' }));
      const esperas = async () =>
        (await ok(pedir('GET', `/api/intervenciones/${int}`, A.token))).historial_estados
          .filter((h: any) => h.estado_nuevo === 'EN_ESPERA_REPUESTOS').map((h: any) => h.espera ?? null);
      await esperar();
      assert.deepStrictEqual(await esperas(), ['SERVICIO']);
      await ok(realizar(int, s.pedido, {}));
      await ok(pedir('POST', url(int, 'reanudar'), A.token, { estado_esperado: 'EN_ESPERA_REPUESTOS' }));
      const m = await pedirVarios(int, 1);
      await esperar();
      assert.deepStrictEqual(await esperas(), ['SERVICIO', null], 'Lo de antes sigue igual');
      assert.deepStrictEqual(await apagado(esperas), [null, null]);

      const mezclado = await material(int);
      const otro = await servicio(int);
      const x = Number((await ok(solicitar(int, { pedido_ids: [mezclado, otro] }), 201)).id);
      const de = new Map((await solicitudes(int)).map((q) => [q.id, q]));
      assert.ok(de.get(s.req).asunto.startsWith(`Requerimiento de servicio N.º ${s.req} — `));
      assert.ok(de.get(m.req).asunto.startsWith(`Requerimiento de materiales N.º ${m.req} — `));
      assert.ok(de.get(x).asunto.startsWith(`Requerimiento de materiales y servicios N.º ${x} — `));
      assert.ok(/Máquina: .+\nFalla: Falla prueba RQ\nSector: /.test(de.get(x).texto), de.get(x).texto);
      assert.ok(de.get(x).html.includes('<br />Falla: Falla prueba RQ<br />'), de.get(x).html);
      assert.ok(!de.get(x).csv.includes('Falla prueba RQ'), 'El CSV no cambia');
    });
  } finally {
    client = await clienteSano(client);
    try {
      await client.query('UPDATE configuracion_sistema SET compras_email = $1, zona_horaria = $3, actualizado_en = $2 WHERE id = 1', [
        inicio.compras_email,
        inicio.actualizado_en,
        inicio.zona_horaria,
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
        // Las horas apuntan a su pedido: van antes
        await client.query('DELETE FROM intervencion_costos WHERE intervencion_id = ANY($1)', ints);
        await client.query('DELETE FROM pedidos_repuesto WHERE intervencion_id = ANY($1)', ints);
        await client.query('DELETE FROM solicitudes_compra WHERE intervencion_id = ANY($1)', ints);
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
