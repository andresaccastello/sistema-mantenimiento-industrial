// Las pruebas nunca mandan un mail de verdad
process.env.EMAIL_TRANSPORTE = 'simulado';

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
  console.error(' BLOQUEO DE SEGURIDAD (ENTRADA COSTOS TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

// Las variables de la entrada, propias de esta prueba
const SECRETO = 'secreto-de-prueba-de-mas-de-32-caracteres';
process.env.ENTRADA_COSTOS_SECRETO = SECRETO;
process.env.ENTRADA_COSTOS_DIRECCION = 'costos@sistema.test';

interface Respuesta {
  status: number;
  cuerpo: any;
}
async function leer(r: Response): Promise<Respuesta> {
  const texto = await r.text();
  try {
    return { status: r.status, cuerpo: JSON.parse(texto) };
  } catch {
    return { status: r.status, cuerpo: texto };
  }
}
async function pedir(method: string, path: string, token: string, body?: unknown): Promise<Respuesta> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return leer(await app.request(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }));
}

type Fila = Partial<Record<ColumnaCostos, string>>;
/** Un CSV de costos en Windows-1252, con CRLF. */
const csv = (filas: Fila[]) =>
  aWindows1252([COLUMNAS_COSTOS.join(';'), ...filas.map((f) => COLUMNAS_COSTOS.map((k) => f[k] ?? '').join(';'))].join('\r\n') + '\r\n');

