import { Hono } from 'hono';
import { pool } from './db.ts';
import { jwtVerify, dbVerify, requirePermission } from './middleware.ts';
import { ErrorNegocio, responderError } from './intervenciones/errores.ts';
import { conTransaccion } from './intervenciones/transaccion.ts';
import { leerCuerpoObjeto } from './validations.ts';
import { parseIdRuta } from './repuestos/validaciones.ts';
import { textoObligatorio, textoOpcional } from './preventivos/validaciones.ts';
import {
  obtenerAlmacenamiento,
  sanitizarErrorAlmacenamiento,
  tipoBase,
  type Almacenamiento,
} from './archivos/almacenamiento.ts';
import { claveDeArchivo, validarNombreArchivo, validarTamano, validarTipoMime } from './archivos/validaciones.ts';

/**
 * Etapa MQ1, sección 1: los documentos de la máquina, como enlaces (D-035).
 * Etapa MQ2, sección 2: también archivos, en un almacenamiento de objetos (D-038).
 * - /api/maquinas/:id/documentos: la lista y el alta de un enlace.
 * - /api/maquinas/:id/documentos/subida: el pedido de subida de un archivo.
 * - /api/documentos/:id: la edición y el borrado.
 * - /api/documentos/:id/confirmar y /descarga: la confirmación de la subida y la descarga.
 */

export const TIPOS_DOCUMENTO = ['MANUAL', 'FOTO', 'VIDEO', 'INSTRUCTIVO', 'PLANO', 'OTRO'] as const;

const GESTIONAR = 'DOCUMENTOS_GESTIONAR';

function invalido(mensaje: string): ErrorNegocio {
  return new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje);
}

function maquinaNoEncontrada(): ErrorNegocio {
  return new ErrorNegocio(404, 'MAQUINA_NO_ENCONTRADA', 'La máquina no existe');
}

function documentoNoEncontrado(): ErrorNegocio {
  return new ErrorNegocio(404, 'DOCUMENTO_NO_ENCONTRADO', 'El documento no existe');
}

function archivosNoDisponibles(): ErrorNegocio {
  return new ErrorNegocio(503, 'ARCHIVOS_NO_DISPONIBLES', 'La subida de archivos no está configurada');
}

/** Una falla de R2: se registra sin credenciales ni firmas, y se responde 503. */
function almacenamientoNoResponde(que: string, error: unknown): ErrorNegocio {
  console.error(`[archivos] Falló ${que}: ${sanitizarErrorAlmacenamiento(error)}`);
  return new ErrorNegocio(503, 'ARCHIVOS_NO_DISPONIBLES', 'El almacenamiento de archivos no respondió. Probá de nuevo');
}

function almacenamientoActivo(): Almacenamiento {
  const almacenamiento = obtenerAlmacenamiento();
  if (!almacenamiento) throw archivosNoDisponibles();
  return almacenamiento;
}

/** Borra objetos sin frenar: si falla, la clave queda huérfana y se registra en el log. */
async function borrarObjetos(claves: string[], motivo: string) {
  if (claves.length === 0) return;
  const almacenamiento = obtenerAlmacenamiento();
  for (const clave of claves) {
    try {
      if (!almacenamiento) throw new Error('la subida de archivos no está configurada');
      await almacenamiento.borrar(clave);
    } catch (error) {
      console.error(`[archivos] Clave huérfana (${motivo}): ${clave}. ${sanitizarErrorAlmacenamiento(error)}`);
    }
  }
}

function validarTitulo(val: unknown): string {
  return textoObligatorio(val, 'titulo', 1, 150);
}

function validarTipo(val: unknown): string {
  if (typeof val !== 'string' || !(TIPOS_DOCUMENTO as readonly string[]).includes(val)) {
    throw invalido(`El campo tipo debe ser ${TIPOS_DOCUMENTO.join(', ')}`);
  }
  return val;
}

/** Solo http o https: así no pasan javascript: ni data:. */
function validarUrl(val: unknown): string {
  const url = textoObligatorio(val, 'url', 1, 1000);
  if (!/^https?:\/\//i.test(url)) {
    throw invalido('El enlace tiene que empezar con http:// o https://');
  }
  return url;
}

function validarNotas(val: unknown): string | null {
  return textoOpcional(val, 'notas', 500);
}

const COLUMNAS = `
  d.id, d.maquina_id, d.titulo, d.tipo, d.url, d.notas, d.origen, d.nombre_archivo, d.tipo_mime,
  d.tamano_bytes, d.creado_en, d.actualizado_en,
  u.id AS creador_id, u.nombre AS creador_nombre, u.apellido AS creador_apellido`;

