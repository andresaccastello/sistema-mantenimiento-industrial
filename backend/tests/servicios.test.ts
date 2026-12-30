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
import { COLUMNAS_CSV, aWindows1252 } from '../functions/compras/csvSolicitud.ts';
import { COLUMNAS_COSTOS, type ColumnaCostos } from '../functions/compras/leerCostos.ts';

// Identificación estricta de la rama de Neon
const dbUrl = process.env.DATABASE_URL || '';
const testBranchId = process.env.NEON_TEST_BRANCH_ID;

if (!testBranchId || !dbUrl.includes(testBranchId) || dbUrl.includes('ep-broad-fog-b5p3znyl')) {
  console.error('===============================================================');
  console.error(' BLOQUEO DE SEGURIDAD (SERVICIOS TESTS)');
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

test('Etapa CO5 — Los servicios de terceros (SV-01 a SV-10)', async (t) => {
  let client = await pool.connect();

  const suf = Date.now();
  const createdPlantaIds: number[] = [];
  const createdSectorIds: number[] = [];
  const createdMaquinaIds: number[] = [];
  const createdUsuarioIds: number[] = [];
  const createdProveedorIds: number[] = [];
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

    const plId = Number((await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`SV_PL_${suf}`])).rows[0].id);
    createdPlantaIds.push(plId);
    async function crearSector(nombre: string) {
      const id = Number((await client.query(
        'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`${nombre} ${suf}`, plId]
      )).rows[0].id);
      createdSectorIds.push(id);
      const maquina = Number((await client.query(
        'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
        [`SV${id}-${suf}`, 'Máquina de prueba', id]
      )).rows[0].id);
      createdMaquinaIds.push(maquina);
      return { id, maquina };
    }
    const S1 = await crearSector('Sector SV');

    async function crearUsuario(clave: string, perfilNombre: string) {
      const legajo = `SV_${clave}_${suf}`;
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
      const r = await pedir('POST', '/api/intervenciones', A.token, { maquina_id: maquinaId, descripcion: 'Falla prueba SV', detiene_maquina: false });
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

    // =========================================================================
    await t.test('SV-01: Pedir, llega la factura, y marcar realizado con horas: un solo costo, y las horas en el reporte', async () => {
      const { maquina } = await crearSector('Sector SV1');
      const int = await crearIntervencion(maquina);
      const { pedido, req } = await pedidoYEnviado(int, { proveedor_id: provB.id });
      await importar({ numero: numero(), proveedor: provB, renglones: [{ int, req, descripcion: 'Rebobinado de motor', unitario: 185000 }] });
      assert.deepStrictEqual(await reporte(maquina), [185000, []]);

      // Sin decir quién, vale el sugerido
      const p = await ok(realizar(int, pedido, { horas: 5 }));
      assert.deepStrictEqual([p.estado, p.realizacion], ['RECIBIDO', { por: enlace(provB), horas: 5 }]);

      const d = await costos(int);
      assert.deepStrictEqual([d.resumen.servicio_externo, d.resumen.mano_obra, d.resumen.total, d.horas_mano_obra], [185000, 0, 185000, 5]);
      assert.strictEqual(d.recibidos.length, 1);
      assert.deepStrictEqual(d.renglones.map((r: any) => [r.tipo, r.horas, r.importe, r.persona, r.proveedor, r.descripcion]), [
        ['MANO_OBRA', 5, 0, null, enlace(provB), 'Rebobinado de motor'],
      ]);
      assert.deepStrictEqual(await reporte(maquina), [185000, [[null, enlace(provB), 5, 0]]]);
      assert.strictEqual((await solicitudes(int)).length, 1, 'Las horas no mandan otro mail');
    });

    // =========================================================================
    await t.test('SV-02: Lo mismo, con la factura después, y con alguien que no está en el catálogo', async () => {
      const { maquina } = await crearSector('Sector SV2');
      const int = await crearIntervencion(maquina);
      const { pedido, req } = await pedidoYEnviado(int, { proveedor_id: provB.id });
      const taller = `Taller de la Esquina ${suf}`;
      const p = await ok(realizar(int, pedido, { realizado_por_nombre: `  ${taller} `, horas: 2.5, recibido_en: `${haceDias(3)}T15:00:00.000Z` }));
      assert.deepStrictEqual(p.realizacion, { por: { id: null, nombre: taller }, horas: 2.5 });
      assert.strictEqual(p.proveedor.id, provB.id, 'El sugerido no se pisa');
      assert.strictEqual(String(p.recibido_en).slice(0, 10), haceDias(3));
      assert.deepStrictEqual(await reporte(maquina), [0, [[null, { id: null, nombre: taller }, 2.5, 0]]]);

      const r = await importar({ numero: numero(), proveedor: provB, renglones: [{ int, req, descripcion: 'Rebobinado de motor', unitario: 185000 }] });
      assert.deepStrictEqual([r.asignados, r.por_revisar], [1, 0], 'Las horas sin importe no lo hacen dudar');
      assert.deepStrictEqual(await reporte(maquina), [185000, [[null, { id: null, nombre: taller }, 2.5, 0]]]);
      assert.strictEqual(
        Number((await client.query('SELECT count(*)::int AS n FROM proveedores WHERE nombre = $1', [taller])).rows[0].n), 0, 'No se crea en el catálogo'
      );
    });

    // =========================================================================
    await t.test('SV-03: Ya hecho: nace realizado, sale el mail, y no espera ni frena', async () => {
      const int = await crearIntervencion();
      const r = await ok(solicitar(int, {
        servicios_realizados: [{ descripcion: 'Cambio de contactor', realizado_por_id: provA.id, fecha: haceDias(2), horas: 5 }],
      }), 201);
      assert.deepStrictEqual([r.renglones, r.enviado_ahora, r.estado_envio], [1, true, 'ENVIADO']);
      const g = await ok(pedir('GET', url(int, 'pedidos'), A.token));
      assert.deepStrictEqual(
        g.pedidos.map((p: any) => [p.tipo, p.estado, p.descripcion, p.solicitud.id, p.realizacion]),
        [['SERVICIO', 'RECIBIDO', 'Cambio de contactor', r.id, { por: enlace(provA), horas: 5 }]]
      );
      assert.strictEqual(String(g.pedidos[0].recibido_en).slice(0, 10), haceDias(2));
      assert.strictEqual(
        (await client.query('SELECT estado FROM intervenciones WHERE id = $1', [int])).rows[0].estado, 'EN_PROCESO'
      );
      const [s] = await solicitudes(int);
      assert.ok(s.asunto.startsWith(`Trabajo ya realizado N.º ${r.id} — Intervención N.º ${int}`), s.asunto);
      assert.ok(
        s.texto.includes(
          `Trabajos ya realizados: no hay que contratarlos\n${provA.nombre}, ${ddmmaaaa(haceDias(2))}, 5 horas: Cambio de contactor.\n` +
            `Cuando llegue la factura, cargala con la intervención N.º ${int}.`
        ),
        s.texto
      );
      assert.ok(!s.texto.includes('Qué se necesita') && !s.html.includes('<table'), 'No pide nada');
      assert.ok(s.html.includes(`<strong>intervención N.º ${int}</strong>`));
      await ok(finalizar(int));
    });

    // =========================================================================
    await t.test('SV-04: Ya hecho sin decir quién, 422; sin horas, pasa. Las mismas reglas al marcarlo', async () => {
      const int = await crearIntervencion();
      const base = { descripcion: 'Cambio de contactor', realizado_por_nombre: 'Electricista de prueba' };
      for (const [caso, s, codigo] of [
        ['sin quién', { descripcion: 'Cambio de contactor' }, 'DATOS_INVALIDOS'],
        ['quién en blanco', { ...base, realizado_por_nombre: '   ' }, 'DATOS_INVALIDOS'],
        ['los dos', { ...base, realizado_por_id: provA.id }, 'DATOS_INVALIDOS'],
        ['proveedor que no existe', { descripcion: 'Cambio de contactor', realizado_por_id: 999999999 }, 'PROVEEDOR_INVALIDO'],
        ['id que no es un número', { descripcion: 'Cambio de contactor', realizado_por_id: true }, 'DATOS_INVALIDOS'],
        ['sin descripción', { realizado_por_nombre: 'Electricista de prueba' }, 'DATOS_INVALIDOS'],
        ['fecha futura', { ...base, fecha: haceDias(-2) }, 'FECHA_INCOHERENTE'],
        ['fecha que no existe', { ...base, fecha: '2026-02-30' }, 'DATOS_INVALIDOS'],
        ['horas en 0', { ...base, horas: 0 }, 'DATOS_INVALIDOS'],
        ['horas como texto', { ...base, horas: '5' }, 'DATOS_INVALIDOS'],
      ] as const) {
        await falla(solicitar(int, { servicios_realizados: [s] }), 422, codigo, caso);
      }
      assert.strictEqual((await solicitudes(int)).length, 0, 'Nada quedó a medias');
      await ok(solicitar(int, { servicios_realizados: [base] }), 201);
      const [s] = await solicitudes(int);
      assert.ok(s.texto.includes(`Electricista de prueba, ${ddmmaaaa(hoy)}: Cambio de contactor.`), s.texto);
      assert.deepStrictEqual((await costos(int)).renglones, []);

      const sinEnviar = await servicio(int);
      await falla(realizar(int, sinEnviar, { realizado_por_id: provA.id }), 409, 'SERVICIO_SIN_ENVIAR');
      const { pedido } = await pedidoYEnviado(int);
      await falla(realizar(int, pedido, {}), 422, 'DATOS_INVALIDOS', 'Sin sugerido hay que decir quién');
      const p = await ok(realizar(int, pedido, { realizado_por_id: provA.id }));
      assert.deepStrictEqual(p.realizacion, { por: enlace(provA), horas: null });
    });

    // =========================================================================
    await t.test('SV-05: Horas externas sueltas: 422 con el circuito, como siempre sin él', async () => {
      const int = await crearIntervencion();
      const horas = { tipo: 'MANO_OBRA', proveedor_id: provA.id, horas: 3 };
      await falla(pedir('POST', url(int, 'costos'), A.token, horas), 422, 'USAR_REQUERIMIENTO');
      const lote = await falla(
        pedir('POST', url(int, 'costos/lote'), A.token, { renglones: [{ tipo: 'MANO_OBRA', usuario_id: O.id, horas: 1 }, horas] }), 422, 'USAR_REQUERIMIENTO'
      );
      assert.strictEqual(lote.indice, 1);
      assert.deepStrictEqual((await costos(int)).renglones, []);
      await ok(pedir('POST', url(int, 'costos'), A.token, { tipo: 'MANO_OBRA', usuario_id: O.id, horas: 1 }), 201);

      const suelta = await apagado(async () => {
        const r = await ok(pedir('POST', url(int, 'costos'), A.token, { ...horas, importe: 900 }), 201);
        const pedido = await servicio(int);
        await falla(realizar(int, pedido, { horas: 3 }), 422, 'DATOS_INVALIDOS', 'Apagado, sin horas');
        assert.deepStrictEqual((await ok(realizar(int, pedido, { costo_unitario: 100 }))).realizacion, { por: null, horas: null });
        await falla(ponerHoras(int, pedido, { horas: 3 }), 409, 'COMPRAS_NO_CONFIGURADO');
        await falla(solicitar(int, { servicios_realizados: [{ descripcion: 'Cambio', realizado_por_id: provA.id }] }), 409, 'COMPRAS_NO_CONFIGURADO');
        await falla(finalizar(int, { servicios_realizados: [{ descripcion: 'Cambio', realizado_por_id: provA.id }] }), 409, 'COMPRAS_NO_CONFIGURADO');
        return r;
      });
      // Las que ya existen se ven y se anulan
      assert.ok((await costos(int)).renglones.some((r: any) => r.id === suelta.id && !r.anulado));
      const anulada = await ok(pedir('POST', url(int, `costos/${suelta.id}/anular`), A.token, { motivo: 'Va por requerimiento' }));
      assert.strictEqual(anulada.anulado, true);
    });

    // =========================================================================
    await t.test('SV-06: Corregir y anular las horas de un servicio, con motivo si está finalizada', async () => {
      const int = await crearIntervencion();
      const { pedido } = await pedidoYEnviado(int, { proveedor_id: provB.id });
      await falla(ponerHoras(int, pedido, { horas: 2 }), 409, 'SERVICIO_SIN_REALIZAR');
      await ok(realizar(int, pedido, {}));
      await falla(ponerHoras(int, pedido, { horas: null }), 409, 'SERVICIO_SIN_HORAS');
      await falla(ponerHoras(int, pedido, {}), 422, 'DATOS_INVALIDOS');
      assert.deepStrictEqual((await ok(ponerHoras(int, pedido, { horas: 2 }))).realizacion, { por: enlace(provB), horas: 2 });
      assert.deepStrictEqual((await ok(ponerHoras(int, pedido, { horas: 5 }))).realizacion, { por: enlace(provB), horas: 5 });
      const filas = async () =>
        (await costos(int)).renglones.map((r: any) => [r.horas, r.anulado, r.motivo_anulacion]);
      assert.deepStrictEqual(await filas(), [[2, true, 'Corrección de las horas del servicio'], [5, false, null]]);
      assert.strictEqual((await costos(int)).horas_mano_obra, 5);

      await ok(finalizar(int));
      await falla(ponerHoras(int, pedido, { horas: 4 }), 422, 'MOTIVO_REQUERIDO');
      await falla(ponerHoras(int, pedido, { horas: 4, motivo: 'Eran cuatro' }, R.token), 403, 'PERMISO_INSUFICIENTE', 'Sin permiso de corregir');
      await ok(ponerHoras(int, pedido, { horas: 4, motivo: 'Eran cuatro' }));
      assert.deepStrictEqual(
        (await auditorias(int)).filter((a) => a.motivo === 'Eran cuatro').map((a) => a.valor_nuevo),
        [
          `Se anuló: Mano de obra — ${provB.nombre}, 5 h: Rebobinado de motor`,
          `Se agregó: Mano de obra — ${provB.nombre}, 4 h: Rebobinado de motor`,
        ]
      );
      const p = await ok(ponerHoras(int, pedido, { horas: null, motivo: 'No se anotaron' }));
      assert.deepStrictEqual([p.estado, p.realizacion], ['RECIBIDO', { por: enlace(provB), horas: null }]);
      assert.strictEqual((await costos(int)).horas_mano_obra, 0);

      // Dos a la vez: una sola queda vigente
      const dos = await Promise.all([6, 7].map((h) => ponerHoras(int, pedido, { horas: h, motivo: 'A la vez' })));
      assert.deepStrictEqual(dos.map((x) => x.status), [200, 200]);
      assert.strictEqual((await costos(int)).renglones.filter((r: any) => !r.anulado).length, 1);
    });

    // =========================================================================
    await t.test('SV-07: Finalizar con "Sí": un requerimiento y un mail. Con "No": nada. También al resolver ahora', async () => {
      const hecho = { descripcion: 'Cambio de contactor', realizado_por_nombre: 'Electricista de prueba', horas: 1 };
      const con = await crearIntervencion();
      const r = await ok(finalizar(con, { servicios_realizados: [hecho] }));
      assert.strictEqual(r.intervencion.estado, 'FINALIZADA');
      const s = await solicitudes(con);
      assert.deepStrictEqual(s.map((x) => [x.id, x.estado_envio]), [[r.requerimiento.id, 'ENVIADO']]);
      assert.strictEqual(r.requerimiento.enviado_ahora, true);
      assert.ok(s[0].texto.includes(', 1 hora: Cambio de contactor.'), s[0].texto);
      assert.strictEqual((await costos(con)).horas_mano_obra, 1);

      for (const nada of [undefined, []]) {
        const sin = await crearIntervencion();
        const x = await ok(finalizar(sin, { servicios_realizados: nada }));
        assert.ok(!('requerimiento' in x));
        assert.deepStrictEqual(await solicitudes(sin), []);
      }

      // Si el trabajo no se puede cargar, tampoco se finaliza
      const mal = await crearIntervencion();
      await falla(finalizar(mal, { servicios_realizados: [{ descripcion: 'Cambio de contactor' }] }), 422, 'DATOS_INVALIDOS');
      assert.strictEqual((await client.query('SELECT estado FROM intervenciones WHERE id = $1', [mal])).rows[0].estado, 'EN_PROCESO');

      // Un servicio ya mandado no frena; uno sin enviar o un material, sí
      const { pedido } = await pedidoYEnviado(mal, { proveedor_id: provA.id });
      const otro = await servicio(mal);
      await falla(finalizar(mal), 409, 'PEDIDOS_ABIERTOS', 'sin enviar');
      await ok(pedir('POST', url(mal, `pedidos/${otro}/cancelar`), A.token, { motivo: 'No hace falta' }));
      const material = Number((await ok(pedir('POST', url(mal, 'pedidos'), A.token, { descripcion: 'Correa de prueba', cantidad: 1 }), 201)).id);
      await ok(solicitar(mal, { pedido_ids: [material] }), 201);
      await falla(finalizar(mal), 409, 'PEDIDOS_ABIERTOS', 'material');
      await ok(pedir('POST', url(mal, `pedidos/${material}/cancelar`), A.token, { motivo: 'No hace falta' }));
      await apagado(() => falla(finalizar(mal), 409, 'PEDIDOS_ABIERTOS', 'sin el circuito, como siempre'));
      await ok(finalizar(mal));
      // Y se completa después, con motivo si lleva horas
      await falla(realizar(mal, pedido, { horas: 3 }), 422, 'MOTIVO_REQUERIDO');
      await ok(realizar(mal, pedido, { horas: 3, motivo: 'Faltaba cargarlo' }));

      // Resolver ahora
      const alta = await ok(pedir('POST', '/api/intervenciones', A.token, { maquina_id: S1.maquina, descripcion: 'Falla prueba SV', detiene_maquina: false }), 201);
      createdIntervencionIds.push(Number(alta.id));
      const ra = await ok(pedir('POST', url(alta.id, 'resolver-ahora'), A.token, {
        estado_esperado: 'PENDIENTE', fecha_inicio: new Date().toISOString(), trabajo_realizado: 'Trabajo de prueba', ejecucion: 'EXTERNA',
        servicios_realizados: [hecho],
      }));
      assert.deepStrictEqual((await solicitudes(alta.id)).map((x) => [x.id, x.estado_envio]), [[ra.requerimiento.id, 'ENVIADO']]);
    });

    // =========================================================================
    await t.test('SV-08: Dos requerimientos en una intervención, cada uno con su factura', async () => {
      const int = await crearIntervencion();
      const uno = await pedidoYEnviado(int, { proveedor_id: provB.id });
      const dos = Number((await ok(solicitar(int, {
        servicios_realizados: [{ descripcion: 'Cambio de contactor', realizado_por_id: provA.id }],
      }), 201)).id);
      assert.notStrictEqual(uno.req, dos);
      const costo = async () => {
        const g = await ok(pedir('GET', url(int, 'solicitudes'), A.token));
        return new Map(g.solicitudes.map((s: any) => [s.id, s.costo]));
      };
      const antes = await costo();
      await importar({ numero: numero(), proveedor: provA, renglones: [{ int, req: dos, descripcion: 'Cambio de contactor', unitario: 40000 }] });
      const medio = await costo();
      assert.deepStrictEqual(medio.get(uno.req), antes.get(uno.req), 'El otro sigue esperando');
      assert.notDeepStrictEqual(medio.get(dos), antes.get(dos));
      await importar({ numero: numero(), proveedor: provB, renglones: [{ int, req: uno.req, descripcion: 'Rebobinado de motor', unitario: 185000 }] });
      assert.notDeepStrictEqual((await costo()).get(uno.req), antes.get(uno.req));
      assert.strictEqual((await costos(int)).resumen.total, 225000);
    });

    // =========================================================================
    await t.test('SV-09: El CSV: 16 columnas, S y "YA REALIZADO"; mezclado, primero lo que hay que conseguir', async () => {
      const int = await crearIntervencion();
      const pedido = await servicio(int);
      const r = await ok(solicitar(int, {
        pedido_ids: [pedido],
        servicios_realizados: [
          { descripcion: 'Cambio de contactor', realizado_por_id: provA.id, fecha: haceDias(1), horas: 2.5, observacion: 'Vino de urgencia' },
          { descripcion: 'Soldadura', realizado_por_nombre: 'Herrero de prueba' },
        ],
      }), 201);
      const [s] = await solicitudes(int);
      const filas = s.csv.split('\r\n').filter(Boolean).map((l: string) => l.split(';'));
      assert.strictEqual(filas[0].join(';'), COLUMNAS_CSV.join(';'));
      assert.deepStrictEqual(filas.map((f: string[]) => f.length), [16, 16, 16, 16]);
      const col = (f: string[], c: (typeof COLUMNAS_CSV)[number]) => f[COLUMNAS_CSV.indexOf(c)];
      assert.deepStrictEqual(
        filas.slice(1).map((f: string[]) => [col(f, 'renglon'), col(f, 'tipo'), col(f, 'descripcion'), col(f, 'proveedor_codigo'), col(f, 'proveedor_nombre'), col(f, 'observacion')]),
        [
          ['1', 'S', 'Rebobinado de motor', '', '', ''],
          ['2', 'S', 'Cambio de contactor', provA.codigo, provA.nombre, `YA REALIZADO el ${ddmmaaaa(haceDias(1))}, 2,5 horas. Vino de urgencia`],
          ['3', 'S', 'Soldadura', '', 'Herrero de prueba', `YA REALIZADO el ${ddmmaaaa(hoy)}`],
        ]
      );
      assert.ok(s.asunto.startsWith(`Requerimiento de materiales N.º ${r.id} — `), 'Todavía hay algo que conseguir');
      const [pide, hechos] = s.texto.split('Trabajos ya realizados: no hay que contratarlos');
      assert.ok(pide.includes('1. Rebobinado de motor') && !pide.includes('contactor'), s.texto);
      assert.ok(hechos.includes('Vino de urgencia') && hechos.includes('Cuando lleguen las facturas, cargalas con la'), s.texto);
    });

    // =========================================================================
    await t.test('SV-10: Permisos: los de pedir y registrar costos; finalizada, además el de corregir y el motivo', async () => {
      const int = await crearIntervencion();
      const hecho = { descripcion: 'Cambio de contactor', realizado_por_nombre: 'Electricista de prueba' };
      const { pedido } = await pedidoYEnviado(int, { proveedor_id: provA.id });
      for (const u of [O, C]) {
        for (const r of [solicitar(int, { servicios_realizados: [hecho] }, u.token), realizar(int, pedido, {}, u.token), ponerHoras(int, pedido, { horas: 1 }, u.token)]) {
          assert.ok([403, 404].includes((await r).status), u.legajo);
        }
      }
      // Puede pedir, pero no registrar costos: el servicio sí, las horas no
      const N1 = await crearUsuario('SinCostos', 'RESPONSABLE_MANTENIMIENTO');
      await client.query(
        `INSERT INTO usuario_permiso (usuario_id, permiso_id, efecto, alcance, motivo, otorgado_por_usuario_id)
         VALUES ($1, (SELECT id FROM permisos WHERE codigo = 'COSTOS_REGISTRAR'), 'DENEGAR', 'TODAS', 'Prueba SV', $2)`,
        [N1.id, A.id]
      );
      await falla(solicitar(int, { servicios_realizados: [{ ...hecho, horas: 2 }] }, N1.token), 403, 'PERMISO_INSUFICIENTE');
      await ok(solicitar(int, { servicios_realizados: [hecho] }, N1.token), 201);
      await falla(realizar(int, pedido, { horas: 2 }, N1.token), 403, 'PERMISO_INSUFICIENTE');
      await ok(realizar(int, pedido, {}, N1.token));
      await falla(ponerHoras(int, pedido, { horas: 2 }, N1.token), 403, 'PERMISO_INSUFICIENTE');
      await ok(ponerHoras(int, pedido, { horas: 2 }, R.token));
      await falla(finalizar(int, { servicios_realizados: [{ ...hecho, horas: 2 }] }, N1.token), 403, 'PERMISO_INSUFICIENTE');

      await ok(finalizar(int));
      const tarde = { servicios_realizados: [{ ...hecho, horas: 3 }], motivo: 'Faltaba cargarlo' };
      await falla(solicitar(int, tarde, R.token), 403, 'PERMISO_INSUFICIENTE');
      await falla(solicitar(int, { ...tarde, motivo: undefined }), 422, 'MOTIVO_REQUERIDO');
      await falla(solicitar(int, { ...tarde, pedido_ids: [pedido] }), 409, 'ESTADO_NO_PERMITE_PEDIDOS', 'Finalizada, solo trabajos ya hechos');
      const r = await ok(solicitar(int, tarde), 201);
      assert.strictEqual(r.enviado_ahora, true);
      assert.deepStrictEqual(
        (await auditorias(int)).filter((a) => a.motivo === 'Faltaba cargarlo').map((a) => a.valor_nuevo),
        [`Se agregó un trabajo ya realizado: Electricista de prueba, ${ddmmaaaa(hoy)}, 3 horas: Cambio de contactor.`]
      );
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
