import type pg from 'pg';
import { ErrorNegocio } from '../intervenciones/errores.ts';
import type { UsuarioVisibilidad } from '../intervenciones/visibilidad.ts';
import { permisosCostos, validarDecimal } from '../intervencionCostos.ts';
import { validarIdCuerpo } from '../repuestos/validaciones.ts';
import { textoOpcional } from '../preventivos/validaciones.ts';

/**
 * Etapa CO5 (D-051): los trabajos de terceros van por requerimiento.
 * Quién hizo un servicio, cuándo, y sus horas: un renglón de mano de obra sin importe, unido a su pedido.
 */

const invalido = (mensaje: string, campo?: string) =>
  new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje, campo ? { campo } : undefined);

/** Quién hizo el trabajo: del catálogo (`id`) o un texto libre (`id` null). */
export interface QuienHizo {
  id: number | null;
  nombre: string;
}

/** Un trabajo ya hecho, como llega en `servicios_realizados`. */
export interface ServicioCuerpo {
  descripcion: string;
  quien: { id: number } | { nombre: string };
  /** YYYY-MM-DD; null, hoy. */
  fecha: string | null;
  horas: number | null;
  observacion: string | null;
}

const presente = (v: unknown) => v !== undefined && v !== null;

/** `realizado_por_id` o `realizado_por_nombre`; ninguno, null; los dos, 422. */
export function quienDelCuerpo(b: Record<string, unknown>): ServicioCuerpo['quien'] | null {
  const nombre = textoOpcional(b.realizado_por_nombre, 'realizado_por_nombre', 150);
  if (presente(b.realizado_por_id)) {
    if (nombre !== null) throw invalido('Quién vino se elige de la lista o se escribe: no las dos cosas', 'realizado_por');
    return { id: validarIdCuerpo(b.realizado_por_id, 'DATOS_INVALIDOS', 'realizado_por_id') };
  }
  return nombre === null ? null : { nombre };
}

/** Las horas de un servicio: opcionales, mayores que 0 y con las mismas reglas que las de la gente de la empresa. */
export function horasDelCuerpo(valor: unknown): number | null {
  if (!presente(valor)) return null;
  const horas = validarDecimal(valor, 'horas', { decimales: 2, maxAbs: 1000 });
  if (horas <= 0) throw invalido('Las horas deben ser mayores que 0', 'horas');
  return horas;
}

function fechaDelCuerpo(valor: unknown): string | null {
  if (!presente(valor)) return null;
  const f = typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor) ? new Date(`${valor}T00:00:00Z`) : null;
  if (f === null || Number.isNaN(f.getTime()) || f.toISOString().slice(0, 10) !== valor) {
    throw invalido('La fecha del trabajo debe ser una fecha YYYY-MM-DD', 'fecha');
  }
  return valor;
}

/** `servicios_realizados`: los trabajos que ya se hicieron. Sin decir quién vino, 422. */
export function validarServicios(valor: unknown): ServicioCuerpo[] {
  if (!presente(valor)) return [];
  if (!Array.isArray(valor)) throw invalido('servicios_realizados debe ser una lista');
  return valor.map((v) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw invalido('Cada trabajo realizado debe ser un objeto');
    const s = v as Record<string, unknown>;
    const descripcion = textoOpcional(s.descripcion, 'descripcion', 200);
    if (descripcion === null || descripcion.length < 3) {
      throw invalido('Contá qué trabajo se hizo, con al menos 3 caracteres', 'descripcion');
    }
    const quien = quienDelCuerpo(s);
    if (quien === null) throw invalido('Indicá quién hizo el trabajo', 'realizado_por');
    return {
      descripcion,
      quien,
      fecha: fechaDelCuerpo(s.fecha),
      horas: horasDelCuerpo(s.horas),
      observacion: textoOpcional(s.observacion, 'observacion', 500),
    };
  });
}

/** El proveedor del catálogo, bloqueado con FOR SHARE. El que ya tenía el pedido vale aunque hoy esté inactivo. */
export async function resolverQuien(
  client: pg.PoolClient,
  quien: ServicioCuerpo['quien'],
  sugeridoId: number | null = null
): Promise<QuienHizo> {
  if ('nombre' in quien) return { id: null, nombre: quien.nombre };
  const r = await client.query('SELECT id, nombre, activo FROM proveedores WHERE id = $1 FOR SHARE', [quien.id]);
  if (r.rows.length === 0 || (!r.rows[0].activo && quien.id !== sugeridoId)) {
    throw new ErrorNegocio(422, 'PROVEEDOR_INVALIDO', 'El proveedor no existe o está inactivo');
  }
  return { id: quien.id, nombre: r.rows[0].nombre };
}

/** Las horas llevan el permiso de los costos, según el estado de la intervención (tabla 4.1 de los costos). */
export function autorizarHoras(usuario: UsuarioVisibilidad, intervencion: { estado: string }): void {
  if (intervencion.estado === 'PENDIENTE' || intervencion.estado === 'CANCELADA') {
    throw new ErrorNegocio(409, 'ESTADO_NO_PERMITE_COSTOS', 'El estado de la intervención no permite cargar horas');
  }
  if (!permisosCostos(usuario, intervencion).puede_registrar) {
    throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No tiene permiso para cargar horas en esta intervención');
  }
}

/** El renglón de horas del servicio: mano de obra de un tercero, sin importe (D-048). */
export async function insertarHorasServicio(
  client: pg.PoolClient,
  d: {
    intervencionId: number;
    pedidoId: number;
    quien: QuienHizo;
    horas: number;
    descripcion: string;
    motivo: string | null;
    usuarioId: number;
  }
): Promise<number> {
  const r = await client.query(
    `INSERT INTO intervencion_costos (
       intervencion_id, tipo, descripcion, importe, motivo, proveedor_id, proveedor_texto, horas, pedido_id, registrado_por_usuario_id
     ) VALUES ($1, 'MANO_OBRA', $2, 0, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      d.intervencionId,
      d.descripcion,
      d.motivo,
      d.quien.id,
      d.quien.id === null ? d.quien.nombre : null,
      d.horas,
      d.pedidoId,
      d.usuarioId,
    ]
  );
  return Number(r.rows[0].id);
}
