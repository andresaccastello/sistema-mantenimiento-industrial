import { pool } from '../db.ts';
import { obtenerTransporteEmail, sanitizarError, type TiemposSmtp } from '../avisos/transporteEmail.ts';
import { aWindows1252, nombreArchivoCsv } from './csvSolicitud.ts';
import { estadoCompras, type EstadoEnvioSolicitud } from './comun.ts';
import { marcarReenvio } from './mailSolicitud.ts';

/**
 * CO1, 3.7: el envío de una solicitud de compra.
 * - Cada envío toma su fila con FOR UPDATE SKIP LOCKED, y manda exactamente lo guardado (1.9).
 * - Sale al email de compras configurado en ese momento; `destino` guarda a cuál salió.
 * - Los mismos tiempos entre intentos que los avisos; a los 5 intentos, ERROR. No vence.
 * - Una solicitud de una intervención cancelada o eliminada, o con todos sus pedidos cancelados,
 *   no se manda: si estaba PENDIENTE, pasa a ERROR con "Cancelada antes de enviarse".
 * - 8.2: una que ya salió no se reenvía hasta 15 minutos después del último envío, y el reenvío
 *   lleva la marca. Una que nunca salió se manda sin espera y sin marca.
 */

export const INTENTOS_MAXIMOS = 5;
const ESPERA_MINUTOS = [1, 5, 15, 60];
export const ERROR_CANCELADA = 'Cancelada antes de enviarse';
/** CO1, 8.2: lo que tiene que pasar desde el último envío para reenviarla. */
export const ESPERA_REENVIO_MINUTOS = 15;

export type ResultadoEnvio =
  /** Salió. */
  | 'ENVIADO'
  /** El transporte falló; el error quedó guardado. */
  | 'FALLO'
  /** Otro envío la tiene tomada, o no le toca todavía. */
  | 'NO_TOMADA'
  /** Cancelada antes de enviarse: no se manda. */
  | 'CANCELADA'
  /** Sin email de compras o sin correo: no se intenta. */
  | 'DESHABILITADO'
  /** 8.2: ya salió hace menos de 15 minutos: no se reenvía. */
  | 'RECIENTE';

export interface ResultadoEnvioSolicitud {
  resultado: ResultadoEnvio;
  estado_envio: EstadoEnvioSolicitud | null;
  /** Con RECIENTE: desde cuándo se puede reenviar (ISO). */
  disponible_en?: string;
}

export interface OpcionesEnvio {
  /** `pendiente`: solo una PENDIENTE a la que le toque. `reenvio`: en cualquier estado, ya. */
  modo: 'pendiente' | 'reenvio';
  tiempos?: TiemposSmtp;
}

/**
 * Una solicitud cancelada antes de enviarse: intervención cancelada o eliminada, o todos sus pedidos
 * cancelados. Para stock (D-054) no hay intervención: se une con LEFT JOIN.
 */
export const SQL_CANCELADA = `(
  COALESCE(i.estado = 'CANCELADA', FALSE) OR i.eliminado_en IS NOT NULL
  OR NOT EXISTS (
    SELECT 1 FROM pedidos_repuesto pc WHERE pc.solicitud_id = s.id AND pc.estado <> 'CANCELADO'
  )
)`;