function documentoDeFila(r: any) {
  return {
    id: Number(r.id),
    maquina_id: Number(r.maquina_id),
    titulo: r.titulo,
    tipo: r.tipo,
    url: r.url ?? null,
    notas: r.notas ?? null,
    origen: r.origen,
    nombre_archivo: r.nombre_archivo ?? null,
    tipo_mime: r.tipo_mime ?? null,
    tamano_bytes: r.tamano_bytes === null ? null : Number(r.tamano_bytes),
    creado_por: { id: Number(r.creador_id), nombre: r.creador_nombre, apellido: r.creador_apellido ?? null },
    creado_en: r.creado_en,
    actualizado_en: r.actualizado_en,
  };
}

async function obtenerDocumento(id: number) {
  const res = await pool.query(
    `SELECT ${COLUMNAS} FROM maquina_documentos d JOIN usuarios u ON u.id = d.creado_por_usuario_id WHERE d.id = $1`,
    [id]
  );
  if (res.rows.length === 0) throw documentoNoEncontrado();
  return documentoDeFila(res.rows[0]);
}

/** La limpieza (sección 2): los PENDIENTE de más de 24 horas, de cualquier máquina, objeto y fila. */
async function limpiarPendientesViejos() {
  const res = await pool.query(
    `DELETE FROM maquina_documentos
     WHERE estado = 'PENDIENTE' AND creado_en < NOW() - INTERVAL '24 hours'
     RETURNING clave`
  );
  await borrarObjetos(
    res.rows.map((r) => r.clave as string).filter(Boolean),
    'limpieza de subidas sin confirmar'
  );
}

// -------------------------------------------------------------
// /api/maquinas/:id/documentos
// -------------------------------------------------------------

export const maquinaDocumentosApp = new Hono();

maquinaDocumentosApp.use('/:id/documentos', jwtVerify, dbVerify);
maquinaDocumentosApp.use('/:id/documentos/*', jwtVerify, dbVerify);

/**
 * La ve quien puede ver la máquina: el detalle de la máquina no tiene alcance. Por tipo y título.
 * Los archivos en PENDIENTE no se muestran: todavía no se confirmaron.
 */
maquinaDocumentosApp.get('/:id/documentos', async (c) => {
  try {
    const maquinaId = parseIdRuta(c.req.param('id'));
    if (maquinaId === null) throw maquinaNoEncontrada();
    const resM = await pool.query('SELECT 1 FROM maquinas WHERE id = $1', [maquinaId]);
    if (resM.rows.length === 0) throw maquinaNoEncontrada();

    const res = await pool.query(
      `SELECT ${COLUMNAS}
       FROM maquina_documentos d
       JOIN usuarios u ON u.id = d.creado_por_usuario_id
       WHERE d.maquina_id = $1 AND d.estado = 'LISTO'
       ORDER BY array_position($2::text[], d.tipo::text), lower(d.titulo), d.id`,
      [maquinaId, TIPOS_DOCUMENTO]
    );
    return c.json(res.rows.map(documentoDeFila));
  } catch (error) {
    return responderError(c, error);
  }
});

/** La máquina, bloqueada como referencia: tiene que existir y estar activa. */
async function maquinaActiva(client: import('pg').PoolClient, maquinaId: number) {
  const resM = await client.query('SELECT activo FROM maquinas WHERE id = $1 FOR SHARE', [maquinaId]);
  if (resM.rows.length === 0) throw maquinaNoEncontrada();
  if (!resM.rows[0].activo) {
    throw new ErrorNegocio(422, 'MAQUINA_INACTIVA', 'La máquina está inactiva: no se le agregan documentos');
  }
}

