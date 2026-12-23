import { Hono } from 'hono';
import type pg from 'pg';
import { pool } from './db.ts';
import { ErrorNegocio, responderError } from './intervenciones/errores.ts';
import { conTransaccion } from './intervenciones/transaccion.ts';
import { puedeVerIntervencion, type UsuarioVisibilidad } from './intervenciones/visibilidad.ts';
import { leerCuerpoObjeto } from './validations.ts';
import { parseIdRuta } from './repuestos/validaciones.ts';
import { getUsuarioContext } from './preventivos/comun.ts';
import { obtenerAlmacenamiento, tipoBase } from './archivos/almacenamiento.ts';
import {
  almacenamientoActivo,
  almacenamientoNoResponde,
  borrarObjetos,
  limpiarPendientesViejos,
} from './archivos/operaciones.ts';
import {
  MAXIMO_FOTOS,
  claveDeFoto,
  validarNombreArchivo,
  validarTamanoFoto,
  validarTipoFoto,
} from './archivos/validaciones.ts';

/**
 * Etapa FT1: las fotos de una intervención (D-044), en el mismo almacenamiento que los archivos
 * de la máquina (MQ2, D-038).
 * - GET  /:id/fotos: las confirmadas, con su URL firmada, más puede_agregar y restantes.
 * - POST /:id/fotos/subida: crea la fila PENDIENTE y devuelve la URL del PUT.
 * - POST /:id/fotos/:fotoId/confirmar: la confirma quien la subió.
 * - DELETE /:id/fotos/:fotoId: el objeto y la fila.
 * No van en la auditoría ni generan avisos (3.5): la fila dice quién la subió y cuándo.
 * Un Hono sin middleware propio, montado al final de intervenciones.ts.
 */
const intervencionFotosApp = new Hono();

const ESTADOS_ABIERTOS = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA_REPUESTOS'];

interface IntervencionFotos {
  id: number;
  estado: string;
  creado_por_usuario_id: number;
  responsable_usuario_id: number | null;
  sector_id: number;
}

const noEncontrada = () => new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
const fotoNoEncontrada = () => new ErrorNegocio(404, 'FOTO_NO_ENCONTRADA', 'La foto no existe');

/**
 * La intervención con su sector, visible para el usuario (1.5: el mismo alcance que el detalle).
 * Una eliminada o que no ve: 404. `bloqueo` toma la fila de la intervención, sin la máquina.
 */
async function intervencionVisible(
  db: pg.Pool | pg.PoolClient,
  id: number,
  usuario: UsuarioVisibilidad,
  bloqueo: '' | 'FOR UPDATE OF i' | 'FOR SHARE OF i' = ''
): Promise<IntervencionFotos> {
  const res = await db.query(
    `SELECT i.id, i.estado, i.creado_por_usuario_id, i.responsable_usuario_id, i.eliminado_en, m.sector_id
     FROM intervenciones i
     JOIN maquinas m ON m.id = i.maquina_id
     WHERE i.id = $1 ${bloqueo}`,
    [id]
  );
  const r = res.rows[0];
  if (!r || r.eliminado_en !== null) throw noEncontrada();
  const intervencion: IntervencionFotos = {
    id: Number(r.id),
    estado: r.estado,
    creado_por_usuario_id: Number(r.creado_por_usuario_id),
    responsable_usuario_id: r.responsable_usuario_id === null ? null : Number(r.responsable_usuario_id),
    sector_id: Number(r.sector_id),
  };
  if (!puedeVerIntervencion(usuario, intervencion)) throw noEncontrada();
  return intervencion;
}

/** 1.6: "quien puede gestionarla", INTERVENCIONES_GESTIONAR con alcance sobre la intervención. */
function puedeGestionar(usuario: UsuarioVisibilidad, i: IntervencionFotos): boolean {
  const alcance = usuario.permisos['INTERVENCIONES_GESTIONAR'];
  if (alcance === 'TODAS') return true;
  if (alcance === 'SECTORES') return usuario.sectores.includes(i.sector_id);
  if (alcance === 'PROPIAS') return i.creado_por_usuario_id === usuario.id || i.responsable_usuario_id === usuario.id;
  return false;
}

/** 1.6: quién agrega, estado por estado. */
function puedeAgregar(usuario: UsuarioVisibilidad, i: IntervencionFotos): boolean {
  const reporto = i.creado_por_usuario_id === usuario.id;
  if (i.estado === 'PENDIENTE') return reporto || puedeGestionar(usuario, i);
  if (i.estado === 'EN_PROCESO' || i.estado === 'EN_ESPERA_REPUESTOS') {
    return reporto || i.responsable_usuario_id === usuario.id || puedeGestionar(usuario, i);
  }
  if (i.estado === 'FINALIZADA') return 'INTERVENCIONES_CORREGIR' in usuario.permisos;
  return false;
}