export async function enviarSolicitud(id: number, opciones: OpcionesEnvio): Promise<ResultadoEnvioSolicitud> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const filtroPendiente =
      opciones.modo === 'pendiente'
        ? `AND s.estado_envio = 'PENDIENTE' AND (s.proximo_intento_en IS NULL OR s.proximo_intento_en <= NOW())`
        : '';
    const res = await client.query(
      `SELECT s.id, s.asunto, s.texto, s.html, s.csv, s.responder_a, s.estado_envio, s.intentos,
              ${SQL_CANCELADA} AS cancelada,
              (s.enviado_en > NOW() - make_interval(mins => ${ESPERA_REENVIO_MINUTOS})) AS reciente,
              s.enviado_en + make_interval(mins => ${ESPERA_REENVIO_MINUTOS}) AS disponible_en
       FROM solicitudes_compra s
       LEFT JOIN intervenciones i ON i.id = s.intervencion_id
       WHERE s.id = $1 ${filtroPendiente}
       FOR UPDATE OF s SKIP LOCKED`,
      [id]
    );
    if (res.rows.length === 0) {
      await client.query('COMMIT');
      return { resultado: 'NO_TOMADA', estado_envio: null };
    }
    const s = res.rows[0];
    const estadoActual = s.estado_envio as EstadoEnvioSolicitud;

    if (s.cancelada) {
      if (estadoActual === 'PENDIENTE') {
        await client.query(
          `UPDATE solicitudes_compra SET estado_envio = 'ERROR', ultimo_error = $1, proximo_intento_en = NULL WHERE id = $2`,
          [ERROR_CANCELADA, id]
        );
      }
      await client.query('COMMIT');
      return { resultado: 'CANCELADA', estado_envio: estadoActual === 'PENDIENTE' ? 'ERROR' : estadoActual };
    }

    // 8.2: con la fila tomada, para que dos reenvíos seguidos no salgan los dos
    if (estadoActual === 'ENVIADO' && s.reciente) {
      await client.query('COMMIT');
      return { resultado: 'RECIENTE', estado_envio: estadoActual, disponible_en: new Date(s.disponible_en).toISOString() };
    }

    const compras = await estadoCompras(client);
    const transporte = compras.habilitado ? obtenerTransporteEmail(opciones.tiempos) : null;
    if (!compras.habilitado || !compras.email || !transporte) {
      await client.query('COMMIT');
      return { resultado: 'DESHABILITADO', estado_envio: estadoActual };
    }

    // 8.2: el reenvío de una que ya salió se distingue; la que nunca salió va como se guardó
    const guardado = { asunto: s.asunto as string, texto: s.texto as string, html: s.html as string };
    const mail = estadoActual === 'ENVIADO' ? marcarReenvio(guardado, Number(s.id)) : guardado;
    try {
      await transporte.enviar({
        para: compras.email,
        asunto: mail.asunto,
        texto: mail.texto,
        html: mail.html,
        ...(s.responder_a ? { responderA: s.responder_a } : {}),
        adjuntos: [
          { nombre: nombreArchivoCsv(Number(s.id)), contenido: aWindows1252(s.csv), tipo: 'text/csv; charset=windows-1252' },
        ],
      });
    } catch (errEnvio) {
      const error = sanitizarError(errEnvio);
      let nuevoEstado: EstadoEnvioSolicitud = estadoActual;
      if (estadoActual === 'ENVIADO') {
        // Reenviar una ya enviada: si falla, sigue ENVIADO (3.7)
        await client.query('UPDATE solicitudes_compra SET ultimo_error = $1 WHERE id = $2', [error, id]);
      } else {
        const intentos = Number(s.intentos) + 1;
        if (estadoActual === 'ERROR' || intentos >= INTENTOS_MAXIMOS) {
          nuevoEstado = 'ERROR';
          await client.query(
            `UPDATE solicitudes_compra
             SET estado_envio = 'ERROR', intentos = $1, ultimo_error = $2, proximo_intento_en = NULL
             WHERE id = $3`,
            [intentos, error, id]
          );
        } else {
          const minutos = ESPERA_MINUTOS[intentos - 1] ?? 60;
          await client.query(
            `UPDATE solicitudes_compra
             SET intentos = $1, ultimo_error = $2, proximo_intento_en = NOW() + ($3 || ' minutes')::interval
             WHERE id = $4`,
            [intentos, error, `${minutos}`, id]
          );
        }
      }
      await client.query('COMMIT');
      return { resultado: 'FALLO', estado_envio: nuevoEstado };
    }

    await client.query(
      `UPDATE solicitudes_compra
       SET estado_envio = 'ENVIADO', enviado_en = NOW(), destino = $1, ultimo_error = NULL, proximo_intento_en = NULL
       WHERE id = $2`,
      [compras.email, id]
    );
    await client.query('COMMIT');
    return { resultado: 'ENVIADO', estado_envio: 'ENVIADO' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export interface ResultadoPendientes {
  procesadas: number;
  enviadas: number;
  con_error: number;
  canceladas: number;
}

/**
 * CO1, 3.7: las solicitudes pendientes, para el disparador. Sin la función habilitada no se intenta
 * ninguna: quedan PENDIENTE. Una que falla por la base no frena a las demás.
 */
export async function procesarSolicitudesPendientes(opciones?: {
  limite?: number;
  presupuestoMs?: number;
}): Promise<ResultadoPendientes> {
  const resultado: ResultadoPendientes = { procesadas: 0, enviadas: 0, con_error: 0, canceladas: 0 };
  const compras = await estadoCompras();
  if (!compras.habilitado) return resultado;

  const limite = opciones?.limite ?? 20;
  const presupuestoMs = opciones?.presupuestoMs ?? 20000;
  const inicio = Date.now();

  const res = await pool.query(
    `SELECT id FROM solicitudes_compra
     WHERE estado_envio = 'PENDIENTE' AND (proximo_intento_en IS NULL OR proximo_intento_en <= NOW())
     ORDER BY creado_en ASC, id ASC
     LIMIT $1`,
    [limite]
  );
  for (const fila of res.rows) {
    if (Date.now() - inicio >= presupuestoMs) break;
    try {
      const r = await enviarSolicitud(Number(fila.id), { modo: 'pendiente' });
      if (r.resultado === 'NO_TOMADA' || r.resultado === 'DESHABILITADO') continue;
      resultado.procesadas++;
      if (r.resultado === 'ENVIADO') resultado.enviadas++;
      else if (r.resultado === 'FALLO') resultado.con_error++;
      else if (r.resultado === 'CANCELADA') resultado.canceladas++;
    } catch (err) {
      console.error(`No se pudo procesar la solicitud de compra ${fila.id}: ${sanitizarError(err)}`);
    }
  }
  return resultado;
}
