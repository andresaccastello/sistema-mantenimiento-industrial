// Las pruebas nunca mandan un mail de verdad
process.env.EMAIL_TRANSPORTE = 'simulado';
// Timeout de bloqueo para la prueba de concurrencia
process.env.LOCK_TIMEOUT = '5s';

import { test } from 'node:test';
import assert from 'node:assert';
import bcrypt from 'bcryptjs';
import { sign } from 'hono/jwt';
import { pool } from '../functions/db.ts';
import { clienteSano } from './conexion.ts';
import app from '../functions/api.ts';
import { JWT_SECRET } from '../functions/config.ts';
import { limpiarMensajesSimulados, mensajesSimulados, simularFallaEmail } from '../functions/avisos/transporteEmail.ts';
import { aWindows1252 } from '../functions/compras/csvSolicitud.ts';
import { armarMailSolicitud } from '../functions/compras/mailSolicitud.ts';
import { procesarSolicitudesPendientes } from '../functions/compras/envio.ts';

// Identificación estricta de la rama de Neon
const dbUrl = process.env.DATABASE_URL || '';
const testBranchId = process.env.NEON_TEST_BRANCH_ID;

if (!testBranchId || !dbUrl.includes(testBranchId) || dbUrl.includes('ep-broad-fog-b5p3znyl')) {
  console.error('===============================================================');
  console.error(' BLOQUEO DE SEGURIDAD (SOLICITUDES DE COMPRA TESTS)');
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
  headers: Headers;
  bytes: Buffer;
}

async function pedir(method: string, path: string, token: string | null, body?: unknown): Promise<Respuesta> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await app.request(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const bytes = Buffer.from(await r.arrayBuffer());
  const texto = bytes.toString('utf-8');
  let cuerpo: any = texto;
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    // no es JSON
  }
  return { status: r.status, cuerpo, headers: r.headers, bytes };
}

const TRIGGER_FALLA = 'trg_sc14_falla_solicitud';
const FUNCION_FALLA = 'sc14_falla_solicitud';

