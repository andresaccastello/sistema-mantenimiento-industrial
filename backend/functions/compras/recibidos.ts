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

/**
 * D-050, 2: los usos sin su costo por repuesto, con el requerimiento del que salieron. Es la única
 * cuenta de lo pendiente: la usan la intervención y los reportes. Lo que mantenimiento ya tenía no
 * espera nada.
 *
 * - `solicitud_id`: la del pedido que se usó. Uno cargado al marcar una tarea no queda unido al
 *   pedido: es del requerimiento si ese repuesto se pidió en uno solo de la intervención.
 * - `recibidos`: los renglones de repuestos de ese requerimiento, asignados y sin un repuesto
 *   reconocido, de una factura o un remito interno. Cada uno cubre un uso, no se sabe cuál.
 * - `usos`: cuántos usos del requerimiento están sin su costo.
 * - `pendiente`: para que las cuentas por período cierren, los que faltan son los más nuevos.
 */
export const SQL_USOS_SIN_SU_COSTO = `(
    SELECT e.id, e.intervencion_id, e.creado_en, e.solicitud_id, rec.n AS recibidos,
           (count(*) OVER (PARTITION BY e.intervencion_id, e.solicitud_id))::int AS usos,
           row_number() OVER (PARTITION BY e.intervencion_id, e.solicitud_id ORDER BY e.id) > rec.n AS pendiente
    FROM (
      SELECT ir.id, ir.intervencion_id, ir.creado_en,
             COALESCE(
               (SELECT min(pu.solicitud_id) FROM pedidos_repuesto pu WHERE pu.consumo_id = ir.id),
               (SELECT CASE WHEN count(DISTINCT pt.solicitud_id) = 1 THEN min(pt.solicitud_id) END
                FROM pedidos_repuesto pt
                WHERE pt.intervencion_id = ir.intervencion_id AND pt.repuesto_id = ir.repuesto_id
                  AND pt.solicitud_id IS NOT NULL AND pt.estado <> 'CANCELADO'
                  AND EXISTS (SELECT 1 FROM intervencion_tarea_repuestos itr WHERE itr.consumo_id = ir.id))
             ) AS solicitud_id
      FROM intervencion_repuestos ir
      WHERE ir.costo_por_recibir AND ir.anulado_en IS NULL
        AND ir.motivo_sin_pedido IS DISTINCT FROM 'YA_DISPONIBLE'
        AND NOT ${SQL_USO_CON_COSTO_RECIBIDO}
    ) e
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS n
      FROM renglon_asignaciones a
      JOIN comprobante_renglones cr ON cr.id = a.renglon_id
      JOIN comprobantes_costo cc ON cc.id = cr.comprobante_id
      WHERE a.intervencion_id = e.intervencion_id AND cr.requerimiento = e.solicitud_id
        AND a.estado = 'ASIGNADO' AND a.tipo_gasto = 'REPUESTOS' AND a.repuesto_id IS NULL
        AND cc.tipo IN ('FC', 'RI')
    ) rec
  )`;

/**
 * D-050, 2.1: qué se sabe del costo de un uso por su requerimiento. `INCLUIDO`: llegaron tantos
 * renglones como usos. `SIN_IDENTIFICAR`: llegó una parte, y no se sabe de cuáles.
 */
export interface CostoPorRequerimiento {
  id: number;
  estado: 'INCLUIDO' | 'SIN_IDENTIFICAR';
}

/** De `solicitud_id`, `recibidos` y `usos` de SQL_USOS_SIN_SU_COSTO; nulo si no llegó nada. */
export function costoPorRequerimiento(solicitudId: unknown, recibidos: unknown, usos: unknown): CostoPorRequerimiento | null {
  if (solicitudId === null || solicitudId === undefined || Number(recibidos) === 0) return null;
  return { id: Number(solicitudId), estado: Number(recibidos) >= Number(usos) ? 'INCLUIDO' : 'SIN_IDENTIFICAR' };
}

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
    `SELECT count(*)::int AS n FROM ${SQL_USOS_SIN_SU_COSTO} u WHERE u.intervencion_id = $1 AND u.pendiente`,
    [intervencionId]
  );
  return Number(r.rows[0].n);
}