/** 1.7: quién borra. */
function puedeBorrar(usuario: UsuarioVisibilidad, i: IntervencionFotos, subidaPor: number): boolean {
  if (ESTADOS_ABIERTOS.includes(i.estado)) return subidaPor === usuario.id || puedeGestionar(usuario, i);
  if (i.estado === 'FINALIZADA') return 'INTERVENCIONES_CORREGIR' in usuario.permisos;
  return false;
}

const COLUMNAS = `
  f.id, f.intervencion_id, f.clave, f.nombre_archivo, f.tipo_mime, f.tamano_bytes, f.estado, f.creado_en,
  u.id AS creador_id, u.nombre AS creador_nombre, u.apellido AS creador_apellido`;

function fotoDeFila(r: any) {
  return {
    id: Number(r.id),
    intervencion_id: Number(r.intervencion_id),
    nombre_archivo: r.nombre_archivo as string,
    tipo_mime: r.tipo_mime as string,
    tamano_bytes: Number(r.tamano_bytes),
    creado_por: { id: Number(r.creador_id), nombre: r.creador_nombre as string, apellido: (r.creador_apellido ?? null) as string | null },
    creado_en: r.creado_en,
  };
}

// -------------------------------------------------------------
// GET /:id/fotos
// -------------------------------------------------------------

intervencionFotosApp.get('/:id/fotos', async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (id === null) throw noEncontrada();
    const usuario = getUsuarioContext(c);
    const intervencion = await intervencionVisible(pool, id, usuario);

    // 3.3: sin almacenamiento, la lista vacía y sin agregar
    const almacenamiento = obtenerAlmacenamiento();
    if (!almacenamiento) {
      return c.json({ fotos: [], puede_agregar: false, restantes: 0, maximo: MAXIMO_FOTOS });
    }

    const res = await pool.query(
      `SELECT ${COLUMNAS}
       FROM intervencion_fotos f
       JOIN usuarios u ON u.id = f.creado_por_usuario_id
       WHERE f.intervencion_id = $1
       ORDER BY f.creado_en ASC, f.id ASC`,
      [id]
    );
    const listas = res.rows.filter((r) => r.estado === 'LISTO');
    const fotos = [];
    for (const r of listas) {
      let firmada;
      try {
        firmada = await almacenamiento.firmarDescarga(r.clave, r.nombre_archivo, r.tipo_mime);
      } catch (error) {
        throw almacenamientoNoResponde('la firma de una foto', error);
      }
      fotos.push({
        ...fotoDeFila(r),
        puede_borrar: puedeBorrar(usuario, intervencion, Number(r.creador_id)),
        url: firmada.url,
        url_expira_en: firmada.expira_en,
      });
    }
    // 1.3: las confirmadas y las que están subiendo
    const restantes = Math.max(0, MAXIMO_FOTOS - res.rows.length);
    return c.json({
      fotos,
      puede_agregar: puedeAgregar(usuario, intervencion) && restantes > 0,
      restantes,
      maximo: MAXIMO_FOTOS,
    });
  } catch (error) {
    return responderError(c, error);
  }
});

// -------------------------------------------------------------
// POST /:id/fotos/subida
// -------------------------------------------------------------

/** `{ nombre_archivo, tipo_mime, tamano_bytes }` */
intervencionFotosApp.post('/:id/fotos/subida', async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (id === null) throw noEncontrada();
    const usuario = getUsuarioContext(c);
    const almacenamiento = almacenamientoActivo();
    const leido = await leerCuerpoObjeto(c);
    if (!leido.ok) return leido.response;
    const b = leido.body;

    await limpiarPendientesViejos('intervencion_fotos');

    const subida = await conTransaccion(async (client) => {
      // La intervención bloqueada: dos subidas a la vez no pasan el límite (2)
      const intervencion = await intervencionVisible(client, id, usuario, 'FOR UPDATE OF i');
      const nombreArchivo = validarNombreArchivo(b.nombre_archivo);
      const tipoMime = validarTipoFoto(b.tipo_mime);
      const tamano = validarTamanoFoto(b.tamano_bytes);
      if (!puedeAgregar(usuario, intervencion)) {
        throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No podés agregar fotos a esta intervención');
      }
      const resCuenta = await client.query(
        'SELECT count(*)::int AS n FROM intervencion_fotos WHERE intervencion_id = $1',
        [id]
      );
      if (resCuenta.rows[0].n >= MAXIMO_FOTOS) {
        throw new ErrorNegocio(409, 'LIMITE_DE_FOTOS', `Una intervención puede tener hasta ${MAXIMO_FOTOS} fotos`);
      }
      const clave = claveDeFoto(id, tipoMime);
      const res = await client.query(
        `INSERT INTO intervencion_fotos
           (intervencion_id, clave, nombre_archivo, tipo_mime, tamano_bytes, estado, creado_por_usuario_id)
         VALUES ($1, $2, $3, $4, $5, 'PENDIENTE', $6) RETURNING id`,
        [id, clave, nombreArchivo, tipoMime, tamano, usuario.id]
      );
      return { fotoId: Number(res.rows[0].id), clave, tipoMime, tamano };
    });

    // Si la firma fallara, la fila queda en PENDIENTE y la saca la limpieza
    let firmada;
    try {
      firmada = await almacenamiento.firmarSubida(subida.clave, subida.tipoMime, subida.tamano);
    } catch (error) {
      throw almacenamientoNoResponde('la firma de la subida', error);
    }
    return c.json({ id: subida.fotoId, url_subida: firmada.url, expira_en: firmada.expira_en }, 201);
  } catch (error) {
    return responderError(c, error);
  }
});