test('Etapa CO1 — Solicitud de compra por mail (SC-01 a SC-22)', async (t) => {
  let client = await pool.connect();

  const suf = Date.now();
  const createdPlantaIds: number[] = [];
  const createdSectorIds: number[] = [];
  const createdMaquinaIds: number[] = [];
  const createdUsuarioIds: number[] = [];
  const createdProveedorIds: number[] = [];
  const createdRepuestoIds: number[] = [];
  const createdIntervencionIds: number[] = [];
  let triggerCreado = false;

  // Lo que la prueba cambia de la configuración, para dejarlo como estaba
  const inicio = (await client.query(
    `SELECT
       (SELECT compras_email FROM configuracion_sistema WHERE id = 1) AS compras_email,
       (SELECT actualizado_en FROM configuracion_sistema WHERE id = 1) AS config_actualizado_en,
       (SELECT to_char(vencimientos_revisados_el, 'YYYY-MM-DD') FROM configuracion_sistema WHERE id = 1) AS vencimientos_el,
       (SELECT to_char(rutinas_revisadas_el, 'YYYY-MM-DD') FROM configuracion_sistema WHERE id = 1) AS rutinas_el,
       (SELECT row_to_json(c) FROM (SELECT activo, actualizado_en, actualizado_por_usuario_id
          FROM notificacion_canales WHERE canal = 'EMAIL') c) AS canal,
       (SELECT row_to_json(r) FROM (SELECT modo, actualizado_en, actualizado_por_usuario_id
          FROM notificacion_reglas WHERE tipo_evento = 'FALLA_REGISTRADA' AND canal = 'EMAIL') r) AS regla`
  )).rows[0];

  try {
    const passHash = await bcrypt.hash('pass123', 10);
    const perfil = async (nombre: string) =>
      Number((await client.query('SELECT id FROM perfiles WHERE nombre = $1', [nombre])).rows[0].id);
    const hoy = String((await client.query(`SELECT to_char(hoy_instalacion(), 'YYYY-MM-DD') AS d`)).rows[0].d);
    const diaMas = async (n: number) =>
      String((await client.query(`SELECT to_char(hoy_instalacion() + $1::int, 'YYYY-MM-DD') AS d`, [n])).rows[0].d);
    const dma = (f: string) => f.split('-').reverse().join('/');

    const COMPRAS = `compras_${suf}@sistema.test`;
    const ponerCompras = (email: string | null) =>
      client.query('UPDATE configuracion_sistema SET compras_email = $1 WHERE id = 1', [email]);

    // Planta, sector y máquina
    const plId = Number((await client.query(
      'INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`SC_PL_${suf}`]
    )).rows[0].id);
    createdPlantaIds.push(plId);
    const sId = Number((await client.query(
      'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`Sector SC ${suf}`, plId]
    )).rows[0].id);
    createdSectorIds.push(sId);
    const mCodigo = `SC-${suf}`;
    const mNombre = 'Pintadora de prueba';
    const mId = Number((await client.query(
      'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
      [mCodigo, mNombre, sId]
    )).rows[0].id);
    createdMaquinaIds.push(mId);

    // Usuarios
    async function crearUsuario(clave: string, perfilNombre: string, conEmail: boolean) {
      const legajo = `SC_${clave}_${suf}`;
      const email = conEmail ? `${clave.toLowerCase()}_${suf}@sistema.test` : null;
      const id = Number((await client.query(
        `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, email, sesion_version)
         VALUES ($1, $2, 'Prueba', $3, $4, TRUE, $5, 1) RETURNING id`,
        [legajo, clave, passHash, await perfil(perfilNombre), email]
      )).rows[0].id);
      createdUsuarioIds.push(id);
      await client.query('INSERT INTO usuario_sector (usuario_id, sector_id) VALUES ($1, $2)', [id, sId]);
      return { id, legajo, email, nombre: clave, token: await tokenDe({ id, legajo }) };
    }
    const A = await crearUsuario('Admin', 'ADMINISTRADOR', true);
    const R = await crearUsuario('Resp', 'RESPONSABLE_MANTENIMIENTO', true);
    const RS = await crearUsuario('RespSinMail', 'RESPONSABLE_MANTENIMIENTO', false);
    const O = await crearUsuario('Oper', 'OPERARIO', false);
    const O2 = await crearUsuario('OperDos', 'OPERARIO', false);
    const C = await crearUsuario('Consulta', 'CONSULTA', false);

    // Proveedores y repuestos
    async function crearProveedor(nombre: string, codigoExterno: string | null) {
      const r = await pedir('POST', '/api/proveedores', R.token, { nombre: `${nombre} ${suf}`, codigo_externo: codigoExterno });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      createdProveedorIds.push(Number(r.cuerpo.id));
      return { id: Number(r.cuerpo.id), nombre: `${nombre} ${suf}` };
    }
    const provA = await crearProveedor('Rodamientos Ejemplo', `00${suf}`);
    const provB = await crearProveedor('Bobinados Ejemplo', null);

    let numeroRepuesto = 0;
    async function crearRepuesto(o: { llevaStock?: boolean; stock?: number; codigoExterno?: string | null; proveedorId?: number | null; nombre?: string } = {}) {
      numeroRepuesto++;
      const nombre = o.nombre ?? `Repuesto SC ${numeroRepuesto} ${suf}`;
      const llevaStock = o.llevaStock ?? false;
      const r = await pedir('POST', '/api/repuestos', R.token, {
        codigo: `SC${numeroRepuesto}_${suf}`,
        nombre,
        unidad: 'unidad',
        lleva_stock: llevaStock,
        ...(llevaStock ? { stock_inicial: o.stock ?? 0 } : {}),
        costo_unitario: 100,
        codigo_externo: o.codigoExterno ?? null,
        proveedor_id: o.proveedorId ?? null,
      });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      createdRepuestoIds.push(Number(r.cuerpo.id));
      return { id: Number(r.cuerpo.id), nombre };
    }

    // Intervenciones
    async function crearIntervencion(iniciar = true) {
      const r = await pedir('POST', '/api/intervenciones', O.token, { maquina_id: mId, descripcion: 'Falla prueba SC', detiene_maquina: false });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      const id = Number(r.cuerpo.id);
      createdIntervencionIds.push(id);
      if (iniciar) {
        const ini = await pedir('POST', `/api/intervenciones/${id}/iniciar`, R.token, { estado_esperado: 'PENDIENTE' });
        assert.strictEqual(ini.status, 200, JSON.stringify(ini.cuerpo));
      }
      return id;
    }
    async function crearPedido(intId: number, body: Record<string, unknown>, token = R.token) {
      const r = await pedir('POST', `/api/intervenciones/${intId}/pedidos`, token, body);
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      return Number(r.cuerpo.id);
    }
    const solicitar = (intId: number, body: unknown, token = R.token) =>
      pedir('POST', `/api/intervenciones/${intId}/solicitudes`, token, body);
    async function solicitarOk(intId: number, body: unknown, token = R.token) {
      const r = await solicitar(intId, body, token);
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      return r.cuerpo;
    }
    const reenviar = (intId: number, sid: number, token = R.token) =>
      pedir('POST', `/api/intervenciones/${intId}/solicitudes/${sid}/reenviar`, token);
    const cancelarPedido = async (intId: number, pid: number) => {
      const r = await pedir('POST', `/api/intervenciones/${intId}/pedidos/${pid}/cancelar`, R.token, { motivo: 'Ya no hace falta' });
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
    };

    // Lecturas de la base
    const solicitudFila = async (sid: number) =>
      (await client.query(
        `SELECT id, intervencion_id, destino, responder_a, asunto, texto, html, csv, observacion, estado_envio,
                intentos, ultimo_error, proximo_intento_en, enviado_en
         FROM solicitudes_compra WHERE id = $1`,
        [sid]
      )).rows[0];
    const pedidosFila = async (intId: number) =>
      (await client.query(
        `SELECT id, estado, tipo, repuesto_id, cantidad, proveedor_id, solicitud_id,
                to_char(pedido_en, 'YYYY-MM-DD') AS pedido_en, movimiento_id, consumo_id
         FROM pedidos_repuesto WHERE intervencion_id = $1 ORDER BY id`,
        [intId]
      )).rows.map((p) => ({
        ...p,
        id: Number(p.id),
        cantidad: Number(p.cantidad),
        repuesto_id: p.repuesto_id === null ? null : Number(p.repuesto_id),
        proveedor_id: p.proveedor_id === null ? null : Number(p.proveedor_id),
        solicitud_id: p.solicitud_id === null ? null : Number(p.solicitud_id),
      }));
    const cuentaSolicitudes = async (intId: number) =>
      Number((await client.query('SELECT count(*)::int AS n FROM solicitudes_compra WHERE intervencion_id = $1', [intId])).rows[0].n);
    const mailsACompras = () => mensajesSimulados().filter((m) => m.para === COMPRAS);
    const aPendienteYa = (sid: number) =>
      client.query(`UPDATE solicitudes_compra SET proximo_intento_en = NOW() - INTERVAL '1 minute' WHERE id = $1`, [sid]);
    /** CO1, 8.2: el último envío, hace más de 15 minutos, para poder reenviarla. */
    const atrasarEnvio = (sid: number) =>
      client.query(`UPDATE solicitudes_compra SET enviado_en = NOW() - INTERVAL '16 minutes' WHERE id = $1`, [sid]);
    const avisoReenvio = (sid: number) => `Es el mismo requerimiento N.º ${sid} que ya te mandamos. Si ya lo cargaste, ignorá este mail.`;
    const disparador = async (etiqueta: string) => {
      // Las revisiones diarias, como hechas hoy, para que solo reintente
      await client.query(
        `UPDATE configuracion_sistema SET vencimientos_revisados_el = hoy_instalacion(), rutinas_revisadas_el = hoy_instalacion() WHERE id = 1`
      );
      const r = await app.request('/api/avisos/procesar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-neon-trigger-invocation-id': `${etiqueta}-${suf}` },
        body: '{}',
      });
      assert.strictEqual(r.status, 200);
      const cuerpo = await r.json();
      assert.deepStrictEqual(Object.keys(cuerpo).sort(), ['envios', 'vencimientos'], 'La respuesta del disparador no cambia de forma');
      return cuerpo;
    };

    // =========================================================================
    // SC-01: Sin email de compras, la función está apagada y los pedidos andan como hoy
    // =========================================================================
    await t.test('SC-01: Sin email de compras: habilitado false, 409 al crear, y los pedidos como hoy', async () => {
      await ponerCompras(null);
      const intId = await crearIntervencion();
      const lista = await pedir('GET', `/api/intervenciones/${intId}/solicitudes`, R.token);
      assert.strictEqual(lista.status, 200, JSON.stringify(lista.cuerpo));
      assert.deepStrictEqual(lista.cuerpo, { habilitado: false, puede_solicitar: false, email_compras: null, solicitudes: [] });

      const rep = await crearRepuesto();
      const pid = await crearPedido(intId, { repuesto_id: rep.id, cantidad: 2, proveedor_id: provA.id, pedido_en: hoy });
      limpiarMensajesSimulados();
      const r = await solicitar(intId, { pedido_ids: [pid] });
      assert.deepStrictEqual([r.status, r.cuerpo.codigo], [409, 'COMPRAS_NO_CONFIGURADO'], JSON.stringify(r.cuerpo));
      assert.strictEqual(mailsACompras().length, 0);

      // El pedido, como hoy: con fecha de pedido queda PEDIDO, material, sin solicitud; se recibe
      const pedidos = await pedir('GET', `/api/intervenciones/${intId}/pedidos`, R.token);
      const p = pedidos.cuerpo.pedidos.find((x: any) => x.id === pid);
      assert.strictEqual(p.estado, 'PEDIDO');
      assert.strictEqual(p.tipo, 'MATERIAL');
      assert.strictEqual(p.solicitud, null);
      const rec = await pedir('POST', `/api/intervenciones/${intId}/pedidos/${pid}/recibir`, R.token, { comprobante: 'R-0001' });
      assert.strictEqual(rec.status, 200, JSON.stringify(rec.cuerpo));
      assert.strictEqual(rec.cuerpo.estado, 'RECIBIDO');
      assert.strictEqual(await cuentaSolicitudes(intId), 0);

      // Con email pero sin correo configurado tampoco: lo dice el GET de configuración (SC-13)
      await ponerCompras(COMPRAS);
    });

    // =========================================================================
    // SC-02 y SC-03: dos pedidos, la observación, el mail y el CSV
    // =========================================================================
    const rulemán = await crearRepuesto({ nombre: `Rulemán 6204 ${suf}`, codigoExterno: `0${suf}`, proveedorId: provA.id });
    const conTexto = await crearRepuesto({ nombre: `Correa ${suf}` });
    const intMail = await crearIntervencion();
    const esperado = await diaMas(2);
    const p1 = await crearPedido(intMail, {
      repuesto_id: rulemán.id, cantidad: 4, proveedor_id: provA.id, esperado_para: esperado, observacion: 'Con doble blindaje',
    });
    const p2 = await crearPedido(intMail, { descripcion: 'Correa a medida según muestra', cantidad: 2.5 });
    const p3 = await crearPedido(intMail, { repuesto_id: conTexto.id, descripcion: 'lado motor', cantidad: 1, proveedor_id: provB.id });
    const observacionGeneral = 'Urgente <b>parada</b> & sin stock';
    let sidMail = 0;
    let csvMail: Buffer | null = null;

    await t.test('SC-02: Dos pedidos y una observación: 201, un mail con destino, responderA, asunto y adjunto', async () => {
      limpiarMensajesSimulados();
      const s = await solicitarOk(intMail, { pedido_ids: [p1, p2, p3], observacion: observacionGeneral });
      sidMail = s.id;
      assert.strictEqual(s.estado_envio, 'ENVIADO');
      assert.strictEqual(s.enviado_ahora, true);
      assert.strictEqual(s.renglones, 3);
      assert.strictEqual(s.destino, COMPRAS);
      assert.strictEqual(s.observacion, observacionGeneral);
      assert.deepStrictEqual(s.creado_por, { id: R.id, nombre: 'Resp', apellido: 'Prueba' });

      const mails = mailsACompras();
      assert.strictEqual(mails.length, 1, 'Un solo mail a compras');
      const m = mails[0];
      assert.strictEqual(m.asunto, `Requerimiento de materiales N.º ${sidMail} — Intervención N.º ${intMail} — ${mCodigo}`);
      assert.strictEqual(m.responderA, R.email);
      assert.strictEqual(m.adjuntos?.length, 1);
      assert.strictEqual(m.adjuntos![0].nombre, `requerimiento-${sidMail}.csv`);
      assert.strictEqual(m.adjuntos![0].tipo, 'text/csv; charset=windows-1252');
      csvMail = m.adjuntos![0].contenido;

      // El texto, legible sin abrir el adjunto, y sin links al sistema
      for (const parte of [
        `Requerimiento de materiales N.º ${sidMail}`,
        'Pide: Resp Prueba',
        `Máquina: ${mCodigo} ${mNombre}`,
        `Sector: Sector SC ${suf}`,
        `1. Rulemán 6204 ${suf}: 4 (unidad)`,
        `   Código en el sistema contable: 0${suf}`,
        `   Proveedor sugerido: ${provA.nombre}`,
        `   Para cuándo: ${dma(esperado)}`,
        '   Observación: Con doble blindaje',
        '2. Correa a medida según muestra: 2,5',
        '   Código en el sistema contable: sin código',
        `3. Correa ${suf} - lado motor: 1 (unidad)`,
        `Observación: ${observacionGeneral}`,
        `Al cargarlo en el sistema contable, anotá el número de intervención: ${intMail}. Sirve para que el costo se asocie solo.`,
        'El archivo adjunto se importa en el sistema contable. Importalo como llegó, sin abrirlo y guardarlo en Excel.',
      ]) {
        assert.ok(m.texto.includes(parte), `El texto tiene "${parte}"\n${m.texto}`);
      }
      assert.ok(/\n— .+$/.test(m.texto), 'Termina con la firma');
      assert.ok(!/https?:\/\//.test(m.texto + m.html), 'Sin links');
      // El HTML: los renglones en una tabla, todo escapado
      assert.ok(m.html.includes('<table'), 'Con tabla');
      assert.ok(m.html.includes('Urgente &lt;b&gt;parada&lt;/b&gt; &amp; sin stock'), 'Escapado');
      assert.ok(!m.html.includes('<b>parada</b>'));
      assert.ok(m.html.includes(`<strong>${intMail}</strong>`));

      // Los pedidos: PEDIDO, con la fecha de hoy y la solicitud
      const pedidos = await pedir('GET', `/api/intervenciones/${intMail}/pedidos`, R.token);
      for (const pid of [p1, p2, p3]) {
        const p = pedidos.cuerpo.pedidos.find((x: any) => x.id === pid);
        assert.strictEqual(p.estado, 'PEDIDO');
        assert.strictEqual(p.pedido_en, hoy);
        assert.strictEqual(p.solicitud.id, sidMail);
        assert.strictEqual(p.solicitud.estado_envio, 'ENVIADO');
        assert.ok(typeof p.solicitud.enviado_en === 'string');
      }

      // Lo guardado
      const fila = await solicitudFila(sidMail);
      assert.strictEqual(fila.destino, COMPRAS);
      assert.strictEqual(fila.responder_a, R.email);
      assert.strictEqual(fila.estado_envio, 'ENVIADO');
      assert.ok(fila.enviado_en);
      assert.strictEqual(fila.asunto, m.asunto);
      assert.strictEqual(fila.texto, m.texto);
      assert.strictEqual(fila.html, m.html);

      // El listado: con quién, cuándo, estado y renglones, sin el texto ni el CSV
      const lista = await pedir('GET', `/api/intervenciones/${intMail}/solicitudes`, R.token);
      assert.strictEqual(lista.cuerpo.habilitado, true);
      assert.strictEqual(lista.cuerpo.puede_solicitar, true);
      assert.strictEqual(lista.cuerpo.email_compras, COMPRAS);
      const item = lista.cuerpo.solicitudes[0];
      assert.strictEqual(item.id, sidMail);
      assert.strictEqual(item.renglones, 3);
      assert.strictEqual(item.puede_reenviar, true);
      assert.ok(!('texto' in item) && !('csv' in item) && !('html' in item));

      // Quien no tiene email: sin responderA
      limpiarMensajesSimulados();
      const intSin = await crearIntervencion();
      const ps = await crearPedido(intSin, { descripcion: 'Junta de goma', cantidad: 1 }, RS.token);
      const s2 = await solicitarOk(intSin, { pedido_ids: [ps] }, RS.token);
      const fila2 = await solicitudFila(s2.id);
      assert.strictEqual(fila2.responder_a, null);
      assert.strictEqual(mailsACompras()[0].responderA, undefined);
    });

    await t.test('SC-03: El CSV del mail, el que se baja y el guardado son iguales, y cumplen el formato byte por byte', async () => {
      const fila = await solicitudFila(sidMail);
      const esperadoCsv = [
        'solicitud;fecha;intervencion;renglon;tipo;articulo_codigo;descripcion;cantidad;unidad;proveedor_codigo;proveedor_nombre;necesario_para;maquina;solicitante;observacion;observacion_general',
        `${sidMail};${dma(hoy)};${intMail};1;M;0${suf};Rulemán 6204 ${suf};4;unidad;00${suf};${provA.nombre};${dma(esperado)};${mCodigo} ${mNombre};Resp Prueba;Con doble blindaje;${observacionGeneral}`,
        `${sidMail};${dma(hoy)};${intMail};2;M;;Correa a medida según muestra;2,5;;;;;${mCodigo} ${mNombre};Resp Prueba;;${observacionGeneral}`,
        `${sidMail};${dma(hoy)};${intMail};3;M;;Correa ${suf} - lado motor;1;unidad;;${provB.nombre};;${mCodigo} ${mNombre};Resp Prueba;;${observacionGeneral}`,
      ].map((l) => `${l}\r\n`).join('');
      assert.strictEqual(fila.csv, esperadoCsv, 'El guardado, como texto');

      const bajado = await pedir('GET', `/api/intervenciones/${intMail}/solicitudes/${sidMail}/csv`, C.token);
      assert.strictEqual(bajado.status, 200);
      assert.strictEqual(bajado.headers.get('content-type'), 'text/csv; charset=windows-1252');
      assert.strictEqual(bajado.headers.get('content-disposition'), `attachment; filename="requerimiento-${sidMail}.csv"`);
      const bytesEsperados = aWindows1252(esperadoCsv);
      assert.ok(bajado.bytes.equals(bytesEsperados), 'El que se baja, en Windows-1252');
      assert.ok(csvMail && Buffer.from(csvMail).equals(bytesEsperados), 'El del mail, igual');
      assert.ok(bytesEsperados.includes(0xe1) && !bytesEsperados.includes(0xc3), 'La á en un byte, no en UTF-8');
      assert.strictEqual(new TextDecoder('windows-1252').decode(bajado.bytes), esperadoCsv);

      // De otra intervención, 404
      const otra = await pedir('GET', `/api/intervenciones/${createdIntervencionIds[0]}/solicitudes/${sidMail}/csv`, R.token);
      assert.deepStrictEqual([otra.status, otra.cuerpo.codigo], [404, 'SOLICITUD_NO_ENCONTRADA']);
    });

    // =========================================================================
    // SC-04: los previstos de una preventiva
    // =========================================================================
    await t.test('CL-10: Quien pidió tiene email: el mail dice que se responda, y la respuesta le llega; el CSV no cambia', async () => {
      const aviso = 'Si tenés una consulta, respondé este mail: le llega a Resp Prueba, que hizo el pedido.';
      const fila = await solicitudFila(sidMail);
      assert.strictEqual(fila.responder_a, R.email);
      for (const cuerpo of [fila.texto, fila.html]) {
        assert.strictEqual(cuerpo.split(aviso).length, 2, 'Una sola vez');
        assert.ok(!cuerpo.includes('nadie lo lee'));
      }
      assert.ok(!fila.csv.includes('respond'));
    });

    await t.test('CL-11: Quien pidió no tiene email: el mail dice que no se responda y con quién hablar', async () => {
      limpiarMensajesSimulados();
      const int = await crearIntervencion();
      const s = await solicitarOk(int, { pedido_ids: [await crearPedido(int, { descripcion: 'Junta', cantidad: 1 }, RS.token)] }, RS.token);
      const quien = [s.creado_por.nombre, s.creado_por.apellido].filter(Boolean).join(' ');
      const aviso = `No respondas este mail, porque nadie lo lee. Por consultas, hablá con ${quien}, que hizo el pedido.`;
      const m = mailsACompras()[0];
      assert.strictEqual(m.responderA, undefined);
      for (const cuerpo of [m.texto, m.html]) {
        assert.strictEqual(cuerpo.split(aviso).length, 2, 'Una sola vez');
        assert.ok(!cuerpo.includes('respondé este mail'));
      }
      // El nombre se escapa, en los dos casos
      for (const solicitanteConEmail of [true, false]) {
        const { html } = armarMailSolicitud({
          solicitud: 1, intervencion: 2, maquinaCodigo: null, maquinaNombre: 'Prensa', sector: 'Taller',
          solicitante: 'Ana <script>', solicitanteConEmail, observacionGeneral: null, renglones: [], firma: 'Sistema',
        });
        assert.ok(html.includes('Ana &lt;script&gt;, que hizo el pedido.') && !html.includes('<script>'));
      }
    });

    await t.test('SC-04: Previstos: suma por repuesto, resta lo pedido y el stock, sin lo usado ni lo hecho', async () => {
      const RA = await crearRepuesto({ llevaStock: true, stock: 1, proveedorId: provA.id });
      const RB = await crearRepuesto();
      const RC = await crearRepuesto({ llevaStock: true, stock: 1 });
      const RD = await crearRepuesto();
      const RE = await crearRepuesto();

      const tipoPreventivo = Number((await client.query(`SELECT id FROM tipos_intervencion WHERE codigo = 'PREVENTIVO'`)).rows[0].id);
      const planId = Number((await client.query(
        'INSERT INTO planes_mantenimiento (maquina_id, nombre, creado_por_usuario_id) VALUES ($1, $2, $3) RETURNING id',
        [mId, `Plan SC ${suf}`, A.id]
      )).rows[0].id);
      const tareas: number[] = [];
      for (let orden = 1; orden <= 4; orden++) {
        tareas.push(Number((await client.query(
          `INSERT INTO plan_tareas (plan_id, orden, accion, frecuencia_valor, frecuencia_unidad, primera_fecha)
           VALUES ($1, $2, $3, 1, 'MESES', hoy_instalacion()) RETURNING id`,
          [planId, orden, `Tarea SC ${orden}`]
        )).rows[0].id));
      }
      const intId = Number((await client.query(
        `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado, plan_mantenimiento_id)
         VALUES ($1, $2, $3, 'Preventivo SC', 'PENDIENTE', $4) RETURNING id`,
        [mId, tipoPreventivo, A.id, planId]
      )).rows[0].id);
      createdIntervencionIds.push(intId);
      const ini = await pedir('POST', `/api/intervenciones/${intId}/iniciar`, R.token, { estado_esperado: 'PENDIENTE' });
      assert.strictEqual(ini.status, 200, JSON.stringify(ini.cuerpo));

      const tareaInt: number[] = [];
      for (const [i, tareaId] of tareas.entries()) {
        const hecha = i === 2; // la tercera, hecha
        tareaInt.push(Number((await client.query(
          `INSERT INTO intervencion_tareas (intervencion_id, plan_tarea_id, orden, accion, fecha_programada, hecha, hecha_por_usuario_id, hecha_en)
           VALUES ($1, $2, $3, $4, hoy_instalacion(), $5, CASE WHEN $5 THEN $6::bigint END, CASE WHEN $5 THEN NOW() END) RETURNING id`,
          [intId, tareaId, i + 1, `Tarea SC ${i + 1}`, hecha, A.id]
        )).rows[0].id));
      }
      const previsto = (tarea: number, repuesto: number, cantidad: number, orden: number) =>
        client.query(
          'INSERT INTO intervencion_tarea_repuestos (intervencion_tarea_id, repuesto_id, cantidad_prevista, orden) VALUES ($1, $2, $3, $4)',
          [tarea, repuesto, cantidad, orden]
        );
      await previsto(tareaInt[0], RA.id, 3, 1);
      await previsto(tareaInt[0], RB.id, 2, 2);
      await previsto(tareaInt[1], RA.id, 2, 1);
      await previsto(tareaInt[1], RC.id, 1, 2);
      await previsto(tareaInt[2], RD.id, 5, 1); // tarea hecha
      await previsto(tareaInt[3], RE.id, 4, 1); // con el uso ya cargado
      const uso = await pedir('POST', `/api/intervenciones/${intId}/repuestos`, R.token, { repuesto_id: RE.id, cantidad: 4, motivo_sin_pedido: 'YA_DISPONIBLE' });
      assert.strictEqual(uso.status, 201, JSON.stringify(uso.cuerpo));
      await client.query('UPDATE intervencion_tarea_repuestos SET consumo_id = $1 WHERE intervencion_tarea_id = $2', [uso.cuerpo.id, tareaInt[3]]);

      // Lo ya pedido: RB x1 pendiente resta; RA x1 cancelado no
      const pedRB = await crearPedido(intId, { repuesto_id: RB.id, cantidad: 1 });
      const pedRA = await crearPedido(intId, { repuesto_id: RA.id, cantidad: 1 });
      await cancelarPedido(intId, pedRA);

      const borrador = await pedir('GET', `/api/intervenciones/${intId}/solicitudes/borrador`, R.token);
      assert.strictEqual(borrador.status, 200, JSON.stringify(borrador.cuerpo));
      assert.deepStrictEqual(borrador.cuerpo.pedidos.map((p: any) => p.id), [pedRB], 'Los pendientes sin solicitud');
      const previstos = borrador.cuerpo.previstos.map((p: any) => ({ id: p.repuesto.id, cantidad: p.cantidad, proveedor: p.proveedor?.id ?? null }));
      assert.deepStrictEqual(
        previstos.sort((a: any, b: any) => a.id - b.id),
        [
          { id: RA.id, cantidad: 4, proveedor: provA.id }, // 3 + 2 − 1 de stock
          { id: RB.id, cantidad: 1, proveedor: null }, // 2 − 1 pedido
        ],
        'RC lo cubre el stock; RD es de una tarea hecha; RE ya se usó'
      );

      limpiarMensajesSimulados();
      const s = await solicitarOk(intId, {
        pedido_ids: [pedRB],
        previstos: [
          { repuesto_id: RA.id, cantidad: 4, proveedor_id: provA.id },
          { repuesto_id: RB.id, cantidad: 1, proveedor_id: null },
        ],
      });
      assert.strictEqual(s.renglones, 3);
      const pedidos = (await pedidosFila(intId)).filter((p) => p.solicitud_id === s.id);
      assert.deepStrictEqual(
        pedidos.map((p) => [p.repuesto_id, p.cantidad, p.proveedor_id, p.estado, p.tipo, p.pedido_en]).sort((a: any, b: any) => a[0] - b[0] || a[1] - b[1]),
        [
          [RA.id, 4, provA.id, 'PEDIDO', 'MATERIAL', hoy],
          [RB.id, 1, null, 'PEDIDO', 'MATERIAL', hoy],
          [RB.id, 1, null, 'PEDIDO', 'MATERIAL', hoy],
        ].sort((a: any, b: any) => a[0] - b[0] || a[1] - b[1])
      );
      const despues = await pedir('GET', `/api/intervenciones/${intId}/solicitudes/borrador`, R.token);
      assert.deepStrictEqual(despues.cuerpo, { pedidos: [], previstos: [] }, 'Ya no falta nada');
      // El orden del CSV: los pedidos y después los previstos
      const filas = (await solicitudFila(s.id)).csv.split('\r\n').filter(Boolean).slice(1).map((f: string) => f.split(';'));
      assert.deepStrictEqual(filas.map((f: string[]) => f[6]), [RB.nombre, RA.nombre, RB.nombre]);
    });

    // =========================================================================
    // SC-05: un servicio de un tercero
    // =========================================================================
    await t.test('SC-05: Un servicio: va con tipo S y se recibe sin stock ni uso; con repuesto, usar o stock, 422', async () => {
      const intId = await crearIntervencion();
      const rep = await crearRepuesto({ llevaStock: true, stock: 0 });
      const conRepuesto = await pedir('POST', `/api/intervenciones/${intId}/pedidos`, R.token, {
        tipo: 'SERVICIO', repuesto_id: rep.id, cantidad: 1,
      });
      assert.deepStrictEqual([conRepuesto.status, conRepuesto.cuerpo.codigo], [422, 'DATOS_INVALIDOS']);
      const tipoMalo = await pedir('POST', `/api/intervenciones/${intId}/pedidos`, R.token, { tipo: 'OTRO', descripcion: 'Algo', cantidad: 1 });
      assert.deepStrictEqual([tipoMalo.status, tipoMalo.cuerpo.codigo], [422, 'DATOS_INVALIDOS']);

      const servicio = await crearPedido(intId, { tipo: 'SERVICIO', descripcion: 'Rebobinado de motor', cantidad: 1, proveedor_id: provB.id });
      const material = await crearPedido(intId, { descripcion: 'Material texto', cantidad: 1 });
      const cambioTipo = await pedir('PATCH', `/api/intervenciones/${intId}/pedidos/${material}`, R.token, { tipo: 'SERVICIO' });
      assert.deepStrictEqual([cambioTipo.status, cambioTipo.cuerpo.codigo], [422, 'DATOS_INVALIDOS'], 'El tipo no se cambia');
      await cancelarPedido(intId, material);

      const s = await solicitarOk(intId, { pedido_ids: [servicio] });
      const fila = (await solicitudFila(s.id)).csv.split('\r\n')[1].split(';');
      assert.strictEqual(fila[4], 'S');
      assert.strictEqual(fila[5], '');
      assert.strictEqual(fila[6], 'Rebobinado de motor');
      assert.strictEqual(fila[8], '', 'Sin unidad');
      assert.strictEqual(fila[10], provB.nombre);
      assert.ok(mailsACompras().some((m) => m.texto.includes('1. Rebobinado de motor (servicio de un tercero): 1')));

      const recibir = (body: unknown) => pedir('POST', `/api/intervenciones/${intId}/pedidos/${servicio}/recibir`, R.token, body);
      for (const [caso, body] of [
        ['ingresar_stock', { ingresar_stock: true }],
        ['usar', { usar: { cantidad: 1 } }],
        ['repuesto_id', { repuesto_id: rep.id, usar: { cantidad: 1 } }],
      ] as const) {
        const r = await recibir(body);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [422, 'DATOS_INVALIDOS'], `${caso}: ${JSON.stringify(r.cuerpo)}`);
      }
      // CO3 (D-048): con el circuito activado, el costo llega del sistema contable
      const conCosto = await recibir({ ingresar_stock: false, comprobante: 'B-0001-00000044', costo_unitario: 15000 });
      assert.deepStrictEqual([conCosto.status, conCosto.cuerpo.codigo], [422, 'COSTO_DEL_SISTEMA_CONTABLE']);
      const ok = await recibir({ ingresar_stock: false, comprobante: 'B-0001-00000044' });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));
      assert.strictEqual(ok.cuerpo.estado, 'RECIBIDO');
      assert.strictEqual(ok.cuerpo.tipo, 'SERVICIO');
      assert.strictEqual(ok.cuerpo.ingreso_stock, false);
      assert.strictEqual(ok.cuerpo.consumo_id, null);
      assert.strictEqual(ok.cuerpo.repuesto, null);
      const p = (await pedidosFila(intId)).find((x) => x.id === servicio)!;
      assert.deepStrictEqual([p.movimiento_id, p.consumo_id, p.repuesto_id], [null, null, null]);
      const usos = Number((await client.query('SELECT count(*)::int AS n FROM intervencion_repuestos WHERE intervencion_id = $1', [intId])).rows[0].n);
      assert.strictEqual(usos, 0);
    });

    // =========================================================================
    // SC-06: el correo falla
    // =========================================================================
    await t.test('SC-06: El correo falla: 201 PENDIENTE; el disparador la manda; a los 5 intentos, ERROR; Reenviar la recupera', async () => {
      // Una que el disparador manda después
      const intUno = await crearIntervencion();
      const pUno = await crearPedido(intUno, { descripcion: 'Filtro de aire', cantidad: 2 });
      limpiarMensajesSimulados();
      simularFallaEmail(true);
      let sUno: any;
      try {
        sUno = await solicitarOk(intUno, { pedido_ids: [pUno] });
      } finally {
        simularFallaEmail(false);
      }
      assert.strictEqual(sUno.estado_envio, 'PENDIENTE');
      assert.strictEqual(sUno.enviado_ahora, false);
      let fila = await solicitudFila(sUno.id);
      assert.strictEqual(fila.intentos, 1);
      assert.ok(fila.ultimo_error);
      assert.ok(fila.proximo_intento_en, 'Con el próximo intento');
      assert.strictEqual(mailsACompras().length, 0);
      const pedido = (await pedidosFila(intUno))[0];
      assert.deepStrictEqual([pedido.estado, pedido.solicitud_id], ['PEDIDO', sUno.id], 'La solicitud queda creada igual');

      await aPendienteYa(sUno.id);
      await disparador('sc06');
      fila = await solicitudFila(sUno.id);
      assert.strictEqual(fila.estado_envio, 'ENVIADO', 'El disparador la mandó');
      assert.strictEqual(mailsACompras().length, 1);

      // Otra que no sale nunca: a los 5 intentos, ERROR
      const intDos = await crearIntervencion();
      const pDos = await crearPedido(intDos, { descripcion: 'Correa dentada', cantidad: 1 });
      simularFallaEmail(true);
      let sDos: any;
      try {
        sDos = await solicitarOk(intDos, { pedido_ids: [pDos] });
        for (let intento = 2; intento <= 5; intento++) {
          await aPendienteYa(sDos.id);
          await procesarSolicitudesPendientes();
          fila = await solicitudFila(sDos.id);
          assert.strictEqual(fila.intentos, intento);
          assert.strictEqual(fila.estado_envio, intento < 5 ? 'PENDIENTE' : 'ERROR', `Intento ${intento}`);
        }
      } finally {
        simularFallaEmail(false);
      }
      // Con ERROR, el disparador ya no la toma
      await aPendienteYa(sDos.id);
      await procesarSolicitudesPendientes();
      assert.strictEqual((await solicitudFila(sDos.id)).estado_envio, 'ERROR');

      limpiarMensajesSimulados();
      const r = await reenviar(intDos, sDos.id);
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      assert.strictEqual(r.cuerpo.estado_envio, 'ENVIADO');
      assert.strictEqual(r.cuerpo.enviado_ahora, true);
      assert.strictEqual(mailsACompras().length, 1, 'Reenviar la recupera');
    });

    // =========================================================================
    // SC-07: reenviar una enviada
    // =========================================================================
    await t.test('SC-07: Reenviar una enviada: mismo número y mismo CSV, aunque el repuesto cambie de nombre', async () => {
      await atrasarEnvio(sidMail); // 8.2: pasados los 15 minutos
      const antes = await solicitudFila(sidMail);
      const renombrar = await pedir('PUT', `/api/repuestos/${rulemán.id}`, R.token, { nombre: `Rodamiento renombrado ${suf}` });
      assert.strictEqual(renombrar.status, 200, JSON.stringify(renombrar.cuerpo));

      limpiarMensajesSimulados();
      const r = await reenviar(intMail, sidMail);
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      assert.strictEqual(r.cuerpo.id, sidMail);
      assert.strictEqual(r.cuerpo.enviado_ahora, true);
      const m = mailsACompras();
      assert.strictEqual(m.length, 1);
      // 8.2: con la marca de reenvío; lo demás, lo guardado
      assert.strictEqual(m[0].asunto, `[Reenvío] ${antes.asunto}`);
      assert.strictEqual(m[0].texto, `${avisoReenvio(sidMail)}\n\n${antes.texto}`);
      assert.strictEqual(m[0].html, `<p><strong>${avisoReenvio(sidMail)}</strong></p>${antes.html}`);
      assert.ok(Buffer.from(m[0].adjuntos![0].contenido).equals(Buffer.from(csvMail!)), 'El mismo CSV');
      assert.ok(m[0].texto.includes(`Rulemán 6204 ${suf}`) && !m[0].texto.includes('renombrado'));
      const despues = await solicitudFila(sidMail);
      assert.ok(new Date(despues.enviado_en).getTime() >= new Date(antes.enviado_en).getTime(), 'Actualiza enviado_en');

      // Si el reenvío de una enviada falla, sigue ENVIADO y la respuesta lo dice
      await atrasarEnvio(sidMail);
      simularFallaEmail(true);
      let fallido: Respuesta;
      try {
        fallido = await reenviar(intMail, sidMail);
      } finally {
        simularFallaEmail(false);
      }
      assert.strictEqual(fallido.status, 200, JSON.stringify(fallido.cuerpo));
      assert.strictEqual(fallido.cuerpo.estado_envio, 'ENVIADO');
      assert.strictEqual(fallido.cuerpo.enviado_ahora, false);
    });

    // =========================================================================
    // SC-08: editar un pedido ya solicitado
    // =========================================================================
    await t.test('SC-08: Editar un pedido solicitado: fecha esperada y observación sí, cantidad no (409)', async () => {
      const editar = (body: unknown) => pedir('PATCH', `/api/intervenciones/${intMail}/pedidos/${p1}`, R.token, body);
      const nueva = await diaMas(5);
      const f = await editar({ esperado_para: nueva });
      assert.strictEqual(f.status, 200, JSON.stringify(f.cuerpo));
      assert.strictEqual(f.cuerpo.esperado_para, nueva);
      const o = await editar({ observacion: 'Llamar antes de traerlo' });
      assert.strictEqual(o.status, 200, JSON.stringify(o.cuerpo));
      // El mismo valor no es un cambio
      const igual = await editar({ cantidad: 4, esperado_para: nueva });
      assert.strictEqual(igual.status, 200, JSON.stringify(igual.cuerpo));
      for (const [caso, body] of [
        ['cantidad', { cantidad: 5 }],
        ['proveedor', { proveedor_id: provB.id }],
        ['fecha de pedido', { pedido_en: null }],
        ['tipo', { tipo: 'SERVICIO' }],
      ] as const) {
        const r = await editar(body);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [409, 'PEDIDO_YA_SOLICITADO'], `${caso}: ${JSON.stringify(r.cuerpo)}`);
      }
      const p = (await pedidosFila(intMail)).find((x) => x.id === p1)!;
      assert.deepStrictEqual([p.cantidad, p.proveedor_id, p.estado, p.pedido_en], [4, provA.id, 'PEDIDO', hoy]);
      // Lo guardado de la solicitud no cambia
      assert.ok(aWindows1252((await solicitudFila(sidMail)).csv).equals(Buffer.from(csvMail!)));
    });

    // =========================================================================
    // SC-09: dos envíos a la vez
    // =========================================================================
    await t.test('SC-09: Dos envíos a la vez con el mismo pedido: uno 201 y otro 409, un solo mail', async () => {
      const intId = await crearIntervencion();
      const pid = await crearPedido(intId, { descripcion: 'Rodillo de goma', cantidad: 3 });
      limpiarMensajesSimulados();
      const [a, b] = await Promise.all([solicitar(intId, { pedido_ids: [pid] }), solicitar(intId, { pedido_ids: [pid] })]);
      const estados = [a.status, b.status].sort();
      assert.deepStrictEqual(estados, [201, 409], `${JSON.stringify(a.cuerpo)} ${JSON.stringify(b.cuerpo)}`);
      const perdedor = a.status === 409 ? a : b;
      assert.strictEqual(perdedor.cuerpo.codigo, 'PEDIDO_YA_SOLICITADO');
      assert.strictEqual(await cuentaSolicitudes(intId), 1);
      assert.strictEqual(mailsACompras().length, 1);
    });

    // =========================================================================
    // SC-10: permisos y alcance
    // =========================================================================
    await t.test('SC-10: Permisos y alcance: operario y consulta no; ajena, 404; finalizada o sin iniciar, 409', async () => {
      const intId = await crearIntervencion();
      const pid = await crearPedido(intId, { descripcion: 'Arandela', cantidad: 10 });
      for (const [quien, token] of [['operario que la reportó', O.token], ['consulta', C.token]] as const) {
        const r = await solicitar(intId, { pedido_ids: [pid] }, token);
        assert.strictEqual(r.status, 403, `${quien}: ${JSON.stringify(r.cuerpo)}`);
        const lista = await pedir('GET', `/api/intervenciones/${intId}/solicitudes`, token);
        assert.strictEqual(lista.status, 200);
        assert.strictEqual(lista.cuerpo.puede_solicitar, false, quien);
      }
      for (const [ruta, metodo] of [
        [`/api/intervenciones/${intId}/solicitudes`, 'POST'],
        [`/api/intervenciones/${intId}/solicitudes`, 'GET'],
        [`/api/intervenciones/${intId}/solicitudes/borrador`, 'GET'],
      ] as const) {
        const r = await pedir(metodo, ruta, O2.token, metodo === 'POST' ? { pedido_ids: [pid] } : undefined);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [404, 'INTERVENCION_NO_ENCONTRADA'], `${metodo} ${ruta}`);
      }
      assert.strictEqual((await pedidosFila(intId))[0].estado, 'PENDIENTE');

      const sinIniciar = await crearIntervencion(false);
      const r1 = await solicitar(sinIniciar, { pedido_ids: [pid] });
      assert.deepStrictEqual([r1.status, r1.cuerpo.codigo], [409, 'ESTADO_NO_PERMITE_PEDIDOS']);

      const fin = await crearIntervencion();
      const finalizada = await pedir('POST', `/api/intervenciones/${fin}/finalizar`, R.token, {
        estado_esperado: 'EN_PROCESO', trabajo_realizado: 'Arreglo terminado', ejecucion: 'INTERNA',
      });
      assert.strictEqual(finalizada.status, 200, JSON.stringify(finalizada.cuerpo));
      const r2 = await solicitar(fin, { pedido_ids: [pid] });
      assert.deepStrictEqual([r2.status, r2.cuerpo.codigo], [409, 'ESTADO_NO_PERMITE_PEDIDOS']);
      assert.strictEqual(await cuentaSolicitudes(intId), 0);
    });

    // =========================================================================
    // SC-11: lo que se rechaza, sin dejar nada a medias
    // =========================================================================
    await t.test('SC-11: Pedido de otra intervención, repetido, cancelado o sin renglones: rechazado, sin nada a medias', async () => {
      const intId = await crearIntervencion();
      const otraInt = await crearIntervencion();
      const bueno = await crearPedido(intId, { descripcion: 'Bulón M10', cantidad: 8 });
      const ajeno = await crearPedido(otraInt, { descripcion: 'Bulón M12', cantidad: 8 });
      const cancelado = await crearPedido(intId, { descripcion: 'Tuerca', cantidad: 8 });
      await cancelarPedido(intId, cancelado);
      const vencido = await crearPedido(intId, { descripcion: 'Grasa', cantidad: 1, esperado_para: await diaMas(-1) });
      const rep = await crearRepuesto();
      const foto = async () => ({ pedidos: await pedidosFila(intId), solicitudes: await cuentaSolicitudes(intId) });
      const antes = await foto();
      limpiarMensajesSimulados();

      const conPrevisto = { repuesto_id: rep.id, cantidad: 2, proveedor_id: null };
      const casos: Array<[string, unknown, number, string]> = [
        ['de otra intervención', { pedido_ids: [bueno, ajeno], previstos: [conPrevisto] }, 404, 'PEDIDO_NO_ENCONTRADO'],
        ['repetido', { pedido_ids: [bueno, bueno] }, 422, 'DATOS_INVALIDOS'],
        ['previsto repetido', { previstos: [conPrevisto, conPrevisto] }, 422, 'DATOS_INVALIDOS'],
        ['cancelado', { pedido_ids: [bueno, cancelado], previstos: [conPrevisto] }, 409, 'PEDIDO_CERRADO'],
        ['sin renglones', { pedido_ids: [], previstos: [] }, 422, 'DATOS_INVALIDOS'],
        ['cuerpo vacío', {}, 422, 'DATOS_INVALIDOS'],
        ['más de 50', { pedido_ids: Array.from({ length: 51 }, (_, i) => i + 1) }, 422, 'DATOS_INVALIDOS'],
        ['id que no es número', { pedido_ids: [true] }, 422, 'DATOS_INVALIDOS'],
        ['se esperaba para antes de hoy', { pedido_ids: [bueno, vencido], previstos: [conPrevisto] }, 422, 'DATOS_INVALIDOS'],
        ['observación larga', { pedido_ids: [bueno], observacion: 'x'.repeat(501) }, 422, 'DATOS_INVALIDOS'],
      ];
      for (const [caso, body, status, codigo] of casos) {
        const r = await solicitar(intId, body);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [status, codigo], `${caso}: ${JSON.stringify(r.cuerpo)}`);
      }
      const vencidoR = await solicitar(intId, { pedido_ids: [vencido] });
      assert.match(vencidoR.cuerpo.error, new RegExp(`N\\.º ${vencido}`), 'Dice cuál');
      assert.deepStrictEqual(await foto(), antes, 'No quedó nada a medias');
      assert.strictEqual(mailsACompras().length, 0);

      // Ya solicitado
      await solicitarOk(intId, { pedido_ids: [bueno] });
      const r = await solicitar(intId, { pedido_ids: [bueno] });
      assert.deepStrictEqual([r.status, r.cuerpo.codigo], [409, 'PEDIDO_YA_SOLICITADO']);
    });

    // =========================================================================
    // SC-12: el código del repuesto en el sistema contable
    // =========================================================================
    await t.test('SC-12: codigo_externo de repuesto: alta, edición, repetido (409) y en el listado para la búsqueda', async () => {
      const codigo = `CE-${suf}`;
      const a = await crearRepuesto({ codigoExterno: `  ${codigo}  ` });
      const detalle = await pedir('GET', `/api/repuestos/${a.id}`, R.token);
      assert.strictEqual(detalle.cuerpo.codigo_externo, codigo, 'Sin espacios');

      const repetido = await pedir('POST', '/api/repuestos', R.token, { nombre: `Otro ${suf}`, codigo_externo: codigo.toLowerCase() });
      assert.deepStrictEqual([repetido.status, repetido.cuerpo.codigo], [409, 'CODIGO_DUPLICADO'], JSON.stringify(repetido.cuerpo));
      const largo = await pedir('POST', '/api/repuestos', R.token, { nombre: `Largo ${suf}`, codigo_externo: 'x'.repeat(41) });
      assert.deepStrictEqual([largo.status, largo.cuerpo.codigo], [422, 'DATOS_INVALIDOS']);

      const b = await crearRepuesto();
      const editado = await pedir('PUT', `/api/repuestos/${b.id}`, R.token, { codigo_externo: `00${codigo}` });
      assert.strictEqual(editado.status, 200, JSON.stringify(editado.cuerpo));
      assert.strictEqual(editado.cuerpo.codigo_externo, `00${codigo}`, 'Con los ceros adelante');
      const choca = await pedir('PUT', `/api/repuestos/${b.id}`, R.token, { codigo_externo: ` ${codigo.toUpperCase()} ` });
      assert.deepStrictEqual([choca.status, choca.cuerpo.codigo], [409, 'CODIGO_DUPLICADO']);
      const mismo = await pedir('PUT', `/api/repuestos/${a.id}`, R.token, { codigo_externo: codigo });
      assert.strictEqual(mismo.status, 200, 'El propio no choca');
      const borrar = await pedir('PUT', `/api/repuestos/${b.id}`, R.token, { codigo_externo: '' });
      assert.strictEqual(borrar.cuerpo.codigo_externo, null);
      const sinCambio = await pedir('PUT', `/api/repuestos/${a.id}`, R.token, { nombre: `Renombrado SC ${suf}` });
      assert.strictEqual(sinCambio.cuerpo.codigo_externo, codigo, 'Sin mandarlo, no cambia');

      // El listado lo trae: la búsqueda del front lo mira
      const lista = await pedir('GET', '/api/repuestos', R.token);
      const fila = lista.cuerpo.find((x: any) => x.id === a.id);
      assert.strictEqual(fila.codigo_externo, codigo);
      assert.strictEqual(lista.cuerpo.find((x: any) => x.id === b.id).codigo_externo, null);
    });

    // =========================================================================
    // SC-13: la configuración de compras
    // =========================================================================
    await t.test('SC-13: Configuración de compras: permiso, email inválido y borrado', async () => {
      const sinPermiso = await pedir('PUT', '/api/configuracion/compras', R.token, { email: COMPRAS });
      assert.strictEqual(sinPermiso.status, 403);
      assert.strictEqual((await pedir('GET', '/api/configuracion/compras', R.token)).status, 403);

      const leer = await pedir('GET', '/api/configuracion/compras', A.token);
      // CO2b: los dos campos nuevos, como estén en esta base
      const remitentes = (await client.query('SELECT costos_remitentes FROM configuracion_sistema WHERE id = 1')).rows[0].costos_remitentes;
      const direccion_costos = process.env.ENTRADA_COSTOS_DIRECCION?.trim() || null;
      assert.deepStrictEqual(leer.cuerpo, { email: COMPRAS, correo_configurado: true, remitentes, direccion_costos });

      for (const email of ['sin-arroba', 'a@b', 123, `${'x'.repeat(140)}@ejemplo.com`]) {
        const r = await pedir('PUT', '/api/configuracion/compras', A.token, { email });
        assert.strictEqual(r.status, 422, `${email}: ${JSON.stringify(r.cuerpo)}`);
      }
      const extra = await pedir('PUT', '/api/configuracion/compras', A.token, { email: COMPRAS, otro: 1 });
      assert.strictEqual(extra.status, 422);

      const otro = `Otro_${suf}@Sistema.Test`;
      const cambio = await pedir('PUT', '/api/configuracion/compras', A.token, { email: ` ${otro} ` });
      assert.strictEqual(cambio.status, 200, JSON.stringify(cambio.cuerpo));
      assert.deepStrictEqual(cambio.cuerpo, { email: otro.toLowerCase(), correo_configurado: true, remitentes, direccion_costos });

      const borrado = await pedir('PUT', '/api/configuracion/compras', A.token, { email: '' });
      assert.deepStrictEqual(borrado.cuerpo, { email: null, correo_configurado: true, remitentes, direccion_costos });
      const intId = createdIntervencionIds[createdIntervencionIds.length - 1];
      const lista = await pedir('GET', `/api/intervenciones/${intId}/solicitudes`, R.token);
      assert.strictEqual(lista.cuerpo.habilitado, false, 'Borrado: apagada');

      const vuelve = await pedir('PUT', '/api/configuracion/compras', A.token, { email: COMPRAS });
      assert.strictEqual(vuelve.cuerpo.email, COMPRAS);
    });

    // =========================================================================
    // SC-14: un error en las solicitudes no frena los avisos
    // =========================================================================
    await t.test('SC-14: Un error en las solicitudes no frena los avisos del disparador', async () => {
      // Un aviso por mail que queda pendiente, y una solicitud pendiente
      await client.query(`UPDATE notificacion_canales SET activo = TRUE WHERE canal = 'EMAIL'`);
      await client.query(`UPDATE notificacion_reglas SET modo = 'SIEMPRE' WHERE tipo_evento = 'FALLA_REGISTRADA' AND canal = 'EMAIL'`);
      simularFallaEmail(true);
      let intId = 0;
      let sid = 0;
      try {
        intId = await crearIntervencion();
        const pid = await crearPedido(intId, { descripcion: 'Sello mecánico', cantidad: 1 });
        sid = (await solicitarOk(intId, { pedido_ids: [pid] })).id;
      } finally {
        simularFallaEmail(false);
      }
      const avisoDeA = async () =>
        (await client.query(
          `SELECT e.id, e.estado FROM notificacion_envios e JOIN notificaciones n ON n.id = e.notificacion_id
           WHERE n.intervencion_id = $1 AND n.usuario_id = $2 AND e.canal = 'EMAIL'`,
          [intId, A.id]
        )).rows[0];
      const aviso = await avisoDeA();
      assert.ok(aviso, 'Hay un aviso para el administrador');
      assert.strictEqual(aviso.estado, 'PENDIENTE');
      await client.query(`UPDATE notificacion_envios SET proximo_intento_en = NOW() - INTERVAL '1 minute' WHERE id = $1`, [aviso.id]);
      await aPendienteYa(sid);

      // Las solicitudes fallan por la base
      await client.query(
        `CREATE OR REPLACE FUNCTION ${FUNCION_FALLA}() RETURNS trigger AS $$
         BEGIN RAISE EXCEPTION 'Fallo forzado en la solicitud de compra'; END; $$ LANGUAGE plpgsql`
      );
      await client.query(`DROP TRIGGER IF EXISTS ${TRIGGER_FALLA} ON solicitudes_compra`);
      await client.query(
        `CREATE TRIGGER ${TRIGGER_FALLA} BEFORE UPDATE ON solicitudes_compra FOR EACH ROW EXECUTE FUNCTION ${FUNCION_FALLA}()`
      );
      triggerCreado = true;
      try {
        await disparador('sc14');
      } finally {
        await client.query(`DROP TRIGGER IF EXISTS ${TRIGGER_FALLA} ON solicitudes_compra`);
        await client.query(`DROP FUNCTION IF EXISTS ${FUNCION_FALLA}()`);
        triggerCreado = false;
      }
      assert.strictEqual((await avisoDeA()).estado, 'ENVIADO', 'El aviso salió igual');
      assert.strictEqual((await solicitudFila(sid)).estado_envio, 'PENDIENTE', 'La solicitud quedó como estaba');
    });

    // =========================================================================
    // SC-15: cuándo se reenvía
    // =========================================================================
    await t.test('SC-15: Reenviar con la intervención finalizada sí; cancelada, con todo cancelado o eliminada, no', async () => {
      // Finalizada: sí
      const intFin = await crearIntervencion();
      const pFin = await crearPedido(intFin, { descripcion: 'Cadena de transmisión', cantidad: 1 });
      const sFin = await solicitarOk(intFin, { pedido_ids: [pFin] });
      const rec = await pedir('POST', `/api/intervenciones/${intFin}/pedidos/${pFin}/recibir`, R.token, {});
      assert.strictEqual(rec.status, 200, JSON.stringify(rec.cuerpo));
      const fin = await pedir('POST', `/api/intervenciones/${intFin}/finalizar`, R.token, {
        estado_esperado: 'EN_PROCESO', trabajo_realizado: 'Cambio de cadena', ejecucion: 'INTERNA',
      });
      assert.strictEqual(fin.status, 200, JSON.stringify(fin.cuerpo));
      const listaFin = await pedir('GET', `/api/intervenciones/${intFin}/solicitudes`, R.token);
      assert.strictEqual(listaFin.cuerpo.solicitudes[0].puede_reenviar, true);
      assert.strictEqual(listaFin.cuerpo.puede_solicitar, false, 'Finalizada: no se piden cosas nuevas');
      await atrasarEnvio(sFin.id); // 8.2: pasados los 15 minutos
      const okFin = await reenviar(intFin, sFin.id);
      assert.strictEqual(okFin.status, 200, JSON.stringify(okFin.cuerpo));

      // Con todos sus pedidos cancelados: 409
      const intCan = await crearIntervencion();
      const pCan = await crearPedido(intCan, { descripcion: 'Polea', cantidad: 1 });
      const sCan = await solicitarOk(intCan, { pedido_ids: [pCan] });
      await cancelarPedido(intCan, pCan);
      const rCan = await reenviar(intCan, sCan.id);
      assert.deepStrictEqual([rCan.status, rCan.cuerpo.codigo], [409, 'SOLICITUD_CANCELADA'], JSON.stringify(rCan.cuerpo));
      const listaCan = await pedir('GET', `/api/intervenciones/${intCan}/solicitudes`, R.token);
      assert.deepStrictEqual(
        [listaCan.cuerpo.solicitudes[0].cancelada, listaCan.cuerpo.solicitudes[0].puede_reenviar],
        [true, false]
      );

      // Intervención cancelada: 409
      const intIc = await crearIntervencion();
      const pIc = await crearPedido(intIc, { descripcion: 'Motor de arranque', cantidad: 1 });
      const sIc = await solicitarOk(intIc, { pedido_ids: [pIc] });
      const canc = await pedir('POST', `/api/intervenciones/${intIc}/cancelar`, R.token, {
        estado_esperado: 'EN_PROCESO', motivo: 'Se descartó la reparación',
      });
      assert.strictEqual(canc.status, 200, JSON.stringify(canc.cuerpo));
      const rIc = await reenviar(intIc, sIc.id);
      assert.deepStrictEqual([rIc.status, rIc.cuerpo.codigo], [409, 'SOLICITUD_CANCELADA']);
      assert.strictEqual((await pedir('GET', `/api/intervenciones/${intIc}/solicitudes`, R.token)).cuerpo.solicitudes[0].puede_reenviar, false);

      // Eliminada: 404, como el resto de la API
      const intEl = await crearIntervencion();
      const pEl = await crearPedido(intEl, { descripcion: 'Rodamiento lineal', cantidad: 1 });
      const sEl = await solicitarOk(intEl, { pedido_ids: [pEl] });
      await client.query(
        `UPDATE intervenciones SET eliminado_en = NOW(), eliminado_por_usuario_id = $1, motivo_eliminacion = 'Prueba SC-15' WHERE id = $2`,
        [A.id, intEl]
      );
      const rEl = await reenviar(intEl, sEl.id);
      assert.deepStrictEqual([rEl.status, rEl.cuerpo.codigo], [404, 'INTERVENCION_NO_ENCONTRADA']);

      // Sin permiso: 403; de otra intervención: 404
      assert.strictEqual((await reenviar(intFin, sFin.id, C.token)).status, 403);
      const ajena = await reenviar(intCan, sFin.id);
      assert.deepStrictEqual([ajena.status, ajena.cuerpo.codigo], [404, 'SOLICITUD_NO_ENCONTRADA']);
    });

    // =========================================================================
    // SC-16: el disparador no manda las canceladas
    // =========================================================================
    await t.test('SC-16: El disparador no manda una cancelada antes de enviarse: pasa a ERROR', async () => {
      const crearPendiente = async (descripcion: string) => {
        const intId = await crearIntervencion();
        const pid = await crearPedido(intId, { descripcion, cantidad: 1 });
        simularFallaEmail(true);
        try {
          const s = await solicitarOk(intId, { pedido_ids: [pid] });
          assert.strictEqual(s.estado_envio, 'PENDIENTE');
          return { intId, pid, sid: s.id as number };
        } finally {
          simularFallaEmail(false);
        }
      };
      // Con todos sus pedidos cancelados
      const a = await crearPendiente('Manguera hidráulica');
      await cancelarPedido(a.intId, a.pid);
      // Con la intervención cancelada
      const b = await crearPendiente('Válvula');
      const canc = await pedir('POST', `/api/intervenciones/${b.intId}/cancelar`, R.token, {
        estado_esperado: 'EN_PROCESO', motivo: 'Se descartó la reparación',
      });
      assert.strictEqual(canc.status, 200, JSON.stringify(canc.cuerpo));
      // Con la intervención eliminada
      const c = await crearPendiente('Rodamiento cónico');
      await client.query(
        `UPDATE intervenciones SET eliminado_en = NOW(), eliminado_por_usuario_id = $1, motivo_eliminacion = 'Prueba SC-16' WHERE id = $2`,
        [A.id, c.intId]
      );
      for (const x of [a, b, c]) await aPendienteYa(x.sid);

      limpiarMensajesSimulados();
      await disparador('sc16');
      for (const x of [a, b, c]) {
        const fila = await solicitudFila(x.sid);
        assert.deepStrictEqual([fila.estado_envio, fila.ultimo_error], ['ERROR', 'Cancelada antes de enviarse'], `Solicitud ${x.sid}`);
      }
      // La de SC-14 sigue pendiente y el disparador la manda: acá solo cuentan estas tres
      const asuntos = [a, b, c].map((x) => `Requerimiento de materiales N.º ${x.sid} — `);
      assert.strictEqual(
        mailsACompras().filter((m) => asuntos.some((s) => m.asunto.startsWith(s))).length,
        0,
        'No se mandó ninguna'
      );
      const lista = await pedir('GET', `/api/intervenciones/${a.intId}/solicitudes`, R.token);
      assert.strictEqual(lista.cuerpo.solicitudes[0].puede_reenviar, false, 'En la pantalla no se ofrece Reenviar');
    });

    // =========================================================================
    // SC-17: /publica dice si la función está prendida, sin el email
    // =========================================================================
    await t.test('SC-17: compras_habilitado es true con el email y false sin él, y /publica nunca devuelve el email', async () => {
      const publica = () => pedir('GET', '/api/configuracion/publica', null);
      const claves = ['actualizado_en', 'archivos_habilitados', 'compras_habilitado', 'nombre_empresa', 'nombre_sistema', 'tiene_logo'];
      try {
        await ponerCompras(COMPRAS);
        const con = await publica();
        assert.strictEqual(con.status, 200, JSON.stringify(con.cuerpo));
        assert.strictEqual(con.cuerpo.compras_habilitado, true);
        assert.deepStrictEqual(Object.keys(con.cuerpo).sort(), claves);
        assert.ok(!con.bytes.toString('utf-8').toLowerCase().includes(COMPRAS.toLowerCase()), 'Sin el email');

        await ponerCompras(null);
        const sin = await publica();
        assert.strictEqual(sin.status, 200, JSON.stringify(sin.cuerpo));
        assert.strictEqual(sin.cuerpo.compras_habilitado, false);
        assert.deepStrictEqual(Object.keys(sin.cuerpo).sort(), claves);
      } finally {
        await ponerCompras(COMPRAS);
      }
    });

    // =========================================================================
    // SC-18: reenviar sin duplicar
    // =========================================================================
    await t.test('SC-18: Reenviar antes de 15 minutos, 409; después, con la marca en asunto, texto y HTML, y el mismo número y CSV', async () => {
      const intId = await crearIntervencion();
      const pid = await crearPedido(intId, { descripcion: 'Rodamiento SC18', cantidad: 2 });
      limpiarMensajesSimulados();
      const s = await solicitarOk(intId, { pedido_ids: [pid] });
      const [original] = mailsACompras();
      const guardada = await solicitudFila(s.id);

      // Recién enviada: 409 con desde cuándo se puede, y no sale nada
      limpiarMensajesSimulados();
      const pronto = await reenviar(intId, s.id);
      assert.deepStrictEqual([pronto.status, pronto.cuerpo.codigo], [409, 'ENVIO_RECIENTE'], JSON.stringify(pronto.cuerpo));
      const disponible = new Date(pronto.cuerpo.disponible_en).getTime();
      assert.ok(
        Math.abs(disponible - (new Date(guardada.enviado_en).getTime() + 15 * 60 * 1000)) < 1000,
        `disponible_en, 15 minutos después del envío: ${pronto.cuerpo.disponible_en}`
      );
      assert.strictEqual(mailsACompras().length, 0, 'No sale nada');
      assert.deepStrictEqual(await solicitudFila(s.id), guardada, 'No cambia nada');

      // A los 14 minutos, todavía no
      await client.query(`UPDATE solicitudes_compra SET enviado_en = NOW() - INTERVAL '14 minutes' WHERE id = $1`, [s.id]);
      const catorce = await reenviar(intId, s.id);
      assert.deepStrictEqual([catorce.status, catorce.cuerpo.codigo], [409, 'ENVIO_RECIENTE']);
      assert.strictEqual(mailsACompras().length, 0);

      // Pasados los 15: sale, con la marca
      await atrasarEnvio(s.id);
      const antes = await solicitudFila(s.id);
      const r = await reenviar(intId, s.id);
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      assert.deepStrictEqual([r.cuerpo.id, r.cuerpo.estado_envio, r.cuerpo.enviado_ahora], [s.id, 'ENVIADO', true]);
      const mails = mailsACompras();
      assert.strictEqual(mails.length, 1);
      const m = mails[0];
      const aviso = avisoReenvio(s.id);
      assert.ok(m.asunto.startsWith('[Reenvío] '));
      assert.strictEqual(m.asunto, `[Reenvío] ${original.asunto}`);
      assert.ok(m.texto.startsWith(aviso), m.texto);
      assert.strictEqual(m.texto, `${aviso}\n\n${original.texto}`);
      assert.ok(m.html.startsWith(`<p><strong>${aviso}</strong></p>`), m.html);
      assert.strictEqual(m.html, `<p><strong>${aviso}</strong></p>${original.html}`);
      assert.ok(original.asunto.includes(`N.º ${s.id} `), 'El mismo número');
      assert.strictEqual(m.adjuntos![0].nombre, original.adjuntos![0].nombre);
      assert.ok(Buffer.from(m.adjuntos![0].contenido).equals(Buffer.from(original.adjuntos![0].contenido)), 'El mismo CSV');
      assert.deepStrictEqual([m.para, m.responderA], [original.para, original.responderA]);

      // Lo guardado no cambia: solo la hora del último envío
      const despues = await solicitudFila(s.id);
      assert.deepStrictEqual(
        [despues.asunto, despues.texto, despues.html, despues.csv, despues.estado_envio],
        [guardada.asunto, guardada.texto, guardada.html, guardada.csv, 'ENVIADO']
      );
      assert.ok(new Date(despues.enviado_en).getTime() > new Date(antes.enviado_en).getTime(), 'Actualiza enviado_en');

      // Y vuelve a esperar 15 minutos
      const otraVez = await reenviar(intId, s.id);
      assert.deepStrictEqual([otraVez.status, otraVez.cuerpo.codigo], [409, 'ENVIO_RECIENTE']);
    });

    // =========================================================================
    // SC-19: "Intentar ahora" en una que no salió
    // =========================================================================
    await t.test('SC-19: Intentar ahora en PENDIENTE y en ERROR: sin espera y sin la marca', async () => {
      const crearSinSalir = async (descripcion: string) => {
        const intId = await crearIntervencion();
        const pid = await crearPedido(intId, { descripcion, cantidad: 1 });
        simularFallaEmail(true);
        try {
          const s = await solicitarOk(intId, { pedido_ids: [pid] });
          assert.strictEqual(s.estado_envio, 'PENDIENTE');
          return { intId, sid: s.id as number };
        } finally {
          simularFallaEmail(false);
        }
      };
      const pendiente = await crearSinSalir('Filtro SC19');
      const conError = await crearSinSalir('Correa SC19');
      await client.query(
        `UPDATE solicitudes_compra SET estado_envio = 'ERROR', intentos = 5, proximo_intento_en = NULL WHERE id = $1`,
        [conError.sid]
      );

      for (const [estado, x] of [['PENDIENTE', pendiente], ['ERROR', conError]] as const) {
        const guardada = await solicitudFila(x.sid);
        assert.strictEqual(guardada.estado_envio, estado);
        if (estado === 'PENDIENTE') {
          assert.ok(new Date(guardada.proximo_intento_en).getTime() > Date.now(), 'El próximo intento todavía no llegó');
        }
        limpiarMensajesSimulados();
        const r = await reenviar(x.intId, x.sid);
        assert.strictEqual(r.status, 200, `${estado}: ${JSON.stringify(r.cuerpo)}`);
        assert.deepStrictEqual([r.cuerpo.estado_envio, r.cuerpo.enviado_ahora], ['ENVIADO', true], estado);
        const mails = mailsACompras();
        assert.strictEqual(mails.length, 1, estado);
        assert.ok(!mails[0].asunto.startsWith('[Reenvío]'), `${estado}: sin la marca`);
        assert.deepStrictEqual([mails[0].asunto, mails[0].texto, mails[0].html], [guardada.asunto, guardada.texto, guardada.html], estado);
      }
    });

    // =========================================================================
    // SC-20: usos sin requerimiento
    // =========================================================================
    await t.test('SC-20: Uso sin requerimiento: sin motivo, 422; cada motivo anda; OTRO sin observación, 422; finalizada y función apagada, como hoy', async () => {
      await ponerCompras(COMPRAS);
      const rep = await crearRepuesto();
      const intId = await crearIntervencion();
      const usar = (body: Record<string, unknown>, int = intId, token = R.token) =>
        pedir('POST', `/api/intervenciones/${int}/repuestos`, token, { repuesto_id: rep.id, cantidad: 1, ...body });
      const usos = async (int: number) =>
        Number((await client.query('SELECT count(*)::int AS n FROM intervencion_repuestos WHERE intervencion_id = $1', [int])).rows[0].n);

      // Con la función prendida y la intervención abierta, el motivo es obligatorio
      const sinMotivo = await usar({});
      assert.deepStrictEqual(
        [sinMotivo.status, sinMotivo.cuerpo.codigo, sinMotivo.cuerpo.campo],
        [422, 'MOTIVO_SIN_PEDIDO_REQUERIDO', 'motivo_sin_pedido'],
        JSON.stringify(sinMotivo.cuerpo)
      );
      for (const [caso, body] of [
        ['motivo que no existe', { motivo_sin_pedido: 'CUALQUIERA' }],
        ['motivo que no es texto', { motivo_sin_pedido: true }],
        ['OTRO sin observación', { motivo_sin_pedido: 'OTRO' }],
        ['OTRO con la observación en blanco', { motivo_sin_pedido: 'OTRO', observacion: '   ' }],
      ] as const) {
        const r = await usar(body);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [422, 'DATOS_INVALIDOS'], `${caso}: ${JSON.stringify(r.cuerpo)}`);
      }
      assert.strictEqual(await usos(intId), 0, 'No se cargó nada');

      for (const [motivo, observacion] of [
        ['YA_DISPONIBLE', null],
        ['COMPRA_URGENTE', null],
        ['OTRO', 'Lo prestó otra planta'],
      ] as const) {
        const r = await usar({ motivo_sin_pedido: motivo, ...(observacion ? { observacion } : {}) });
        assert.strictEqual(r.status, 201, `${motivo}: ${JSON.stringify(r.cuerpo)}`);
        assert.strictEqual(r.cuerpo.motivo_sin_pedido, motivo);
      }
      // Lo que se carga al recibir no lleva motivo
      const pid = await crearPedido(intId, { repuesto_id: rep.id, cantidad: 1 });
      const rec = await pedir('POST', `/api/intervenciones/${intId}/pedidos/${pid}/recibir`, R.token, { usar: { cantidad: 1 } });
      assert.strictEqual(rec.status, 200, JSON.stringify(rec.cuerpo));
      const lista = await pedir('GET', `/api/intervenciones/${intId}/repuestos`, R.token);
      assert.strictEqual(lista.status, 200, JSON.stringify(lista.cuerpo));
      assert.deepStrictEqual(
        lista.cuerpo.consumos.map((x: any) => [x.id === rec.cuerpo.consumo_id, x.motivo_sin_pedido, x.observacion]),
        [
          [false, 'YA_DISPONIBLE', null],
          [false, 'COMPRA_URGENTE', null],
          [false, 'OTRO', 'Lo prestó otra planta'],
          [true, null, `Pedido N.º ${pid}`],
        ],
        'El GET devuelve el motivo'
      );

      // En una finalizada no se pide: la corrección lleva su motivo, como hoy
      const fin = await crearIntervencion();
      const finalizada = await pedir('POST', `/api/intervenciones/${fin}/finalizar`, R.token, {
        estado_esperado: 'EN_PROCESO', trabajo_realizado: 'Arreglo SC-20', ejecucion: 'INTERNA',
      });
      assert.strictEqual(finalizada.status, 200, JSON.stringify(finalizada.cuerpo));
      const enFin = await usar({ motivo: 'Faltó cargarlo' }, fin, A.token);
      assert.strictEqual(enFin.status, 201, JSON.stringify(enFin.cuerpo));
      assert.strictEqual(enFin.cuerpo.motivo_sin_pedido, null);

      // Con la función apagada, como hoy: sin motivo anda, y si viene se guarda
      try {
        await ponerCompras(null);
        const apagada = await crearIntervencion();
        const comoHoy = await usar({}, apagada);
        assert.strictEqual(comoHoy.status, 201, JSON.stringify(comoHoy.cuerpo));
        assert.strictEqual(comoHoy.cuerpo.motivo_sin_pedido, null);
        const conMotivo = await usar({ motivo_sin_pedido: 'COMPRA_URGENTE' }, apagada);
        assert.strictEqual(conMotivo.status, 201, JSON.stringify(conMotivo.cuerpo));
        assert.strictEqual(conMotivo.cuerpo.motivo_sin_pedido, 'COMPRA_URGENTE');
        const malo = await usar({ motivo_sin_pedido: 'CUALQUIERA' }, apagada);
        assert.deepStrictEqual([malo.status, malo.cuerpo.codigo], [422, 'DATOS_INVALIDOS']);
      } finally {
        await ponerCompras(COMPRAS);
      }
    });

    // =========================================================================
    // SC-21 y SC-22 (8.4): un repuesto previsto no se cuenta dos veces
    // =========================================================================
    /** Una preventiva en proceso con sus tareas y previstos, como la genera un plan. */
    async function crearPreventiva(tareasDef: Array<{ accion: string; hecha: boolean; previstos: Array<{ repuestoId: number; cantidad: number }> }>) {
      const tipoPreventivo = Number((await client.query(`SELECT id FROM tipos_intervencion WHERE codigo = 'PREVENTIVO'`)).rows[0].id);
      const planId = Number((await client.query(
        'INSERT INTO planes_mantenimiento (maquina_id, nombre, creado_por_usuario_id) VALUES ($1, $2, $3) RETURNING id',
        [mId, `Plan SC ${tareasDef[0].accion} ${suf}`, A.id]
      )).rows[0].id);
      const intId = Number((await client.query(
        `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado, plan_mantenimiento_id)
         VALUES ($1, $2, $3, 'Preventivo SC', 'PENDIENTE', $4) RETURNING id`,
        [mId, tipoPreventivo, A.id, planId]
      )).rows[0].id);
      createdIntervencionIds.push(intId);
      const ini = await pedir('POST', `/api/intervenciones/${intId}/iniciar`, R.token, { estado_esperado: 'PENDIENTE' });
      assert.strictEqual(ini.status, 200, JSON.stringify(ini.cuerpo));
      const tareas: Array<{ id: number; previstoIds: number[] }> = [];
      for (const [i, def] of tareasDef.entries()) {
        const planTarea = Number((await client.query(
          `INSERT INTO plan_tareas (plan_id, orden, accion, frecuencia_valor, frecuencia_unidad, primera_fecha)
           VALUES ($1, $2, $3, 1, 'MESES', hoy_instalacion()) RETURNING id`,
          [planId, i + 1, def.accion]
        )).rows[0].id);
        const tareaId = Number((await client.query(
          `INSERT INTO intervencion_tareas (intervencion_id, plan_tarea_id, orden, accion, fecha_programada, hecha, hecha_por_usuario_id, hecha_en)
           VALUES ($1, $2, $3, $4, hoy_instalacion(), $5, CASE WHEN $5 THEN $6::bigint END, CASE WHEN $5 THEN NOW() END) RETURNING id`,
          [intId, planTarea, i + 1, def.accion, def.hecha, A.id]
        )).rows[0].id);
        const previstoIds: number[] = [];
        for (const [orden, p] of def.previstos.entries()) {
          previstoIds.push(Number((await client.query(
            'INSERT INTO intervencion_tarea_repuestos (intervencion_tarea_id, repuesto_id, cantidad_prevista, orden) VALUES ($1, $2, $3, $4) RETURNING id',
            [tareaId, p.repuestoId, p.cantidad, orden + 1]
          )).rows[0].id));
        }
        tareas.push({ id: tareaId, previstoIds });
      }
      return { intId, tareas };
    }
    const recibir = (intId: number, pid: number, body: unknown) =>
      pedir('POST', `/api/intervenciones/${intId}/pedidos/${pid}/recibir`, R.token, body);
    /** Los usos vigentes, los egresos de stock y el costo en repuestos de un repuesto en una intervención. */
    const cuentas = async (intId: number, repuestoId: number) =>
      (await client.query(
        `SELECT
           (SELECT count(*)::int FROM intervencion_repuestos WHERE intervencion_id = $1 AND repuesto_id = $2 AND anulado_en IS NULL) AS usos,
           (SELECT count(*)::int FROM movimientos_stock WHERE intervencion_id = $1 AND repuesto_id = $2 AND tipo = 'EGRESO') AS egresos,
           (SELECT costo_repuestos::float FROM intervenciones WHERE id = $1) AS costo`,
        [intId, repuestoId]
      )).rows[0];

    await t.test('SC-21: Previsto pedido, recibido y tarea marcada: un solo uso, un egreso y el costo una vez; usar con el previsto pendiente, 422', async () => {
      // Con la función apagada y prendida: la 8.4 vale en las dos
      for (const email of [null, COMPRAS]) {
        await ponerCompras(email);
        const rep = await crearRepuesto({ llevaStock: true, stock: 5 }); // a $100
        const accion = `Cambiar rodamiento SC21 ${email ? 'con' : 'sin'} compras`;
        const { intId, tareas } = await crearPreventiva([{ accion, hecha: false, previstos: [{ repuestoId: rep.id, cantidad: 2 }] }]);
        const pid = await crearPedido(intId, { repuesto_id: rep.id, cantidad: 2 });

        // Recibir y usar en la intervención
        const conUsar = await recibir(intId, pid, { ingresar_stock: true, usar: { cantidad: 2 } });
        if (conUsar.status === 422) {
          // No se recibió nada: el pedido sigue abierto y sin movimientos
          const [p] = (await pedidosFila(intId)).filter((x) => x.id === pid);
          assert.deepStrictEqual([p.estado, p.movimiento_id, p.consumo_id], ['PENDIENTE', null, null], 'No se recibe nada');
          const sinUsar = await recibir(intId, pid, { ingresar_stock: true });
          assert.strictEqual(sinUsar.status, 200, JSON.stringify(sinUsar.cuerpo));
        }
        // Marcar la tarea con su previsto
        const marca = await pedir('PATCH', `/api/intervenciones/${intId}/tareas/${tareas[0].id}`, R.token, {
          hecha: true, repuestos: [{ id: tareas[0].previstoIds[0], cantidad: 2 }],
        });
        assert.strictEqual(marca.status, 200, JSON.stringify(marca.cuerpo));

        assert.deepStrictEqual(await cuentas(intId, rep.id), { usos: 1, egresos: 1, costo: 200 }, `Un solo uso (${accion})`);
        assert.deepStrictEqual([conUsar.status, conUsar.cuerpo.codigo], [422, 'REPUESTO_PREVISTO'], JSON.stringify(conUsar.cuerpo));
        assert.ok(String(conUsar.cuerpo.error).includes(`«${accion}»`), 'El error dice la tarea');
        assert.strictEqual(conUsar.cuerpo.tarea, accion);
        const stock = Number((await client.query('SELECT cantidad_disponible FROM repuestos WHERE id = $1', [rep.id])).rows[0].cantidad_disponible);
        assert.strictEqual(stock, 5, 'Entran 2 y salen 2');
      }
    });

    await t.test('SC-22: El mismo repuesto con su tarea ya hecha, o en una correctiva: usar funciona como hoy', async () => {
      const rep = await crearRepuesto({ llevaStock: true, stock: 5 });
      // Previsto en una tarea ya hecha
      const { intId } = await crearPreventiva([{ accion: 'Engrase SC22', hecha: true, previstos: [{ repuestoId: rep.id, cantidad: 2 }] }]);
      const pid = await crearPedido(intId, { repuesto_id: rep.id, cantidad: 2 });
      const r1 = await recibir(intId, pid, { ingresar_stock: true, usar: { cantidad: 2 } });
      assert.strictEqual(r1.status, 200, JSON.stringify(r1.cuerpo));
      assert.ok(r1.cuerpo.consumo_id, 'Con el uso');
      assert.deepStrictEqual(await cuentas(intId, rep.id), { usos: 1, egresos: 1, costo: 200 });

      // En una correctiva, aunque esté previsto sin hacer en otra intervención
      await crearPreventiva([{ accion: 'Revisión SC22', hecha: false, previstos: [{ repuestoId: rep.id, cantidad: 1 }] }]);
      const corr = await crearIntervencion();
      const pid2 = await crearPedido(corr, { repuesto_id: rep.id, cantidad: 1 });
      const r2 = await recibir(corr, pid2, { ingresar_stock: true, usar: { cantidad: 1 } });
      assert.strictEqual(r2.status, 200, JSON.stringify(r2.cuerpo));
      assert.deepStrictEqual(await cuentas(corr, rep.id), { usos: 1, egresos: 1, costo: 100 });
    });
  } finally {
    client = await clienteSano(client);
    try {
      simularFallaEmail(false);
      if (triggerCreado) {
        await client.query(`DROP TRIGGER IF EXISTS ${TRIGGER_FALLA} ON solicitudes_compra`);
        await client.query(`DROP FUNCTION IF EXISTS ${FUNCION_FALLA}()`);
      }
      // La configuración, como estaba
      await client.query(
        `UPDATE configuracion_sistema
         SET compras_email = $1, actualizado_en = $2, vencimientos_revisados_el = $3::date, rutinas_revisadas_el = $4::date
         WHERE id = 1`,
        [inicio.compras_email, inicio.config_actualizado_en, inicio.vencimientos_el, inicio.rutinas_el]
      );
      if (inicio.canal) {
        await client.query(
          `UPDATE notificacion_canales SET activo = $1, actualizado_en = $2, actualizado_por_usuario_id = $3 WHERE canal = 'EMAIL'`,
          [inicio.canal.activo, inicio.canal.actualizado_en, inicio.canal.actualizado_por_usuario_id]
        );
      }
      if (inicio.regla) {
        await client.query(
          `UPDATE notificacion_reglas SET modo = $1, actualizado_en = $2, actualizado_por_usuario_id = $3
           WHERE tipo_evento = 'FALLA_REGISTRADA' AND canal = 'EMAIL'`,
          [inicio.regla.modo, inicio.regla.actualizado_en, inicio.regla.actualizado_por_usuario_id]
        );
      }

      // Los datos: los pedidos primero (apuntan a las solicitudes y a los usos)
      if (createdIntervencionIds.length > 0) {
        await client.query('DELETE FROM pedidos_repuesto WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM solicitudes_compra WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query(
          'DELETE FROM intervencion_tarea_repuestos WHERE intervencion_tarea_id IN (SELECT id FROM intervencion_tareas WHERE intervencion_id = ANY($1))',
          [createdIntervencionIds]
        );
        await client.query('DELETE FROM intervencion_tareas WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM intervencion_repuestos WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
      }
      if (createdRepuestoIds.length > 0) {
        await client.query('DELETE FROM pedidos_repuesto WHERE repuesto_id = ANY($1)', [createdRepuestoIds]);
        await client.query('DELETE FROM intervencion_repuestos WHERE repuesto_id = ANY($1)', [createdRepuestoIds]);
        await client.query('DELETE FROM movimientos_stock WHERE repuesto_id = ANY($1)', [createdRepuestoIds]);
        await client.query('DELETE FROM repuesto_costos WHERE repuesto_id = ANY($1)', [createdRepuestoIds]);
        await client.query('DELETE FROM repuestos WHERE id = ANY($1)', [createdRepuestoIds]);
      }
      if (createdProveedorIds.length > 0) {
        await client.query('DELETE FROM proveedores WHERE id = ANY($1)', [createdProveedorIds]);
      }
      if (createdIntervencionIds.length > 0) {
        await client.query('DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE intervencion_id = ANY($1))', [createdIntervencionIds]);
        await client.query('DELETE FROM notificaciones WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM intervencion_auditoria WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM intervencion_costos WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM movimientos_stock WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM intervencion_periodos_detencion WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM historial_estados_intervencion WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM historial_estados_maquina WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM intervenciones WHERE id = ANY($1)', [createdIntervencionIds]);
      }
      if (createdMaquinaIds.length > 0) {
        await client.query(
          `DELETE FROM avisos_vencimiento WHERE plan_tarea_id IN (
             SELECT t.id FROM plan_tareas t JOIN planes_mantenimiento p ON p.id = t.plan_id WHERE p.maquina_id = ANY($1))`,
          [createdMaquinaIds]
        );
        await client.query(
          'DELETE FROM plan_tareas WHERE plan_id IN (SELECT id FROM planes_mantenimiento WHERE maquina_id = ANY($1))',
          [createdMaquinaIds]
        );
        await client.query('DELETE FROM planes_mantenimiento WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE maquina_id = ANY($1))', [createdMaquinaIds]);
        await client.query('DELETE FROM notificaciones WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM intervencion_periodos_detencion WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM historial_estados_maquina WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM maquinas WHERE id = ANY($1)', [createdMaquinaIds]);
      }
      if (createdUsuarioIds.length > 0) {
        await client.query(
          'DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE usuario_id = ANY($1) OR generada_por_usuario_id = ANY($1))',
          [createdUsuarioIds]
        );
        await client.query('DELETE FROM notificaciones WHERE usuario_id = ANY($1) OR generada_por_usuario_id = ANY($1)', [createdUsuarioIds]);
        await client.query('DELETE FROM usuario_sector WHERE usuario_id = ANY($1)', [createdUsuarioIds]);
        await client.query(
          'DELETE FROM auditoria_permisos WHERE sobre_usuario_id = ANY($1) OR realizado_por_usuario_id = ANY($1)',
          [createdUsuarioIds]
        );
        await client.query('DELETE FROM usuario_permiso WHERE usuario_id = ANY($1)', [createdUsuarioIds]);
        await client.query('DELETE FROM usuarios WHERE id = ANY($1)', [createdUsuarioIds]);
      }
      if (createdSectorIds.length > 0) {
        await client.query('DELETE FROM sectores WHERE id = ANY($1)', [createdSectorIds]);
      }
      if (createdPlantaIds.length > 0) {
        await client.query('DELETE FROM plantas WHERE id = ANY($1)', [createdPlantaIds]);
      }
    } finally {
      client.release();
    }
  }
});