test('Etapa CO2b — Los costos entran por mail, del lado de la API (BUZ-01 a BUZ-07)', async (t) => {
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
    'SELECT compras_email, costos_remitentes, actualizado_en FROM configuracion_sistema WHERE id = 1'
  )).rows[0];

  try {
    const COMPRAS = `compras_${suf}@sistema.test`;
    const OTRO = `otro_${suf}@sistema.test`;
    const poner = (email: string | null, remitentes: string[] = [OTRO]) =>
      client.query('UPDATE configuracion_sistema SET compras_email = $1, costos_remitentes = $2 WHERE id = 1', [email, remitentes]);
    await poner(COMPRAS);

    const passHash = await bcrypt.hash('pass123', 10);
    const plId = Number((await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`BUZ_PL_${suf}`])).rows[0].id);
    createdPlantaIds.push(plId);
    const sId = Number((await client.query(
      'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`Sector BUZ ${suf}`, plId]
    )).rows[0].id);
    createdSectorIds.push(sId);
    const mId = Number((await client.query(
      'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id', [`BUZ-${suf}`, 'Máquina de prueba', sId]
    )).rows[0].id);
    createdMaquinaIds.push(mId);
    async function crearUsuario(clave: string, perfil: string) {
      const legajo = `BUZ_${clave}_${suf}`;
      const id = Number((await client.query(
        `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
         VALUES ($1, $2, 'Prueba', $3, (SELECT id FROM perfiles WHERE nombre = $4), TRUE, 1) RETURNING id`,
        [legajo, clave, passHash, perfil]
      )).rows[0].id);
      createdUsuarioIds.push(id);
      const token = await sign({ sub: String(id), legajo, sv: 1, exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET, 'HS256');
      return { id, legajo, token };
    }
    const A = await crearUsuario('Admin', 'ADMINISTRADOR');
    const R = await crearUsuario('Resp', 'RESPONSABLE_MANTENIMIENTO');
    const sistema = (await client.query('SELECT id::int AS id, legajo FROM usuarios WHERE es_sistema')).rows[0];

    async function crearIntervencion() {
      const r = await pedir('POST', '/api/intervenciones', A.token, { maquina_id: mId, descripcion: 'Falla prueba BUZ', detiene_maquina: false });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      createdIntervencionIds.push(Number(r.cuerpo.id));
      return Number(r.cuerpo.id);
    }
    const intMail = await crearIntervencion();
    const intMano = await crearIntervencion();
    const rep = await pedir('POST', '/api/repuestos', A.token, {
      codigo: `BUZ_${suf}`, nombre: `Rulemán ${suf}`, unidad: 'unidad', lleva_stock: false, costo_unitario: 100, codigo_externo: `ART${suf}`,
    });
    assert.strictEqual(rep.status, 201, JSON.stringify(rep.cuerpo));
    createdRepuestoIds.push(Number(rep.cuerpo.id));

    // Números de comprobante de esta corrida
    const N = Number(String(suf).slice(-7)) * 100;
    const factura = (numero: number, int: number): Fila[] => {
      const comun = { tipo: 'FC', letra: 'A', punto_venta: '3', numero: String(numero), fecha: '21/12/2026', proveedor_cuit: `30${String(suf).slice(-9)}`, proveedor_nombre: 'Bobinados Ejemplo', intervencion: String(int) };
      return [
        { ...comun, renglon: '1', articulo_codigo: `ART${suf}`, descripcion: 'Rulemán 6204', cantidad: '4', costo_unitario: '8500,00', costo_total: '34000,00' },
        { ...comun, renglon: '2', descripcion: 'Rebobinado de motor', cantidad: '1', costo_unitario: '21000,50', costo_total: '21000,50' },
      ];
    };
    const archivo = (clave: string) => `${clave}-${suf}.csv`;

    interface Entrada {
      bytes?: Uint8Array;
      nombre?: string;
      /** Nulo: sin el campo. */
      remitente?: string | null;
      messageId?: string;
      autorizacion?: string | null;
      sinArchivo?: boolean;
    }
    async function entrar(o: Entrada = {}): Promise<Respuesta> {
      const f = new FormData();
      if (!o.sinArchivo) f.append('archivo', new File([new Uint8Array(o.bytes ?? csv(factura(N + 90, intMail)))], o.nombre ?? archivo('no'), { type: 'application/octet-stream' }));
      if (o.remitente !== null) f.append('remitente', o.remitente ?? COMPRAS);
      f.append('message_id', o.messageId ?? `<${suf}@sistema.test>`);
      const autorizacion = o.autorizacion === undefined ? `Bearer ${SECRETO}` : o.autorizacion;
      return leer(await app.request('/api/costos-recibidos/entrada', {
        method: 'POST',
        headers: autorizacion === null ? {} : { Authorization: autorizacion },
        body: f,
      }));
    }
    const importaciones = async () =>
      (await client.query(
        `SELECT id::int AS id, origen, nombre_archivo, remitente, estado, detalle->>'message_id' AS message_id, creado_por_usuario_id::int AS por
         FROM importaciones_costos WHERE nombre_archivo LIKE $1 ORDER BY id`,
        [`%-${suf}.csv`]
      )).rows;
    const nada = async (caso: string) => assert.deepStrictEqual(await importaciones(), [], `${caso}: no guardó nada`);

    // =========================================================================
    await t.test('BUZ-01: Sin secreto, con uno incorrecto y sin la variable: 401 y 503, sin guardar nada', async () => {
      for (const autorizacion of [null, '', 'Bearer ', `Bearer ${SECRETO}x`, `Bearer ${SECRETO.slice(0, -1)}`, SECRETO, `Basic ${SECRETO}`, `Bearer ${A.token}`]) {
        const r = await entrar({ autorizacion });
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [401, 'NO_AUTORIZADO'], String(autorizacion).slice(0, 12));
      }
      try {
        for (const valor of [undefined, '', 'x'.repeat(31)]) {
          if (valor === undefined) delete process.env.ENTRADA_COSTOS_SECRETO;
          else process.env.ENTRADA_COSTOS_SECRETO = valor;
          // También con el valor correcto: con menos de 32 caracteres no se compara
          const r = await entrar({ autorizacion: `Bearer ${valor ?? ''}` });
          assert.deepStrictEqual([r.status, r.cuerpo.codigo], [503, 'ENTRADA_NO_CONFIGURADA'], `${valor?.length ?? 'sin'} caracteres`);
        }
      } finally {
        process.env.ENTRADA_COSTOS_SECRETO = SECRETO;
      }
      await nada('Sin secreto');
      // El secreto solo sirve para entrar archivos
      assert.strictEqual((await pedir('GET', '/api/costos-recibidos/importaciones', SECRETO)).status, 401);
    });

    // =========================================================================
    await t.test('BUZ-03: Otro remitente: 403, sin guardar nada', async () => {
      const otros = [`x${COMPRAS}`, `${COMPRAS}.ar`, 'nadie@sistema.test', `${COMPRAS}, ${OTRO}`, 'sin-arroba', R.legajo];
      for (const remitente of otros) {
        const r = await entrar({ remitente });
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [403, 'REMITENTE_NO_AUTORIZADO'], remitente);
        assert.ok(!JSON.stringify(r.cuerpo).includes('sistema.test'), 'No dice quiénes sí');
      }
      // Antes que nada del circuito o del archivo: apagado, muy grande o sin archivo, también 403
      const grande = new Uint8Array(1024 * 1024 + 1).fill(65);
      assert.strictEqual((await entrar({ remitente: 'nadie@sistema.test', bytes: grande })).status, 403);
      assert.strictEqual((await entrar({ remitente: 'nadie@sistema.test', sinArchivo: true })).status, 403);
      try {
        await poner(null);
        assert.strictEqual((await entrar({ remitente: 'nadie@sistema.test' })).status, 403);
      } finally {
        await poner(COMPRAS);
      }
      // Uno que se saca de la lista deja de entrar
      try {
        await poner(COMPRAS, []);
        assert.strictEqual((await entrar({ remitente: OTRO })).status, 403);
      } finally {
        await poner(COMPRAS);
      }
      await nada('Otro remitente');
    });

    // =========================================================================
    await t.test('BUZ-05: Apagado, 409; muy grande, 413; sin un dato, 422; sin guardar nada', async () => {
      try {
        await poner(null);
        const r = await entrar({ remitente: OTRO });
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [409, 'COMPRAS_NO_CONFIGURADO']);
      } finally {
        await poner(COMPRAS);
      }
      const r = await entrar({ bytes: new Uint8Array(1024 * 1024 + 1).fill(65) });
      assert.deepStrictEqual([r.status, r.cuerpo.codigo], [413, 'ARCHIVO_MUY_GRANDE']);
      const enorme = await entrar({ bytes: new Uint8Array(6 * 1024 * 1024).fill(65) });
      assert.strictEqual(enorme.status, 413);
      const sinArchivo = await entrar({ sinArchivo: true });
      assert.deepStrictEqual([sinArchivo.status, sinArchivo.cuerpo.campo], [422, 'archivo']);
      const sinRemitente = await entrar({ remitente: null });
      assert.deepStrictEqual([sinRemitente.status, sinRemitente.cuerpo.campo], [422, 'remitente']);
      assert.strictEqual((await entrar({ messageId: 'x'.repeat(999) })).status, 422);
      const json = await pedir('POST', '/api/costos-recibidos/entrada', SECRETO, { remitente: COMPRAS });
      assert.strictEqual(json.status, 422);
      await nada('Apagado o muy grande');
    });

    // =========================================================================
    await t.test('BUZ-02: El email de administración y uno de la lista: 201, con origen y remitente', async () => {
      const r = await entrar({ remitente: COMPRAS.toUpperCase(), bytes: csv(factura(N + 1, intMail)), nombre: archivo('uno'), messageId: `<uno${suf}@sistema.test>` });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      assert.deepStrictEqual(
        { ...r.cuerpo, id: 0, advertencias: [] },
        {
          id: 0, simulada: false, estado: 'IMPORTADA', nuevos: 1, repetidos: 0, distintos: 0, con_error: 0, renglones: 2,
          sin_intervencion: 0, asignados: 2, por_revisar: 0, al_stock: 0, total: 55000.5, errores: [], advertencias: [],
          por_intervencion: [{ intervencion: { id: intMail, maquina: { codigo: `BUZ-${suf}`, nombre: 'Máquina de prueba' } }, importe: 55000.5 }],
          comprobantes_distintos: [],
        }
      );
      // Uno rechazado también es 201, y queda
      const mal = await entrar({ remitente: ` ${OTRO} `, bytes: Buffer.from('cualquier;cosa\r\n1;2\r\n'), nombre: archivo('mal') });
      assert.deepStrictEqual([mal.status, mal.cuerpo.estado], [201, 'RECHAZADA'], JSON.stringify(mal.cuerpo));
      assert.ok(mal.cuerpo.errores.length > 0);

      assert.deepStrictEqual(await importaciones(), [
        { id: r.cuerpo.id, origen: 'MAIL', nombre_archivo: archivo('uno'), remitente: COMPRAS, estado: 'IMPORTADA', message_id: `<uno${suf}@sistema.test>`, por: sistema.id },
        { id: mal.cuerpo.id, origen: 'MAIL', nombre_archivo: archivo('mal'), remitente: OTRO, estado: 'RECHAZADA', message_id: `<${suf}@sistema.test>`, por: sistema.id },
      ]);
      const detalle = await pedir('GET', `/api/costos-recibidos/importaciones/${r.cuerpo.id}`, R.token);
      assert.deepStrictEqual([detalle.status, detalle.cuerpo.origen, detalle.cuerpo.remitente], [200, 'MAIL', COMPRAS]);
    });

    // =========================================================================
    await t.test('BUZ-04: El mismo archivo dos veces: todo repetido', async () => {
      const total = async () => (await client.query('SELECT costo_total_estimado::float AS t FROM intervenciones WHERE id = $1', [intMail])).rows[0].t;
      const antes = await total();
      const r = await entrar({ remitente: OTRO, bytes: csv(factura(N + 1, intMail)), nombre: archivo('otra-vez') });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      assert.deepStrictEqual([r.cuerpo.nuevos, r.cuerpo.repetidos, r.cuerpo.renglones, r.cuerpo.total], [0, 1, 0, 0]);
      assert.strictEqual(await total(), antes);
      // Dos entregas a la vez: entra una sola vez
      const dos = await Promise.all([1, 2].map((i) => entrar({ bytes: csv(factura(N + 2, intMail)), nombre: archivo(`a-la-vez-${i}`) })));
      assert.deepStrictEqual(dos.map((x) => x.status), [201, 201]);
      assert.deepStrictEqual(dos.map((x) => [x.cuerpo.nuevos, x.cuerpo.repetidos].join()).sort(), ['0,1', '1,0']);
    });

    // =========================================================================
    await t.test('BUZ-06: Queda asignado igual que subido a mano, con el historial a nombre del usuario del sistema', async () => {
      const f = new FormData();
      f.append('archivo', new File([new Uint8Array(csv([...factura(N + 3, intMano), ...factura(N + 4, intMano)]))], archivo('a-mano'), { type: 'text/csv' }));
      const mano = await leer(await app.request('/api/costos-recibidos/importaciones', { method: 'POST', headers: { Authorization: `Bearer ${A.token}` }, body: f }));
      assert.deepStrictEqual([mano.status, mano.cuerpo.nuevos], [201, 2], JSON.stringify(mano.cuerpo));

      const estado = async (int: number) => ({
        asignaciones: (await client.query(
          `SELECT r.orden, a.estado, a.motivo_pendiente, a.repuesto_id::int AS repuesto_id, a.tipo_gasto, a.manual, r.costo_total::float AS total
           FROM renglon_asignaciones a JOIN comprobante_renglones r ON r.id = a.renglon_id
           WHERE a.intervencion_id = $1 ORDER BY a.renglon_id`,
          [int]
        )).rows,
        total: (await client.query('SELECT costo_total_estimado::float AS t FROM intervenciones WHERE id = $1', [int])).rows[0].t,
      });
      const porMail = await estado(intMail);
      assert.strictEqual(porMail.asignaciones.length, 4);
      assert.strictEqual(porMail.total, 110001);
      assert.deepStrictEqual(porMail, await estado(intMano));

      const autores = async (int: number) =>
        (await client.query(
          `SELECT DISTINCT realizado_por_usuario_id::int AS por FROM intervencion_auditoria WHERE intervencion_id = $1 AND campo_modificado = 'costo_recibido'`,
          [int]
        )).rows.map((x) => x.por);
      assert.deepStrictEqual(await autores(intMail), [sistema.id]);
    });

    // =========================================================================
    await t.test('BUZ-07: Configuración: agregar, sacar, repetido, inválido y más de 5; permiso', async () => {
      const ruta = '/api/configuracion/compras';
      const cambiar = (body: unknown) => pedir('PUT', ruta, A.token, body);
      assert.strictEqual((await pedir('PUT', ruta, R.token, { remitentes: [] })).status, 403);

      const guardado = { email: COMPRAS, correo_configurado: true, remitentes: [OTRO], direccion_costos: 'costos@sistema.test' };
      assert.deepStrictEqual((await pedir('GET', ruta, A.token)).cuerpo, guardado);
      try {
        for (const valor of ['', '  ']) {
          process.env.ENTRADA_COSTOS_DIRECCION = valor;
          assert.strictEqual((await pedir('GET', ruta, A.token)).cuerpo.direccion_costos, null, 'Sin la variable, nulo');
        }
      } finally {
        process.env.ENTRADA_COSTOS_DIRECCION = 'costos@sistema.test';
      }

      // Agregar, en minúscula; el email no cambia
      const mas = await cambiar({ remitentes: [OTRO, ` Nuevo_${suf}@Sistema.Test `] });
      assert.deepStrictEqual([mas.status, mas.cuerpo], [200, { ...guardado, remitentes: [OTRO, `nuevo_${suf}@sistema.test`] }]);
      const cinco = Array.from({ length: 5 }, (_, i) => `r${i}_${suf}@sistema.test`);
      assert.deepStrictEqual((await cambiar({ remitentes: cinco })).cuerpo.remitentes, cinco);

      const invalidos: [string, unknown][] = [
        ['más de 5', [...cinco, OTRO]],
        ['repetido', [OTRO, OTRO.toUpperCase()]],
        ['inválido', ['sin-arroba']],
        ['vacío', ['']],
        ['nulo adentro', [null]],
        ['un número', [5]],
        ['muy largo', [`${'x'.repeat(140)}@sistema.test`]],
        ['un texto', OTRO],
        ['nulo', null],
      ];
      for (const [caso, remitentes] of invalidos) {
        const r = await cambiar({ remitentes });
        assert.strictEqual(r.status, 422, `${caso}: ${JSON.stringify(r.cuerpo)}`);
      }
      assert.strictEqual((await cambiar({})).status, 422, 'Nada para cambiar');
      assert.strictEqual((await cambiar({ direccion_costos: 'x@sistema.test' })).status, 422, 'La dirección es de solo lectura');
      // Los dos a la vez: si uno está mal, no cambia ninguno
      assert.strictEqual((await cambiar({ email: `cambio_${suf}@sistema.test`, remitentes: ['mal'] })).status, 422);
      assert.deepStrictEqual((await pedir('GET', ruta, A.token)).cuerpo, { ...guardado, remitentes: cinco });

      // Sacar; y cambiar el email no toca la lista
      assert.deepStrictEqual((await cambiar({ remitentes: [OTRO] })).cuerpo, guardado);
      assert.deepStrictEqual((await cambiar({ email: COMPRAS })).cuerpo, guardado);
      assert.deepStrictEqual((await cambiar({ email: COMPRAS, remitentes: [] })).cuerpo, { ...guardado, remitentes: [] });
    });
  } finally {
    client = await clienteSano(client);
    try {
      await client.query('UPDATE configuracion_sistema SET compras_email = $1, costos_remitentes = $2, actualizado_en = $3 WHERE id = 1', [
        inicio.compras_email,
        inicio.costos_remitentes,
        inicio.actualizado_en,
      ]);
      // Lo recibido primero: sus asignaciones apuntan a las intervenciones, los repuestos y los usuarios
      // Las que entran por mail son del usuario del sistema: se reconocen por el nombre de archivo de esta corrida
      {
        const imps = (await client.query('SELECT id FROM importaciones_costos WHERE nombre_archivo LIKE $1', [`%-${suf}.csv`])).rows.map((r) => Number(r.id));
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
