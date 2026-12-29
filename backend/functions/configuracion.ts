import { Hono } from 'hono';
import type { Context } from 'hono';
import { pool } from './db.ts';
import { jwtVerify, dbVerify, requirePermission } from './middleware.ts';
import { estadoAlmacenamiento } from './archivos/almacenamiento.ts';
import { ErrorNegocio, responderError } from './intervenciones/errores.ts';
import { validarEmail } from './repuestos/validaciones.ts';
import { estadoCompras } from './compras/comun.ts';

const configuracionApp = new Hono();

/** Tamaño máximo del logo: 300 KB, el mismo que controla la base (migración 012). */
const LOGO_MAXIMO = 300 * 1024;

/** La identidad como la devuelve GET /publica. */
async function identidadPublica() {
  const { rows } = await pool.query(
    'SELECT nombre_sistema, nombre_empresa, (logo IS NOT NULL) AS tiene_logo, actualizado_en FROM configuracion_sistema WHERE id = 1'
  );
  const row = rows[0];
  return {
    nombre_sistema: row.nombre_sistema,
    nombre_empresa: row.nombre_empresa || null,
    tiene_logo: Boolean(row.tiene_logo),
    actualizado_en: row.actualizado_en instanceof Date ? row.actualizado_en.toISOString() : String(row.actualizado_en),
    archivos_habilitados: estadoAlmacenamiento().habilitado,
    compras_habilitado: (await estadoCompras()).habilitado,
  };
}

/**
 * D1, 3: el tipo del logo, por los primeros bytes del archivo (no por el nombre ni por el tipo
 * que declara). Solo PNG, JPEG o WEBP: sin SVG, a propósito, porque puede traer código.
 */
