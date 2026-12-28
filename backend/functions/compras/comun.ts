import type pg from 'pg';
import { pool } from '../db.ts';
import { estadoEmail } from '../avisos/transporteEmail.ts';
import { ErrorNegocio } from '../intervenciones/errores.ts';

/** CO1, 1.2: la función está habilitada con email de compras y con el correo configurado. */
export interface EstadoCompras {
  email: string | null;
  correo_configurado: boolean;
  habilitado: boolean;
}

export async function estadoCompras(db: Pick<pg.Pool | pg.PoolClient, 'query'> = pool): Promise<EstadoCompras> {
  const res = await db.query('SELECT compras_email FROM configuracion_sistema WHERE id = 1');
  const email: string | null = res.rows[0]?.compras_email ?? null;
  const correoConfigurado = estadoEmail().configurado;
  return { email, correo_configurado: correoConfigurado, habilitado: Boolean(email) && correoConfigurado };
}

/** CO3, 1.2 y 1.4 (D-048): con el circuito activado, los importes no se cargan a mano. */
export const costoDelSistemaContable = (status: 409 | 422, mensaje: string, campo?: string) =>
  new ErrorNegocio(status, 'COSTO_DEL_SISTEMA_CONTABLE', mensaje, campo ? { campo } : undefined);

export type EstadoEnvioSolicitud = 'PENDIENTE' | 'ENVIADO' | 'ERROR';

/** CO1, 3.3: la solicitud de un pedido, de las columnas `solicitud_id`, `solicitud_estado_envio` y `solicitud_enviado_en`. */
export function solicitudDePedido(row: any): { id: number; estado_envio: EstadoEnvioSolicitud; enviado_en: string | null } | null {
  if (row.solicitud_id === null || row.solicitud_id === undefined) return null;
  return {
    id: Number(row.solicitud_id),
    estado_envio: row.solicitud_estado_envio,
    enviado_en: row.solicitud_enviado_en ? new Date(row.solicitud_enviado_en).toISOString() : null,
  };
}

/** Los estados de la intervención en los que se puede mandar una solicitud nueva (1.3). */
export const ESTADOS_PARA_SOLICITAR = ['EN_PROCESO', 'EN_ESPERA_REPUESTOS'];

/** Los estados en los que se puede reenviar: también FINALIZADA; nunca CANCELADA. */
export const ESTADOS_PARA_REENVIAR = ['EN_PROCESO', 'EN_ESPERA_REPUESTOS', 'FINALIZADA'];
