import type pg from 'pg';
import { ErrorNegocio } from '../intervenciones/errores.ts';
import { registrarAuditoria } from '../intervenciones/auditoria.ts';
import { estadoCompras } from './comun.ts';
import { estadoEmail } from '../avisos/transporteEmail.ts';

/**
 * Etapa CO6, 4.2 (D-053): quién hizo el trabajo sale de lo cargado.
 * Con el circuito activado se calcula con los servicios y las horas de la intervención; apagado, vale lo
 * que se contesta. Todo corre con la intervención ya bloqueada por quien llama.
 */

export const EJECUCIONES = ['INTERNA', 'EXTERNA', 'MIXTA'] as const;
export type Ejecucion = (typeof EJECUCIONES)[number];

export const esEjecucion = (v: unknown): v is Ejecucion => (EJECUCIONES as readonly unknown[]).includes(v);

/** Los trabajos de afuera de una intervención: los servicios realizados, y los enviados sin cancelar. */
const SQL_CON_SERVICIOS = `EXISTS (
    SELECT 1 FROM pedidos_repuesto pr
    WHERE pr.intervencion_id = $1 AND pr.tipo = 'SERVICIO'
      AND (pr.estado = 'RECIBIDO' OR (pr.solicitud_id IS NOT NULL AND pr.estado <> 'CANCELADO'))
  )`;

const SQL_CON_HORAS_INTERNAS = `EXISTS (
    SELECT 1 FROM intervencion_costos ic
    WHERE ic.intervencion_id = $1 AND ic.tipo = 'MANO_OBRA' AND ic.usuario_id IS NOT NULL AND ic.anulado_en IS NULL
  )`;

export interface DatosDeCierre {
  /** El circuito de compras está activado. */
  habilitado: boolean;
  /** Pedidos sin recibir que no dejan cerrar: un servicio ya enviado no frena (CO5, 5). */
  pedidosAbiertos: number;
  servicios: boolean;
  horas: boolean;
}

/**
 * Todo lo que hace falta para cerrar, en una sola consulta: corre con la máquina bloqueada, y cada ida y vuelta
 * alarga la espera de quien finaliza otra intervención de la misma máquina.
 */
export async function leerDatosDeCierre(client: pg.PoolClient, intervencionId: number): Promise<DatosDeCierre> {
  const r = (
    await client.query(
      `SELECT COALESCE(c.compras_email, '') <> '' AS con_email,
              (SELECT count(*)::int FROM pedidos_repuesto p
               WHERE p.intervencion_id = $1 AND p.estado IN ('PENDIENTE', 'PEDIDO')) AS abiertos,
              (SELECT count(*)::int FROM pedidos_repuesto p
               WHERE p.intervencion_id = $1 AND p.tipo = 'SERVICIO' AND p.estado = 'PEDIDO'
                 AND p.solicitud_id IS NOT NULL) AS servicios_enviados,
              ${SQL_CON_SERVICIOS} AS servicios, ${SQL_CON_HORAS_INTERNAS} AS horas
       FROM (SELECT 1) x LEFT JOIN configuracion_sistema c ON c.id = 1`,
      [intervencionId]
    )
  ).rows[0];
  const habilitado = r.con_email && estadoEmail().configurado;
  return {
    habilitado,
    pedidosAbiertos: r.abiertos - (habilitado ? r.servicios_enviados : 0),
    servicios: r.servicios,
    horas: r.horas,
  };
}

/**
 * El valor que se guarda al finalizar o al resolver ahora. `servicioNuevo`: el cierre trae además un trabajo
 * de afuera, que se crea después en la misma transacción.
 */
export function resolverEjecucion(datos: DatosDeCierre, valor: unknown, servicioNuevo: boolean): Ejecucion {
  const vino = valor !== undefined && valor !== null;
  const requerida = (mensaje: string) => new ErrorNegocio(422, 'EJECUCION_REQUERIDA', mensaje);
  if (vino && !esEjecucion(valor)) throw requerida('Debe indicar si la ejecución fue INTERNA, EXTERNA o MIXTA');

  if (!datos.habilitado) {
    if (!vino) throw requerida('Debe indicar si la ejecución fue INTERNA, EXTERNA o MIXTA');
    return valor as Ejecucion;
  }
  if (!datos.servicios && !servicioNuevo) return 'INTERNA';
  if (datos.horas) return 'MIXTA';
  if (!vino) throw requerida('Indicá si también trabajó gente de la empresa');
  // INTERNA contradice al servicio cargado: trabajó gente de la empresa, y también alguien de afuera
  return valor === 'EXTERNA' ? 'EXTERNA' : 'MIXTA';
}

async function cambiar(
  client: pg.PoolClient,
  d: { intervencionId: number; de: Ejecucion[]; a: Ejecucion; motivo: string | null; usuarioId: number }
): Promise<void> {
  const r = await client.query('SELECT estado, ejecucion FROM intervenciones WHERE id = $1 FOR UPDATE', [d.intervencionId]);
  const i = r.rows[0];
  if (!i || i.estado !== 'FINALIZADA' || !d.de.includes(i.ejecucion)) return;
  await client.query('UPDATE intervenciones SET ejecucion = $1, actualizado_en = NOW() WHERE id = $2', [d.a, d.intervencionId]);
  await registrarAuditoria(client, {
    intervencionId: d.intervencionId,
    tipoEvento: 'OTRO',
    campo: 'ejecucion',
    valorAnterior: i.ejecucion,
    valorNuevo: d.a,
    motivo: d.motivo,
    usuarioId: d.usuarioId,
  });
}

/** Ya finalizada, se cargó lo que faltaba: un trabajo de afuera en una INTERNA, u horas propias en una EXTERNA. */
export async function sumarEjecucion(
  client: pg.PoolClient,
  d: { intervencionId: number; trabajo: 'DE_AFUERA' | 'PROPIO'; motivo: string | null; usuarioId: number }
): Promise<void> {
  if (!(await estadoCompras(client)).habilitado) return;
  await cambiar(client, { ...d, de: [d.trabajo === 'DE_AFUERA' ? 'INTERNA' : 'EXTERNA'], a: 'MIXTA' });
}

/** Ya finalizada, se canceló un servicio: si no queda ningún otro, no trabajó nadie de afuera. */
export async function ejecucionSinServicio(
  client: pg.PoolClient,
  d: { intervencionId: number; motivo: string; usuarioId: number }
): Promise<void> {
  if (!(await estadoCompras(client)).habilitado) return;
  const r = await client.query(`SELECT ${SQL_CON_SERVICIOS} AS servicios`, [d.intervencionId]);
  if (r.rows[0].servicios) return;
  await cambiar(client, { ...d, de: ['EXTERNA', 'MIXTA'], a: 'INTERNA' });
}