// -------------------------------------------------------------
// POST /:id/fotos/:fotoId/confirmar
// -------------------------------------------------------------

/**
 * La confirma quien la subió, con la intervención todavía visible. El objeto tiene que existir y
 * coincidir en tamaño y tipo; si no, se borran el objeto y la fila (422 ARCHIVO_NO_COINCIDE).
 */
intervencionFotosApp.post('/:id/fotos/:fotoId/confirmar', async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    const fotoId = parseIdRuta(c.req.param('fotoId'));
    if (id === null) throw noEncontrada();
    if (fotoId === null) throw fotoNoEncontrada();
    const usuario = getUsuarioContext(c);
    const almacenamiento = almacenamientoActivo();

    const resultado = await conTransaccion(async (client) => {
      await intervencionVisible(client, id, usuario, 'FOR SHARE OF i');
      const res = await client.query(
        `SELECT estado, clave, tipo_mime, tamano_bytes, creado_por_usuario_id
         FROM intervencion_fotos WHERE id = $1 AND intervencion_id = $2 FOR UPDATE`,
        [fotoId, id]
      );
      if (res.rows.length === 0) throw fotoNoEncontrada();
      const f = res.rows[0];
      if (Number(f.creado_por_usuario_id) !== usuario.id) {
        throw new ErrorNegocio(403, 'SUBIDA_DE_OTRO_USUARIO', 'Solo quien empezó la subida la puede confirmar');
      }
      if (f.estado !== 'PENDIENTE') {
        throw new ErrorNegocio(409, 'FOTO_YA_CONFIRMADA', 'Esta foto ya se confirmó');
      }

      let objeto;
      try {
        objeto = await almacenamiento.consultar(f.clave);
      } catch (error) {
        throw almacenamientoNoResponde('la consulta de la foto subida', error);
      }
      const coincide =
        objeto !== null && objeto.tamano === Number(f.tamano_bytes) && tipoBase(objeto.tipo) === f.tipo_mime;
      if (!coincide) {
        await client.query('DELETE FROM intervencion_fotos WHERE id = $1', [fotoId]);
        return { coincide: false as const, clave: f.clave as string, existia: objeto !== null };
      }
      await client.query(`UPDATE intervencion_fotos SET estado = 'LISTO' WHERE id = $1`, [fotoId]);
      return { coincide: true as const };
    });

    if (!resultado.coincide) {
      if (resultado.existia) await borrarObjetos([resultado.clave], `foto ${fotoId} que no coincide`);
      throw new ErrorNegocio(
        422,
        'ARCHIVO_NO_COINCIDE',
        'La foto que llegó no coincide con la que se pidió subir. Probá subirla de nuevo'
      );
    }

    const res = await pool.query(
      `SELECT ${COLUMNAS} FROM intervencion_fotos f JOIN usuarios u ON u.id = f.creado_por_usuario_id WHERE f.id = $1`,
      [fotoId]
    );
    return c.json(fotoDeFila(res.rows[0]));
  } catch (error) {
    return responderError(c, error);
  }
});

// -------------------------------------------------------------
// DELETE /:id/fotos/:fotoId
// -------------------------------------------------------------

/** 1.7. Primero el objeto y después la fila; si el objeto no se borra, la clave huérfana va al log. */
intervencionFotosApp.delete('/:id/fotos/:fotoId', async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    const fotoId = parseIdRuta(c.req.param('fotoId'));
    if (id === null) throw noEncontrada();
    if (fotoId === null) throw fotoNoEncontrada();
    const usuario = getUsuarioContext(c);

    await conTransaccion(async (client) => {
      const intervencion = await intervencionVisible(client, id, usuario, 'FOR SHARE OF i');
      const res = await client.query(
        'SELECT clave, creado_por_usuario_id FROM intervencion_fotos WHERE id = $1 AND intervencion_id = $2 FOR UPDATE',
        [fotoId, id]
      );
      if (res.rows.length === 0) throw fotoNoEncontrada();
      if (!puedeBorrar(usuario, intervencion, Number(res.rows[0].creado_por_usuario_id))) {
        throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No podés borrar esta foto');
      }
      await borrarObjetos([res.rows[0].clave], `foto ${fotoId} borrada`);
      await client.query('DELETE FROM intervencion_fotos WHERE id = $1', [fotoId]);
    });
    return c.json({ ok: true });
  } catch (error) {
    return responderError(c, error);
  }
});

export default intervencionFotosApp;