/** D-050, 1.2: lo que se sabe del costo de un requerimiento. */
export interface CostoDeSolicitud {
  comprobantes: {
    id: number;
    tipo: TipoComprobante;
    letra: string | null;
    punto_venta: number;
    numero: number;
    /** Todo lo de este requerimiento fue al stock: llegó, y no suma en la intervención. */
    al_stock: boolean;
    /** De sus renglones con este requerimiento. Nulo sin permiso para ver costos. */
    importe: number | null;
  }[];
  /** La suma de los comprobantes. Nula sin permiso para ver costos. */
  total: number | null;
  /** Los renglones con este requerimiento que espera decidir una persona. */
  por_revisar: number;
}

/**
 * D-050: los renglones recibidos `cr` (con su asignación `a`) que son del requerimiento `s`. Uno por revisar
 * puede no tener intervención: cuenta por su número de requerimiento. Uno para stock (D-054) tampoco
 * tiene, ni él ni sus renglones.
 */
const SQL_RENGLON_DEL_REQUERIMIENTO = `cr.requerimiento = s.id
       AND (a.estado = 'PENDIENTE' AND (a.intervencion_id IS NULL OR a.intervencion_id = s.intervencion_id)
            OR a.estado IN ('ASIGNADO', 'STOCK') AND a.intervencion_id IS NOT DISTINCT FROM s.intervencion_id)`;

/** CO6, 1.2: del requerimiento `s` no llegó ninguna factura, ni hay una por revisar. */
export const SQL_SIN_FACTURA = `NOT EXISTS (
    SELECT 1 FROM comprobante_renglones cr JOIN renglon_asignaciones a ON a.renglon_id = cr.id
    WHERE ${SQL_RENGLON_DEL_REQUERIMIENTO}
  )`;

/** El costo de cada requerimiento, por su número. Los que no tienen nada también están. */
export async function costosDeSolicitudes(db: Db, ids: number[], veCostos: boolean): Promise<Map<number, CostoDeSolicitud>> {
  const costos = new Map<number, CostoDeSolicitud>(
    ids.map((id) => [id, { comprobantes: [], total: veCostos ? 0 : null, por_revisar: 0 }])
  );
  if (ids.length === 0) return costos;
  const r = await db.query(
    `SELECT s.id AS solicitud_id, c.id, c.tipo, c.letra, c.punto_venta, c.numero,
            count(*) FILTER (WHERE a.estado = 'PENDIENTE')::int AS por_revisar,
            count(*) FILTER (WHERE a.estado <> 'PENDIENTE')::int AS llegaron,
            count(*) FILTER (WHERE a.estado = 'ASIGNADO')::int AS asignados,
            COALESCE(SUM(cr.costo_total) FILTER (WHERE a.estado <> 'PENDIENTE'), 0) AS importe
     FROM solicitudes_compra s
     JOIN comprobante_renglones cr ON cr.requerimiento = s.id
     JOIN comprobantes_costo c ON c.id = cr.comprobante_id
     JOIN renglon_asignaciones a ON a.renglon_id = cr.id
     WHERE s.id = ANY($1::bigint[])
       AND ${SQL_RENGLON_DEL_REQUERIMIENTO}
     GROUP BY s.id, c.id
     ORDER BY c.fecha, c.id`,
    [ids]
  );
  const centavos = new Map<number, number>();
  for (const f of r.rows) {
    const solicitud = Number(f.solicitud_id);
    const costo = costos.get(solicitud)!;
    costo.por_revisar += Number(f.por_revisar);
    if (Number(f.llegaron) === 0) continue;
    const importe = Number(f.importe);
    centavos.set(solicitud, (centavos.get(solicitud) ?? 0) + Math.round(importe * 100));
    costo.comprobantes.push({
      id: Number(f.id),
      tipo: f.tipo,
      letra: f.letra || null,
      punto_venta: Number(f.punto_venta),
      numero: Number(f.numero),
      al_stock: Number(f.asignados) === 0,
      importe: veCostos ? importe : null,
    });
  }
  if (veCostos) for (const [id, c] of centavos) costos.get(id)!.total = c / 100;
  return costos;
}
