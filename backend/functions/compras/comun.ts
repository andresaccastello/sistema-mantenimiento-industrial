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

export const noConfigurado = () =>
  new ErrorNegocio(409, 'COMPRAS_NO_CONFIGURADO', 'Los requerimientos de materiales no están configurados');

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

/**
 * D-051: un servicio realizado, quién lo hizo y sus horas. En un pedido sin realizar o de un material, null.
 * Los servicios realizados antes de la 038 no dicen quién.
 */
export const COLUMNAS_REALIZACION = `
    COALESCE(pr.realizado_por_texto, rz.nombre) AS realizado_por_nombre,
    hs.horas AS horas_servicio`;
export const JOIN_REALIZACION = `
  LEFT JOIN proveedores rz ON rz.id = pr.realizado_por_id
  LEFT JOIN intervencion_costos hs ON hs.pedido_id = pr.id AND hs.anulado_en IS NULL`;

export interface Realizacion {
  por: { id: number | null; nombre: string } | null;
  horas: number | null;
}

export function realizacionDePedido(row: any): Realizacion | null {
  if (row.tipo !== 'SERVICIO' || row.estado !== 'RECIBIDO') return null;
  return {
    por: row.realizado_por_nombre
      ? { id: row.realizado_por_id === null ? null : Number(row.realizado_por_id), nombre: row.realizado_por_nombre }
      : null,
    horas: row.horas_servicio === null ? null : Number(row.horas_servicio),
  };
}

/** D-054: lo que ya llegó de un pedido `pr` para stock. */
export const COLUMNA_RECIBIDA = `(SELECT SUM(rec.cantidad) FROM pedido_recepciones rec WHERE rec.pedido_id = pr.id) AS cantidad_recibida`;

/** Solo en un pedido para stock: cuánto llegó, y si alguien dijo que el resto no viene. */
export function recepcionDePedido(row: any): { recepcion?: { recibida: number; resto_no_viene: boolean } } {
  if (row.intervencion_id !== null) return {};
  return { recepcion: { recibida: Number(row.cantidad_recibida ?? 0), resto_no_viene: row.resto_no_viene_en !== null } };
}

/** Los estados de la intervención en los que se puede mandar una solicitud nueva (1.3). */
export const ESTADOS_PARA_SOLICITAR = ['EN_PROCESO', 'EN_ESPERA_REPUESTOS'];

/** Los estados en los que se puede reenviar: también FINALIZADA; nunca CANCELADA. */
export const ESTADOS_PARA_REENVIAR = ['EN_PROCESO', 'EN_ESPERA_REPUESTOS', 'FINALIZADA'];