maquinaDocumentosApp.post('/:id/documentos', requirePermission(GESTIONAR), async (c) => {
  try {
    const maquinaId = parseIdRuta(c.req.param('id'));
    if (maquinaId === null) throw maquinaNoEncontrada();
    const leido = await leerCuerpoObjeto(c);
    if (!leido.ok) return leido.response;
    const b = leido.body;

    const titulo = validarTitulo(b.titulo);
    const tipo = validarTipo(b.tipo);
    const url = validarUrl(b.url);
    const notas = validarNotas(b.notas);
    const usuarioId = Number((c.get as any)('userId'));

    const id = await conTransaccion(async (client) => {
      await maquinaActiva(client, maquinaId);
      const res = await client.query(
        `INSERT INTO maquina_documentos (maquina_id, titulo, tipo, url, notas, creado_por_usuario_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [maquinaId, titulo, tipo, url, notas, usuarioId]
      );
      return Number(res.rows[0].id);
    });

    return c.json(await obtenerDocumento(id), 201);
  } catch (error) {
    return responderError(c, error);
  }
});

/**
 * MQ2, paso 1 de la subida: crea la fila en PENDIENTE y devuelve la URL para el PUT del navegador.
 * `{ titulo, tipo, nombre_archivo, tipo_mime, tamano_bytes }`
 */
maquinaDocumentosApp.post('/:id/documentos/subida', requirePermission(GESTIONAR), async (c) => {
  try {
    const maquinaId = parseIdRuta(c.req.param('id'));
    if (maquinaId === null) throw maquinaNoEncontrada();
    const almacenamiento = almacenamientoActivo();
    const leido = await leerCuerpoObjeto(c);
    if (!leido.ok) return leido.response;
    const b = leido.body;

    const titulo = validarTitulo(b.titulo);
    const tipo = validarTipo(b.tipo);
    const nombreArchivo = validarNombreArchivo(b.nombre_archivo);
    const tipoMime = validarTipoMime(b.tipo_mime);
    const tamano = validarTamano(b.tamano_bytes);
    const usuarioId = Number((c.get as any)('userId'));

    await limpiarPendientesViejos();

    const clave = claveDeArchivo(maquinaId, tipoMime);
    const id = await conTransaccion(async (client) => {
      await maquinaActiva(client, maquinaId);
      const res = await client.query(
        `INSERT INTO maquina_documentos
           (maquina_id, titulo, tipo, url, origen, clave, nombre_archivo, tipo_mime, tamano_bytes, estado, creado_por_usuario_id)
         VALUES ($1, $2, $3, NULL, 'ARCHIVO', $4, $5, $6, $7, 'PENDIENTE', $8) RETURNING id`,
        [maquinaId, titulo, tipo, clave, nombreArchivo, tipoMime, tamano, usuarioId]
      );
      return Number(res.rows[0].id);
    });

    // Si la firma fallara, la fila queda en PENDIENTE y la saca la limpieza
    let firmada;
    try {
      firmada = await almacenamiento.firmarSubida(clave, tipoMime, tamano);
    } catch (error) {
      throw almacenamientoNoResponde('la firma de la subida', error);
    }
    return c.json({ id, url_subida: firmada.url, expira_en: firmada.expira_en }, 201);
  } catch (error) {
    return responderError(c, error);
  }
});

// -------------------------------------------------------------
// /api/documentos/:id
// -------------------------------------------------------------

export const documentosApp = new Hono();

documentosApp.use('*', jwtVerify, dbVerify);

documentosApp.patch('/:id', requirePermission(GESTIONAR), async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (id === null) throw documentoNoEncontrado();
    const leido = await leerCuerpoObjeto(c);
    if (!leido.ok) return leido.response;
    const b = leido.body;

    const sets: string[] = [];
    const params: unknown[] = [id];
    const agregar = (columna: string, valor: unknown) => {
      params.push(valor);
      sets.push(`${columna} = $${params.length}`);
    };
    if ('titulo' in b) agregar('titulo', validarTitulo(b.titulo));
    if ('tipo' in b) agregar('tipo', validarTipo(b.tipo));
    if ('url' in b) agregar('url', validarUrl(b.url));
    if ('notas' in b) agregar('notas', validarNotas(b.notas));
    if (sets.length === 0) throw invalido('Indicá titulo, tipo, url o notas');

    await conTransaccion(async (client) => {
      const res = await client.query('SELECT origen FROM maquina_documentos WHERE id = $1 FOR UPDATE', [id]);
      if (res.rows.length === 0) throw documentoNoEncontrado();
      // Un archivo no tiene enlace (ck_maquina_documentos_archivo)
      if (res.rows[0].origen === 'ARCHIVO' && 'url' in b) {
        throw invalido('Un archivo subido no tiene enlace: cambiá el título, el tipo o las notas');
      }
      await client.query(
        `UPDATE maquina_documentos SET ${sets.join(', ')}, actualizado_en = NOW() WHERE id = $1`,
        params
      );
    });

    return c.json(await obtenerDocumento(id));
  } catch (error) {
    return responderError(c, error);
  }
});

/**
 * Borra de verdad. Si es un ARCHIVO, primero el objeto y después la fila; si el borrado del objeto
 * falla, la fila se borra igual y la clave huérfana queda en el log.
 */
documentosApp.delete('/:id', requirePermission(GESTIONAR), async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (id === null) throw documentoNoEncontrado();
    await conTransaccion(async (client) => {
      const res = await client.query('SELECT origen, clave FROM maquina_documentos WHERE id = $1 FOR UPDATE', [id]);
      if (res.rows.length === 0) throw documentoNoEncontrado();
      if (res.rows[0].origen === 'ARCHIVO' && res.rows[0].clave) {
        await borrarObjetos([res.rows[0].clave], `documento ${id} borrado`);
      }
      await client.query('DELETE FROM maquina_documentos WHERE id = $1', [id]);
    });
    return c.json({ ok: true });
  } catch (error) {
    return responderError(c, error);
  }
});

/**
 * MQ2, paso 3 de la subida: lo hace el mismo usuario que la pidió. El objeto tiene que existir y
 * coincidir en tamaño y tipo; si no, se borran el objeto y la fila (422 ARCHIVO_NO_COINCIDE).
 */
documentosApp.post('/:id/confirmar', requirePermission(GESTIONAR), async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (id === null) throw documentoNoEncontrado();
    const usuarioId = Number((c.get as any)('userId'));
    const almacenamiento = almacenamientoActivo();

    const resultado = await conTransaccion(async (client) => {
      const res = await client.query(
        `SELECT origen, estado, clave, tipo_mime, tamano_bytes, creado_por_usuario_id
         FROM maquina_documentos WHERE id = $1 FOR UPDATE`,
        [id]
      );
      if (res.rows.length === 0 || res.rows[0].origen !== 'ARCHIVO') throw documentoNoEncontrado();
      const d = res.rows[0];
      if (Number(d.creado_por_usuario_id) !== usuarioId) {
        throw new ErrorNegocio(403, 'SUBIDA_DE_OTRO_USUARIO', 'Solo quien empezó la subida la puede confirmar');
      }
      if (d.estado !== 'PENDIENTE') {
        throw new ErrorNegocio(409, 'DOCUMENTO_YA_CONFIRMADO', 'Esta subida ya se confirmó');
      }

      let objeto;
      try {
        objeto = await almacenamiento.consultar(d.clave);
      } catch (error) {
        throw almacenamientoNoResponde('la consulta del archivo subido', error);
      }
      const coincide =
        objeto !== null && objeto.tamano === Number(d.tamano_bytes) && tipoBase(objeto.tipo) === d.tipo_mime;
      if (!coincide) {
        await client.query('DELETE FROM maquina_documentos WHERE id = $1', [id]);
        return { coincide: false as const, clave: d.clave as string, existia: objeto !== null };
      }
      await client.query(`UPDATE maquina_documentos SET estado = 'LISTO', actualizado_en = NOW() WHERE id = $1`, [id]);
      return { coincide: true as const };
    });

    if (!resultado.coincide) {
      if (resultado.existia) await borrarObjetos([resultado.clave], `subida ${id} que no coincide`);
      throw new ErrorNegocio(
        422,
        'ARCHIVO_NO_COINCIDE',
        'El archivo que llegó no coincide con el que se pidió subir. Probá subirlo de nuevo'
      );
    }
    return c.json(await obtenerDocumento(id));
  } catch (error) {
    return responderError(c, error);
  }
});

/** MQ2: la descarga. La pide quien puede ver la máquina; solo de un ARCHIVO en LISTO. */
documentosApp.get('/:id/descarga', async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (id === null) throw documentoNoEncontrado();
    const res = await pool.query(
      'SELECT origen, estado, clave, nombre_archivo, tipo_mime FROM maquina_documentos WHERE id = $1',
      [id]
    );
    if (res.rows.length === 0 || res.rows[0].estado !== 'LISTO') throw documentoNoEncontrado();
    const d = res.rows[0];
    if (d.origen !== 'ARCHIVO') {
      throw new ErrorNegocio(422, 'DOCUMENTO_SIN_ARCHIVO', 'Este documento es un enlace: no tiene archivo para descargar');
    }
    const almacenamiento = almacenamientoActivo();
    let firmada;
    try {
      firmada = await almacenamiento.firmarDescarga(d.clave, d.nombre_archivo, d.tipo_mime);
    } catch (error) {
      throw almacenamientoNoResponde('la firma de la descarga', error);
    }
    return c.json({ url: firmada.url, expira_en: firmada.expira_en });
  } catch (error) {
    return responderError(c, error);
  }
});
