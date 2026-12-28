/**
 * Etapa CO3, 5.5 (D-048): lo que llegó del sistema contable para una intervención, y los usos que
 * todavía esperan su costo. Lo usan GET /:id/costos, GET /:id/repuestos y los reportes.
 */
import type pg from 'pg';
import type { EstadoAsignacion, MotivoPendiente, TipoGasto } from './asignarCostos.ts';
import type { TipoComprobante } from './leerCostos.ts';

type Db = Pick<pg.Pool | pg.PoolClient, 'query'>;

/** El costo del uso `ir` ya llegó: hay un renglón asignado a su intervención con el mismo repuesto. */
export const SQL_USO_CON_COSTO_RECIBIDO = `EXISTS (
    SELECT 1 FROM renglon_asignaciones ar
    WHERE ar.intervencion_id = ir.intervencion_id AND ar.repuesto_id = ir.repuesto_id AND ar.estado = 'ASIGNADO'
  )`;

/** El uso `ir` espera su costo. Lo que mantenimiento ya tenía no espera nada. */
export const SQL_USO_ESPERA_COSTO = `(
    ir.costo_por_recibir AND ir.anulado_en IS NULL
    AND ir.motivo_sin_pedido IS DISTINCT FROM 'YA_DISPONIBLE'
    AND NOT ${SQL_USO_CON_COSTO_RECIBIDO}
  )`;

export interface CostoRecibido {
  renglon_id: number;
  comprobante: {
    id: number;
    tipo: TipoComprobante;
    letra: string | null;
    punto_venta: number;
    numero: number;
    fecha: string;
    /** El del catálogo, si se reconoció. */
    proveedor: { id: number; nombre: string } | null;
    /** Como vino en el archivo. */
    proveedor_nombre: string | null;
  };
  descripcion: string;
  articulo_codigo: string | null;
  repuesto: { id: number; codigo: string | null; nombre: string } | null;
  cantidad: number;
  tipo_gasto: TipoGasto;
  estado: EstadoAsignacion;
  motivo_pendiente: MotivoPendiente | null;
  manual: boolean;
  /** Nulo sin permiso para ver costos. */
  importe: number | null;
}

/** Los renglones asignados a la intervención y los que están por revisar para ella. */
export async function recibidosDeIntervencion(db: Db, intervencionId: number, veCostos: boolean): Promise<CostoRecibido[]> {
  const r = await db.query(
    `SELECT a.renglon_id, a.estado, a.motivo_pendiente, a.tipo_gasto, a.manual,
            c.id AS comprobante_id, c.tipo, c.letra, c.punto_venta, c.numero, to_char(c.fecha, 'YYYY-MM-DD') AS fecha,
            p.id AS proveedor_id, p.nombre AS proveedor_catalogo, c.proveedor_nombre,
            r.descripcion, r.articulo_codigo, r.cantidad, r.costo_total,
            rep.id AS repuesto_id, rep.codigo AS repuesto_codigo, rep.nombre AS repuesto_nombre
     FROM renglon_asignaciones a
     JOIN comprobante_renglones r ON r.id = a.renglon_id
     JOIN comprobantes_costo c ON c.id = r.comprobante_id
     LEFT JOIN proveedores p ON p.id = c.proveedor_id
     LEFT JOIN repuestos rep ON rep.id = a.repuesto_id
     WHERE a.intervencion_id = $1 AND a.estado IN ('ASIGNADO', 'PENDIENTE')
     ORDER BY c.fecha, c.id, r.orden`,
    [intervencionId]
  );
  return r.rows.map((f) => ({
    renglon_id: Number(f.renglon_id),
    comprobante: {
      id: Number(f.comprobante_id),
      tipo: f.tipo,
      letra: f.letra || null,
      punto_venta: Number(f.punto_venta),
      numero: Number(f.numero),
      fecha: f.fecha,
      proveedor: f.proveedor_id === null ? null : { id: Number(f.proveedor_id), nombre: f.proveedor_catalogo },
      proveedor_nombre: f.proveedor_nombre ?? null,
    },
    descripcion: f.descripcion,
    articulo_codigo: f.articulo_codigo ?? null,
    repuesto: f.repuesto_id === null ? null : { id: Number(f.repuesto_id), codigo: f.repuesto_codigo || null, nombre: f.repuesto_nombre },
    cantidad: Number(f.cantidad),
    tipo_gasto: f.tipo_gasto,
    estado: f.estado,
    motivo_pendiente: f.motivo_pendiente ?? null,
    manual: Boolean(f.manual),
    importe: veCostos ? Number(f.costo_total) : null,
  }));
}

/** Cuántos usos de la intervención esperan su costo. */
export async function costosPendientes(db: Db, intervencionId: number): Promise<number> {
  const r = await db.query(
    `SELECT count(*)::int AS n FROM intervencion_repuestos ir WHERE ir.intervencion_id = $1 AND ${SQL_USO_ESPERA_COSTO}`,
    [intervencionId]
  );
  return Number(r.rows[0].n);
}
