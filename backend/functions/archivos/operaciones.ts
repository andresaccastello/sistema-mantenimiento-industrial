import { pool } from '../db.ts';
import { ErrorNegocio } from '../intervenciones/errores.ts';
import { obtenerAlmacenamiento, sanitizarErrorAlmacenamiento, type Almacenamiento } from './almacenamiento.ts';

/**
 * Lo que comparten los documentos de la máquina (MQ2, D-038) y las fotos de las intervenciones
 * (FT1, D-044): los errores del almacenamiento, el borrado de objetos y la limpieza de las subidas
 * que no se confirmaron.
 */

export function archivosNoDisponibles(): ErrorNegocio {
  return new ErrorNegocio(503, 'ARCHIVOS_NO_DISPONIBLES', 'La subida de archivos no está configurada');
}

/** Una falla de R2: se registra sin credenciales ni firmas, y se responde 503. */
export function almacenamientoNoResponde(que: string, error: unknown): ErrorNegocio {
  console.error(`[archivos] Falló ${que}: ${sanitizarErrorAlmacenamiento(error)}`);
  return new ErrorNegocio(503, 'ARCHIVOS_NO_DISPONIBLES', 'El almacenamiento de archivos no respondió. Probá de nuevo');
}

export function almacenamientoActivo(): Almacenamiento {
  const almacenamiento = obtenerAlmacenamiento();
  if (!almacenamiento) throw archivosNoDisponibles();
  return almacenamiento;
}

/** Borra objetos sin frenar: si falla, la clave queda huérfana y se registra en el log. */
export async function borrarObjetos(claves: string[], motivo: string) {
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

/** Las tablas con subidas: cada una limpia las suyas. */
export type TablaConSubidas = 'maquina_documentos' | 'intervencion_fotos';

/** La limpieza: los PENDIENTE de más de 24 horas de la tabla, de cualquier dueño, objeto y fila. */
export async function limpiarPendientesViejos(tabla: TablaConSubidas) {
  const res = await pool.query(
    `DELETE FROM ${tabla}
     WHERE estado = 'PENDIENTE' AND creado_en < NOW() - INTERVAL '24 hours'
     RETURNING clave`
  );
  await borrarObjetos(
    res.rows.map((r) => r.clave as string).filter(Boolean),
    'limpieza de subidas sin confirmar'
  );
}
