// Las pruebas nunca mandan un mail de verdad ni tocan R2
process.env.EMAIL_TRANSPORTE = 'simulado';
process.env.ALMACENAMIENTO = 'simulado';

import { test } from 'node:test';
import assert from 'node:assert';
import bcrypt from 'bcryptjs';
import { sign } from 'hono/jwt';
import { pool } from '../functions/db.ts';
import { clienteSano } from './conexion.ts';
import app from '../functions/api.ts';
import { JWT_SECRET } from '../functions/config.ts';
import {
  PREFIJO_SIMULADO,
  limpiarSimulado,
  objetoSimulado,
  simularFallaBorrado,
  simularSubida,
} from '../functions/archivos/almacenamiento.ts';

// Identificación estricta de la rama de Neon
const dbUrl = process.env.DATABASE_URL || '';
const testBranchId = process.env.NEON_TEST_BRANCH_ID;

if (!testBranchId || !dbUrl.includes(testBranchId) || dbUrl.includes('ep-broad-fog-b5p3znyl')) {
  console.error('===============================================================');
  console.error(' BLOQUEO DE SEGURIDAD (ARCHIVOS TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

async function getTokenForUser(user: { id: number; legajo: string; sesion_version: number }) {
  return await sign(
    { sub: String(user.id), legajo: user.legajo, sv: user.sesion_version, exp: Math.floor(Date.now() / 1000) + 3600 },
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

/** Lo que se registra con console.error mientras corre fn. */
async function conLog<T>(fn: () => Promise<T>): Promise<{ resultado: T; log: string }> {
  const original = console.error;
  const lineas: string[] = [];
  console.error = (...args: unknown[]) => {
    lineas.push(args.map(String).join(' '));
  };
  try {
    return { resultado: await fn(), log: lineas.join('\n') };
  } finally {
    console.error = original;
  }
}

const UN_MINUTO = 60 * 1000;

test('Etapa MQ2 — Archivos de la máquina (AR-01 a AR-10)', async (t) => {
  let client = await pool.connect();

  const createdPlantaIds: number[] = [];
  const createdSectorIds: number[] = [];
  const createdMaquinaIds: number[] = [];
  const createdUsuarioIds: number[] = [];
  const suf = Date.now();

  try {
    const passHash = await bcrypt.hash('pass123', 10);
    const perfilMap: Record<string, number> = {};
    for (const r of (await client.query('SELECT id, nombre FROM perfiles')).rows) perfilMap[r.nombre] = Number(r.id);

    const pl = Number((await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`AR_PL_${suf}`])).rows[0].id);
    createdPlantaIds.push(pl);
    const s1 = Number((await client.query(
      'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`AR_S1_${suf}`, pl]
    )).rows[0].id);
    createdSectorIds.push(s1);

    let numeroMaquina = 0;
    async function crearMaquina(activo = true) {
      numeroMaquina++;
      const n = String(numeroMaquina).padStart(2, '0');
      const id = Number((await client.query(
        'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, $4) RETURNING id',
        [`AR_M${n}_${suf}`, `Maquina AR ${n}`, s1, activo]
      )).rows[0].id);
      createdMaquinaIds.push(id);
      return id;
    }
    const m1 = await crearMaquina();
    const m2 = await crearMaquina();
    const mInactiva = await crearMaquina(false);

    async function crearUsuario(clave: string, perfil: string) {
      const res = await client.query(
        `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
         VALUES ($1, $2, 'AR', $3, $4, TRUE, 1) RETURNING id, legajo, sesion_version`,
        [`AR_${clave}_${suf}`, clave, passHash, perfilMap[perfil]]
      );
      const u = res.rows[0];
      const id = Number(u.id);
      createdUsuarioIds.push(id);
      await client.query('INSERT INTO usuario_sector (usuario_id, sector_id) VALUES ($1, $2)', [id, s1]);
      return { id, token: await getTokenForUser({ id, legajo: u.legajo, sesion_version: Number(u.sesion_version) }) };
    }
    const A = await crearUsuario('Admin', 'ADMINISTRADOR');
    const R = await crearUsuario('Resp', 'RESPONSABLE_MANTENIMIENTO');
    const OP = await crearUsuario('Oper', 'OPERARIO');

    const PDF = { titulo: 'Manual AR', tipo: 'MANUAL', nombre_archivo: 'manual.pdf', tipo_mime: 'application/pdf', tamano_bytes: 1234 };

    const pedirSubida = (maquinaId: number, cambios: Record<string, unknown> = {}, token = A.token) =>
      pedir('POST', `/api/maquinas/${maquinaId}/documentos/subida`, token, { ...PDF, ...cambios });

    const fila = async (id: number) =>
      (await client.query(
        'SELECT origen, estado, url, clave, nombre_archivo, tipo_mime, tamano_bytes::int AS tamano_bytes, creado_por_usuario_id FROM maquina_documentos WHERE id = $1',
        [id]
      )).rows[0] ?? null;

    /** Pide la subida, "sube" el objeto como lo declaró y confirma: un ARCHIVO en LISTO. */
    async function archivoListo(maquinaId: number, cambios: Record<string, unknown> = {}) {
      const s = await pedirSubida(maquinaId, cambios);
      assert.strictEqual(s.status, 201, JSON.stringify(s.cuerpo));
      const f = await fila(s.cuerpo.id);
      simularSubida(f.clave, f.tamano_bytes, f.tipo_mime);
      const conf = await pedir('POST', `/api/documentos/${s.cuerpo.id}/confirmar`, A.token);
      assert.strictEqual(conf.status, 200, JSON.stringify(conf.cuerpo));
      return { id: s.cuerpo.id as number, clave: f.clave as string };
    }

    // =========================================================================
    await t.test('AR-01: El pedido de subida: 201, URL simulada, fila en PENDIENTE y la clave', async () => {
      const antes = Date.now();
      const r = await pedirSubida(m1);
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      assert.deepStrictEqual(Object.keys(r.cuerpo).sort(), ['expira_en', 'id', 'url_subida']);
      assert.strictEqual(typeof r.cuerpo.id, 'number');
      const f = await fila(r.cuerpo.id);
      assert.deepStrictEqual(
        [f.origen, f.estado, f.url, f.nombre_archivo, f.tipo_mime, f.tamano_bytes, Number(f.creado_por_usuario_id)],
        ['ARCHIVO', 'PENDIENTE', null, 'manual.pdf', 'application/pdf', 1234, A.id]
      );
      assert.match(f.clave, new RegExp(`^maquinas/${m1}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.pdf$`));
      assert.strictEqual(r.cuerpo.url_subida, `${PREFIJO_SIMULADO}/subida/${f.clave}`);
      const expira = new Date(r.cuerpo.expira_en).getTime();
      assert.ok(expira >= antes + 9 * UN_MINUTO && expira <= Date.now() + 10 * UN_MINUTO + 1000, 'Expira en 10 minutos');

      // La extensión sale del tipo, no del nombre
      const casos: [string, string, string][] = [
        ['image/jpeg', 'foto.PNG', 'jpg'],
        ['image/png', 'placa', 'png'],
        ['image/webp', 'detalle.jpeg', 'webp'],
      ];
      for (const [tipoMime, nombre, ext] of casos) {
        const otra = await pedirSubida(m1, { tipo: 'FOTO', tipo_mime: tipoMime, nombre_archivo: nombre });
        assert.strictEqual(otra.status, 201, tipoMime);
        assert.ok((await fila(otra.cuerpo.id)).clave.endsWith(`.${ext}`), `${tipoMime} -> .${ext}`);
      }
    });

    // =========================================================================
    await t.test('AR-02: Las validaciones: 422, 403 sin el permiso y 422 con la máquina inactiva', async () => {
      const contar = async () => Number((await client.query(
        'SELECT count(*) FROM maquina_documentos WHERE maquina_id = ANY($1)', [[m1, mInactiva]]
      )).rows[0].count);
      const antes = await contar();

      const malos: [string, Record<string, unknown>][] = [
        ['application/zip', { tipo_mime: 'application/zip' }],
        ['text/html', { tipo_mime: 'text/html' }],
        ['image/svg+xml', { tipo_mime: 'image/svg+xml' }],
        ['más de 25 MB', { tamano_bytes: 26_214_401 }],
        ['tamaño 0', { tamano_bytes: 0 }],
        ['tamaño en texto', { tamano_bytes: '1234' }],
        ['tamaño con decimales', { tamano_bytes: 12.5 }],
        ['nombre con /', { nombre_archivo: 'carpeta/manual.pdf' }],
        ['nombre con \\', { nombre_archivo: 'carpeta\\manual.pdf' }],
        ['nombre con ..', { nombre_archivo: '../manual.pdf' }],
        ['nombre con control', { nombre_archivo: 'manual\u0007.pdf' }],
        ['nombre vacío', { nombre_archivo: '   ' }],
        ['nombre de 256', { nombre_archivo: `${'a'.repeat(252)}.pdf` }],
        ['sin título', { titulo: '' }],
        ['tipo de documento', { tipo: 'PDF' }],
      ];
      for (const [caso, cambios] of malos) {
        const r = await pedirSubida(m1, cambios);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [422, 'DATOS_INVALIDOS'], caso);
      }
      const justo = await pedirSubida(m1, { tamano_bytes: 26_214_400 });
      assert.strictEqual(justo.status, 201, '25 MB justos entran');

      const sinPermiso = await pedirSubida(m1, {}, OP.token);
      assert.deepStrictEqual([sinPermiso.status, sinPermiso.cuerpo.codigo], [403, 'PERMISO_INSUFICIENTE']);
      const inactiva = await pedirSubida(mInactiva);
      assert.deepStrictEqual([inactiva.status, inactiva.cuerpo.codigo], [422, 'MAQUINA_INACTIVA']);
      const noExiste = await pedirSubida(999_999_999);
      assert.deepStrictEqual([noExiste.status, noExiste.cuerpo.codigo], [404, 'MAQUINA_NO_ENCONTRADA']);

      assert.strictEqual(await contar(), antes + 1, 'Solo el de 25 MB justos creó una fila');
    });

    // =========================================================================
    await t.test('AR-03: Confirmar: con el objeto pasa a LISTO; sin él, o con otro tamaño o tipo, 422 y se borran', async () => {
      const bien = await pedirSubida(m1);
      const fBien = await fila(bien.cuerpo.id);
      simularSubida(fBien.clave, 1234, 'application/pdf');
      const conf = await pedir('POST', `/api/documentos/${bien.cuerpo.id}/confirmar`, A.token);
      assert.strictEqual(conf.status, 200, JSON.stringify(conf.cuerpo));
      assert.deepStrictEqual(
        [conf.cuerpo.id, conf.cuerpo.origen, conf.cuerpo.nombre_archivo, conf.cuerpo.tipo_mime, conf.cuerpo.tamano_bytes, conf.cuerpo.url],
        [bien.cuerpo.id, 'ARCHIVO', 'manual.pdf', 'application/pdf', 1234, null]
      );
      assert.strictEqual((await fila(bien.cuerpo.id)).estado, 'LISTO');
      assert.ok(objetoSimulado(fBien.clave), 'El objeto sigue');

      const casos: [string, ((clave: string) => void)][] = [
        ['sin el objeto', () => {}],
        ['otro tamaño', (clave) => simularSubida(clave, 1233, 'application/pdf')],
        ['otro tipo', (clave) => simularSubida(clave, 1234, 'image/png')],
      ];
      for (const [caso, subir] of casos) {
        const s = await pedirSubida(m1);
        const { clave } = await fila(s.cuerpo.id);
        subir(clave);
        const r = await pedir('POST', `/api/documentos/${s.cuerpo.id}/confirmar`, A.token);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [422, 'ARCHIVO_NO_COINCIDE'], caso);
        assert.strictEqual(await fila(s.cuerpo.id), null, `${caso}: la fila desaparece`);
        assert.strictEqual(objetoSimulado(clave), null, `${caso}: el objeto desaparece`);
      }

      // El tipo con parámetros o en mayúsculas es el mismo tipo
      const conParametros = await pedirSubida(m1);
      simularSubida((await fila(conParametros.cuerpo.id)).clave, 1234, 'Application/PDF; charset=binary');
      assert.strictEqual((await pedir('POST', `/api/documentos/${conParametros.cuerpo.id}/confirmar`, A.token)).status, 200);
    });

    // =========================================================================
    await t.test('AR-04: Confirmar lo de otro usuario da 403; confirmar dos veces, 409', async () => {
      const s = await pedirSubida(m1);
      const { clave } = await fila(s.cuerpo.id);
      simularSubida(clave, 1234, 'application/pdf');

      const otro = await pedir('POST', `/api/documentos/${s.cuerpo.id}/confirmar`, R.token);
      assert.deepStrictEqual([otro.status, otro.cuerpo.codigo], [403, 'SUBIDA_DE_OTRO_USUARIO']);
      const sinPermiso = await pedir('POST', `/api/documentos/${s.cuerpo.id}/confirmar`, OP.token);
      assert.deepStrictEqual([sinPermiso.status, sinPermiso.cuerpo.codigo], [403, 'PERMISO_INSUFICIENTE']);
      assert.strictEqual((await fila(s.cuerpo.id)).estado, 'PENDIENTE', 'Sigue sin confirmar');

      assert.strictEqual((await pedir('POST', `/api/documentos/${s.cuerpo.id}/confirmar`, A.token)).status, 200);
      const dosVeces = await pedir('POST', `/api/documentos/${s.cuerpo.id}/confirmar`, A.token);
      assert.deepStrictEqual([dosVeces.status, dosVeces.cuerpo.codigo], [409, 'DOCUMENTO_YA_CONFIRMADO']);

      // Los dos a la vez: uno confirma y el otro da 409
      const s2 = await pedirSubida(m1);
      simularSubida((await fila(s2.cuerpo.id)).clave, 1234, 'application/pdf');
      const juntos = await Promise.all([
        pedir('POST', `/api/documentos/${s2.cuerpo.id}/confirmar`, A.token),
        pedir('POST', `/api/documentos/${s2.cuerpo.id}/confirmar`, A.token),
      ]);
      assert.deepStrictEqual(juntos.map((r) => r.status).sort(), [200, 409]);

      const enlace = await pedir('POST', `/api/maquinas/${m1}/documentos`, A.token, { titulo: 'Enlace AR', tipo: 'VIDEO', url: 'https://ejemplo.com/video' });
      const confEnlace = await pedir('POST', `/api/documentos/${enlace.cuerpo.id}/confirmar`, A.token);
      assert.deepStrictEqual([confEnlace.status, confEnlace.cuerpo.codigo], [404, 'DOCUMENTO_NO_ENCONTRADO'], 'Un enlace no se confirma');
    });

    // =========================================================================
    await t.test('AR-05: La descarga: LISTO devuelve la URL; PENDIENTE, 404; ENLACE, 422', async () => {
      const listo = await archivoListo(m1, { nombre_archivo: 'Manual de la prensa.pdf' });
      const antes = Date.now();
      const r = await pedir('GET', `/api/documentos/${listo.id}/descarga`, OP.token);
      assert.strictEqual(r.status, 200, 'La pide quien ve la máquina');
      assert.deepStrictEqual(Object.keys(r.cuerpo).sort(), ['expira_en', 'url']);
      assert.ok(r.cuerpo.url.startsWith(`${PREFIJO_SIMULADO}/descarga/${listo.clave}`));
      const expira = new Date(r.cuerpo.expira_en).getTime();
      assert.ok(expira >= antes + 4 * UN_MINUTO && expira <= Date.now() + 5 * UN_MINUTO + 1000, 'Expira en 5 minutos');

      const pendiente = await pedirSubida(m1);
      const rPend = await pedir('GET', `/api/documentos/${pendiente.cuerpo.id}/descarga`, A.token);
      assert.deepStrictEqual([rPend.status, rPend.cuerpo.codigo], [404, 'DOCUMENTO_NO_ENCONTRADO']);

      const enlace = await pedir('POST', `/api/maquinas/${m1}/documentos`, A.token, { titulo: 'Web AR', tipo: 'MANUAL', url: 'https://ejemplo.com/manual' });
      const rEnl = await pedir('GET', `/api/documentos/${enlace.cuerpo.id}/descarga`, A.token);
      assert.deepStrictEqual([rEnl.status, rEnl.cuerpo.codigo], [422, 'DOCUMENTO_SIN_ARCHIVO']);

      const noExiste = await pedir('GET', '/api/documentos/999999999/descarga', A.token);
      assert.deepStrictEqual([noExiste.status, noExiste.cuerpo.codigo], [404, 'DOCUMENTO_NO_ENCONTRADO']);
      assert.strictEqual((await pedir('GET', `/api/documentos/${listo.id}/descarga`, null)).status, 401, 'Sin sesión');
    });

    // =========================================================================
    await t.test('AR-06: El borrado: objeto y fila; si el borrado del objeto falla, la fila se borra igual', async () => {
      const uno = await archivoListo(m1);
      const r = await pedir('DELETE', `/api/documentos/${uno.id}`, A.token);
      assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo));
      assert.strictEqual(await fila(uno.id), null);
      assert.strictEqual(objetoSimulado(uno.clave), null, 'El objeto desaparece');

      const dos = await archivoListo(m1);
      simularFallaBorrado(true);
      let resultado: Respuesta;
      let log: string;
      try {
        ({ resultado, log } = await conLog(() => pedir('DELETE', `/api/documentos/${dos.id}`, A.token)));
      } finally {
        simularFallaBorrado(false);
      }
      assert.strictEqual(resultado.status, 200, JSON.stringify(resultado.cuerpo));
      assert.strictEqual(await fila(dos.id), null, 'La fila se borra igual');
      assert.ok(objetoSimulado(dos.clave), 'El objeto quedó (huérfano)');
      assert.ok(log.includes('Clave huérfana') && log.includes(dos.clave), `El log registra la clave: ${log}`);
      assert.ok(!log.includes('abc123'), 'Sin la firma en el log');
      const secreto = process.env.R2_SECRET_ACCESS_KEY;
      if (secreto) assert.ok(!log.includes(secreto), 'Sin credenciales en el log');

      const sinPermiso = await pedir('DELETE', `/api/documentos/${(await archivoListo(m1)).id}`, OP.token);
      assert.deepStrictEqual([sinPermiso.status, sinPermiso.cuerpo.codigo], [403, 'PERMISO_INSUFICIENTE']);
    });

    // =========================================================================
    await t.test('AR-07: La limpieza: un PENDIENTE de hace 25 horas desaparece al pedir otra subida', async () => {
      const viejo = await pedirSubida(m1);
      const fViejo = await fila(viejo.cuerpo.id);
      simularSubida(fViejo.clave, 1234, 'application/pdf');
      const reciente = await pedirSubida(m2);
      await client.query(`UPDATE maquina_documentos SET creado_en = NOW() - INTERVAL '25 hours' WHERE id = $1`, [viejo.cuerpo.id]);
      await client.query(`UPDATE maquina_documentos SET creado_en = NOW() - INTERVAL '23 hours' WHERE id = $1`, [reciente.cuerpo.id]);
      const listoViejo = await archivoListo(m1);
      await client.query(`UPDATE maquina_documentos SET creado_en = NOW() - INTERVAL '25 hours' WHERE id = $1`, [listoViejo.id]);

      const otra = await pedirSubida(m2);
      assert.strictEqual(otra.status, 201);
      assert.strictEqual(await fila(viejo.cuerpo.id), null, 'El PENDIENTE de 25 horas desaparece, aunque sea de otra máquina');
      assert.strictEqual(objetoSimulado(fViejo.clave), null, 'Y su objeto');
      assert.strictEqual((await fila(reciente.cuerpo.id)).estado, 'PENDIENTE', 'El de 23 horas queda');
      assert.strictEqual((await fila(listoViejo.id)).estado, 'LISTO', 'Un LISTO viejo no se toca');
    });

    // =========================================================================
    await t.test('AR-08: El listado: sin los PENDIENTE y con los campos nuevos; los enlaces siguen igual', async () => {
      const listo = await archivoListo(m2, { titulo: 'Plano AR', tipo: 'PLANO', nombre_archivo: 'plano.png', tipo_mime: 'image/png', tamano_bytes: 2048 });
      const pendiente = await pedirSubida(m2, { titulo: 'Pendiente AR' });
      const enlace = await pedir('POST', `/api/maquinas/${m2}/documentos`, R.token, { titulo: 'Video AR', tipo: 'VIDEO', url: 'https://ejemplo.com/video' });
      assert.strictEqual(enlace.status, 201, JSON.stringify(enlace.cuerpo));
      assert.deepStrictEqual(
        [enlace.cuerpo.origen, enlace.cuerpo.url, enlace.cuerpo.nombre_archivo, enlace.cuerpo.tipo_mime, enlace.cuerpo.tamano_bytes],
        ['ENLACE', 'https://ejemplo.com/video', null, null, null]
      );

      const lista = await pedir('GET', `/api/maquinas/${m2}/documentos`, OP.token);
      assert.strictEqual(lista.status, 200);
      const ids = lista.cuerpo.map((d: any) => d.id);
      assert.ok(!ids.includes(pendiente.cuerpo.id), 'Sin los PENDIENTE');
      const archivo = lista.cuerpo.find((d: any) => d.id === listo.id);
      assert.deepStrictEqual(
        [archivo.origen, archivo.url, archivo.nombre_archivo, archivo.tipo_mime, archivo.tamano_bytes, archivo.tipo, archivo.titulo],
        ['ARCHIVO', null, 'plano.png', 'image/png', 2048, 'PLANO', 'Plano AR']
      );
      assert.ok(!('clave' in archivo), 'La clave no se muestra');
      const video = lista.cuerpo.find((d: any) => d.id === enlace.cuerpo.id);
      assert.deepStrictEqual([video.origen, video.url], ['ENLACE', 'https://ejemplo.com/video']);

      // El enlace se edita y se borra como en MQ1
      const edit = await pedir('PATCH', `/api/documentos/${enlace.cuerpo.id}`, A.token, { url: 'https://ejemplo.com/otro' });
      assert.deepStrictEqual([edit.status, edit.cuerpo.url], [200, 'https://ejemplo.com/otro']);
      // Un archivo cambia el título, pero no tiene enlace
      const editArch = await pedir('PATCH', `/api/documentos/${listo.id}`, A.token, { titulo: 'Plano general AR' });
      assert.deepStrictEqual([editArch.status, editArch.cuerpo.titulo, editArch.cuerpo.origen], [200, 'Plano general AR', 'ARCHIVO']);
      const urlArch = await pedir('PATCH', `/api/documentos/${listo.id}`, A.token, { url: 'https://ejemplo.com' });
      assert.deepStrictEqual([urlArch.status, urlArch.cuerpo.codigo], [422, 'DATOS_INVALIDOS']);
      const borrar = await pedir('DELETE', `/api/documentos/${enlace.cuerpo.id}`, A.token);
      assert.strictEqual(borrar.status, 200);
    });

    // =========================================================================
    await t.test('AR-09: Deshabilitado: ALMACENAMIENTO=r2 sin sus variables da 503, y /publica lo dice', async () => {
      const NOMBRES = ['ALMACENAMIENTO', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];
      const guardadas = Object.fromEntries(NOMBRES.map((n) => [n, process.env[n]]));
      process.env.ALMACENAMIENTO = 'r2';
      for (const n of NOMBRES.slice(1)) delete process.env[n];
      try {
        const r = await pedirSubida(m1);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [503, 'ARCHIVOS_NO_DISPONIBLES']);
        const publica = await pedir('GET', '/api/configuracion/publica', null);
        assert.strictEqual(publica.cuerpo.archivos_habilitados, false);
        const uso = await pedir('GET', '/api/configuracion/almacenamiento', A.token);
        assert.deepStrictEqual([uso.status, uso.cuerpo.habilitado, uso.cuerpo.transporte], [200, false, 'r2']);

        // Con una sola que falte, igual
        process.env.R2_ACCOUNT_ID = 'cuenta-de-prueba';
        process.env.R2_ACCESS_KEY_ID = 'id-de-prueba';
        process.env.R2_SECRET_ACCESS_KEY = 'secreto-de-prueba';
        assert.strictEqual((await pedirSubida(m1)).status, 503, 'Sin R2_BUCKET');
      } finally {
        for (const n of NOMBRES) {
          if (guardadas[n] === undefined) delete process.env[n];
          else process.env[n] = guardadas[n];
        }
      }
      assert.strictEqual(process.env.ALMACENAMIENTO, 'simulado');
      assert.strictEqual((await pedir('GET', '/api/configuracion/publica', null)).cuerpo.archivos_habilitados, true, 'Con el simulado, sí');
    });

    // =========================================================================
    await t.test('AR-10: El uso suma solo los LISTO y pide CONFIGURACION_GESTIONAR', async () => {
      const antes = await pedir('GET', '/api/configuracion/almacenamiento', A.token);
      assert.strictEqual(antes.status, 200, JSON.stringify(antes.cuerpo));
      assert.deepStrictEqual(Object.keys(antes.cuerpo).sort(), ['archivos', 'bytes', 'habilitado', 'limite_gratis_bytes', 'transporte']);
      assert.deepStrictEqual(
        [antes.cuerpo.habilitado, antes.cuerpo.transporte, antes.cuerpo.limite_gratis_bytes],
        [true, 'simulado', 10_737_418_240]
      );
      assert.strictEqual(typeof antes.cuerpo.bytes, 'number');

      await archivoListo(m2, { tamano_bytes: 5000 });
      await pedirSubida(m2, { tamano_bytes: 7000 });
      await pedir('POST', `/api/maquinas/${m2}/documentos`, A.token, { titulo: 'Enlace uso', tipo: 'OTRO', url: 'https://ejemplo.com/uso' });

      const despues = await pedir('GET', '/api/configuracion/almacenamiento', A.token);
      assert.deepStrictEqual(
        [despues.cuerpo.archivos - antes.cuerpo.archivos, despues.cuerpo.bytes - antes.cuerpo.bytes],
        [1, 5000],
        'Solo el LISTO: ni el PENDIENTE ni el enlace'
      );

      for (const u of [R, OP]) {
        const r = await pedir('GET', '/api/configuracion/almacenamiento', u.token);
        assert.deepStrictEqual([r.status, r.cuerpo.codigo], [403, 'PERMISO_INSUFICIENTE']);
      }
    });
  } finally {
    client = await clienteSano(client);
    try {
      limpiarSimulado();
      if (createdMaquinaIds.length > 0) {
        await client.query('DELETE FROM maquina_documentos WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM historial_estados_maquina WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM maquinas WHERE id = ANY($1)', [createdMaquinaIds]);
      }
      if (createdUsuarioIds.length > 0) {
        await client.query('DELETE FROM usuario_sector WHERE usuario_id = ANY($1)', [createdUsuarioIds]);
        await client.query('DELETE FROM usuarios WHERE id = ANY($1)', [createdUsuarioIds]);
      }
      if (createdSectorIds.length > 0) await client.query('DELETE FROM sectores WHERE id = ANY($1)', [createdSectorIds]);
      if (createdPlantaIds.length > 0) await client.query('DELETE FROM plantas WHERE id = ANY($1)', [createdPlantaIds]);
    } finally {
      client.release();
    }
  }
});