export function tipoDeImagen(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const empieza = (firma: number[], desde = 0) => firma.every((b, i) => bytes[desde + i] === b);
  if (empieza([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (empieza([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (empieza([0x52, 0x49, 0x46, 0x46]) && empieza([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}

/**
 * D1, 3: cada cambio de la identidad queda en el log. La configuración de avisos guarda quién la
 * cambió en cada fila (actualizado_por_usuario_id), pero configuracion_sistema no tiene esa
 * columna y la etapa no pide migrarla.
 */
function registrarCambio(c: Context, que: string) {
  const payload = (c.get as any)('jwtPayload') as { legajo?: string } | undefined;
  console.info(`[configuración] ${que}, por el usuario ${(c.get as any)('userId')} (${payload?.legajo ?? '?'})`);
}

const invalido = (c: Context, error: string) => c.json({ error, codigo: 'DATOS_INVALIDOS' }, 422);
const gestiona = [jwtVerify, dbVerify, requirePermission('CONFIGURACION_GESTIONAR')] as const;

/**
 * GET /api/configuracion/publica
 * Retorna datos públicos de la marca para pantallas previas al login o cabeceras
 */
configuracionApp.get('/publica', async (c) => {
  try {
    const { rows } = await pool.query(
      'SELECT nombre_sistema, nombre_empresa, (logo IS NOT NULL) AS tiene_logo, actualizado_en FROM configuracion_sistema WHERE id = 1'
    );

    if (rows.length === 0) {
      return c.json({
        nombre_sistema: 'Sistema de Mantenimiento Industrial',
        nombre_empresa: null,
        tiene_logo: false,
        actualizado_en: new Date().toISOString(),
        archivos_habilitados: estadoAlmacenamiento().habilitado,
        compras_habilitado: (await estadoCompras()).habilitado,
      });
    }

    const row = rows[0];
    return c.json({
      nombre_sistema: row.nombre_sistema,
      nombre_empresa: row.nombre_empresa || null,
      tiene_logo: Boolean(row.tiene_logo),
      actualizado_en: row.actualizado_en instanceof Date ? row.actualizado_en.toISOString() : String(row.actualizado_en),
      archivos_habilitados: estadoAlmacenamiento().habilitado,
      compras_habilitado: (await estadoCompras()).habilitado,
    });
  } catch (error) {
    console.error('Error obteniendo configuración pública:', error);
    return c.json({ error: 'Error interno del servidor', codigo: 'ERROR_INTERNO' }, 500);
  }
});

/**
 * GET /api/configuracion/logo
 * Retorna los bytes del logo con sus headers correspondientes
 */
configuracionApp.get('/logo', async (c) => {
  try {
    const { rows } = await pool.query(
      'SELECT logo, logo_tipo FROM configuracion_sistema WHERE id = 1'
    );

    if (rows.length === 0 || !rows[0].logo || !rows[0].logo_tipo) {
      return c.json({ error: 'Logo no configurado', codigo: 'LOGO_NO_CONFIGURADO' }, 404);
    }

    const { logo, logo_tipo } = rows[0];

    c.header('Content-Type', logo_tipo);
    c.header('Cache-Control', 'public, max-age=3600');
    c.header('X-Content-Type-Options', 'nosniff');

    return c.body(logo);
  } catch (error) {
    console.error('Error obteniendo logo:', error);
    return c.json({ error: 'Error interno del servidor', codigo: 'ERROR_INTERNO' }, 500);
  }
});

/**
 * PUT /api/configuracion/identidad (D1, 3)
 * `{ nombre_sistema, nombre_empresa }`: el del sistema, de 3 a 80; el de la empresa, null o de 2 a 120.
 */
configuracionApp.put('/identidad', ...gestiona, async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return invalido(c, 'El cuerpo de la solicitud debe ser un objeto JSON');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return invalido(c, 'El cuerpo de la solicitud debe ser un objeto JSON');
  }
  const b = body as Record<string, unknown>;
  const desconocidos = Object.keys(b).filter((k) => k !== 'nombre_sistema' && k !== 'nombre_empresa');
  if (desconocidos.length > 0) return invalido(c, `Campo desconocido: ${desconocidos.join(', ')}`);

  const sistema = typeof b.nombre_sistema === 'string' ? b.nombre_sistema.trim() : null;
  if (sistema === null || sistema.length < 3 || sistema.length > 80) {
    return invalido(c, 'El nombre del sistema debe tener de 3 a 80 caracteres');
  }
  let empresa: string | null = null;
  if (b.nombre_empresa !== undefined && b.nombre_empresa !== null) {
    if (typeof b.nombre_empresa !== 'string') return invalido(c, 'El nombre de la empresa debe ser un texto o null');
    empresa = b.nombre_empresa.trim();
    if (empresa.length < 2 || empresa.length > 120) {
      return invalido(c, 'El nombre de la empresa debe tener de 2 a 120 caracteres');
    }
  }

  try {
    await pool.query(
      'UPDATE configuracion_sistema SET nombre_sistema = $1, nombre_empresa = $2, actualizado_en = NOW() WHERE id = 1',
      [sistema, empresa]
    );
    registrarCambio(c, `Identidad: nombre del sistema "${sistema}", empresa ${empresa === null ? 'sin nombre' : `"${empresa}"`}`);
    return c.json(await identidadPublica());
  } catch (error) {
    console.error('Error guardando la identidad:', error);
    return c.json({ error: 'Error interno del servidor', codigo: 'ERROR_INTERNO' }, 500);
  }
});

/**
 * PUT /api/configuracion/logo (D1, 3)
 * `multipart/form-data` con el campo `archivo`: PNG, JPEG o WEBP, hasta 300 KB.
 */
configuracionApp.put('/logo', ...gestiona, async (c) => {
  let archivo: unknown;
  try {
    archivo = (await c.req.parseBody())['archivo'];
  } catch {
    return invalido(c, 'Mandá el logo como multipart/form-data, en el campo archivo');
  }
  if (!(archivo instanceof File)) {
    return invalido(c, 'Mandá el logo como multipart/form-data, en el campo archivo');
  }
  if (archivo.size === 0) return invalido(c, 'El archivo está vacío');
  if (archivo.size > LOGO_MAXIMO) return invalido(c, 'El logo no puede pasar de 300 KB');

  const bytes = new Uint8Array(await archivo.arrayBuffer());
  const tipo = tipoDeImagen(bytes);
  if (!tipo) return invalido(c, 'El logo tiene que ser una imagen PNG, JPEG o WEBP');

  try {
    await pool.query(
      'UPDATE configuracion_sistema SET logo = $1, logo_tipo = $2, actualizado_en = NOW() WHERE id = 1',
      [Buffer.from(bytes), tipo]
    );
    registrarCambio(c, `Logo nuevo: ${tipo}, ${bytes.length} bytes`);
    return c.json(await identidadPublica());
  } catch (error) {
    console.error('Error guardando el logo:', error);
    return c.json({ error: 'Error interno del servidor', codigo: 'ERROR_INTERNO' }, 500);
  }
});

/** DELETE /api/configuracion/logo (D1, 3) */
configuracionApp.delete('/logo', ...gestiona, async (c) => {
  try {
    await pool.query('UPDATE configuracion_sistema SET logo = NULL, logo_tipo = NULL, actualizado_en = NOW() WHERE id = 1');
    registrarCambio(c, 'Logo quitado');
    return c.json(await identidadPublica());
  } catch (error) {
    console.error('Error quitando el logo:', error);
    return c.json({ error: 'Error interno del servidor', codigo: 'ERROR_INTERNO' }, 500);
  }
});

/** CO2b, 2.2 (D-049): cuántos emails pueden mandar los costos, además del de administración. */
const MAXIMO_REMITENTES = 5;

/**
 * CO1, 3.1: el email de compras. Vacío o null: la función queda apagada. El cambio queda en el log,
 * como la identidad. CO2b, 3.2: suma `remitentes` y `direccion_costos`, que es de solo lectura.
 */
async function configuracionCompras() {
  const estado = await estadoCompras();
  const { rows } = await pool.query('SELECT costos_remitentes FROM configuracion_sistema WHERE id = 1');
  return {
    email: estado.email,
    correo_configurado: estado.correo_configurado,
    remitentes: (rows[0]?.costos_remitentes ?? []) as string[],
    direccion_costos: process.env.ENTRADA_COSTOS_DIRECCION?.trim() || null,
  };
}

/** Un email de compras: con formato, en minúscula y de hasta 150 caracteres. Vacío, nulo. */
function emailDeCompras(valor: unknown): string | null {
  const email = validarEmail(valor);
  if (email !== null && email.length > 150) {
    throw new ErrorNegocio(422, 'EMAIL_INVALIDO', 'El email no puede superar los 150 caracteres');
  }
  return email;
}

function validarRemitentes(valor: unknown): string[] {
  const mal = (mensaje: string) => new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje, { campo: 'remitentes' });
  if (!Array.isArray(valor)) throw mal('remitentes tiene que ser una lista de emails');
  if (valor.length > MAXIMO_REMITENTES) throw mal(`Se pueden cargar hasta ${MAXIMO_REMITENTES} remitentes`);
  const emails = valor.map((v) => {
    const email = emailDeCompras(v);
    if (email === null) throw mal('Hay un remitente vacío');
    return email;
  });
  if (new Set(emails).size !== emails.length) throw mal('Hay un remitente repetido');
  return emails;
}

configuracionApp.get('/compras', ...gestiona, async (c) => {
  try {
    return c.json(await configuracionCompras());
  } catch (error) {
    return responderError(c, error);
  }
});

configuracionApp.put('/compras', ...gestiona, async (c) => {
  try {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return invalido(c, 'El cuerpo de la solicitud debe ser un objeto JSON');
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return invalido(c, 'El cuerpo de la solicitud debe ser un objeto JSON');
    }
    const b = body as Record<string, unknown>;
    const desconocidos = Object.keys(b).filter((k) => k !== 'email' && k !== 'remitentes');
    if (desconocidos.length > 0) return invalido(c, `Campo desconocido: ${desconocidos.join(', ')}`);
    if (!('email' in b) && !('remitentes' in b)) return invalido(c, 'Falta el campo email o remitentes');

    // Primero se validan los dos: si uno está mal, no cambia ninguno
    const cambiaEmail = 'email' in b;
    const email = cambiaEmail ? emailDeCompras(b.email) : null;
    const remitentes = 'remitentes' in b ? validarRemitentes(b.remitentes) : null;
    await pool.query(
      `UPDATE configuracion_sistema
       SET compras_email = CASE WHEN $1 THEN $2 ELSE compras_email END,
           costos_remitentes = COALESCE($3::text[], costos_remitentes),
           actualizado_en = NOW()
       WHERE id = 1`,
      [cambiaEmail, email, remitentes]
    );
    if (cambiaEmail) registrarCambio(c, `Compras: email ${email === null ? 'borrado (función apagada)' : `"${email}"`}`);
    if (remitentes !== null) registrarCambio(c, `Compras: remitentes de los costos (${remitentes.length})`);
    return c.json(await configuracionCompras());
  } catch (error) {
    return responderError(c, error);
  }
});

/** El tope del plan gratis de R2: 10 GB. */
export const LIMITE_GRATIS_BYTES = 10 * 1024 * 1024 * 1024;

/**
 * GET /api/configuracion/almacenamiento (MQ2, sección 3)
 * Si la subida está habilitada, con qué transporte, y cuánto ocupan los archivos confirmados.
 * FT1, 3.4: suma también las fotos de las intervenciones.
 */
configuracionApp.get('/almacenamiento', ...gestiona, async (c) => {
  try {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS archivos, COALESCE(sum(tamano_bytes), 0)::bigint AS bytes
       FROM (
         SELECT tamano_bytes FROM maquina_documentos WHERE origen = 'ARCHIVO' AND estado = 'LISTO'
         UNION ALL
         SELECT tamano_bytes FROM intervencion_fotos WHERE estado = 'LISTO'
       ) archivos`
    );
    const estado = estadoAlmacenamiento();
    return c.json({
      habilitado: estado.habilitado,
      transporte: estado.transporte,
      archivos: Number(rows[0].archivos),
      bytes: Number(rows[0].bytes),
      limite_gratis_bytes: LIMITE_GRATIS_BYTES,
    });
  } catch (error) {
    console.error('Error obteniendo el uso del almacenamiento:', error);
    return c.json({ error: 'Error interno del servidor', codigo: 'ERROR_INTERNO' }, 500);
  }
});

export default configuracionApp;
