/**
 * Etapa CO7, 1 (D-054): qué repuestos con stock faltan, y cuáles van a faltar.
 * Es una consulta: no guarda nada. Hace siempre las mismas vueltas a la base, sin importar cuántos
 * repuestos haya.
 *
 * Los próximos preventivos salen de tres lados, sin contar dos veces la misma tarea:
 * - las intervenciones abiertas, con sus tareas sin hacer, menos lo que ya se pidió para cada una;
 * - las tareas vencidas de los planes activos que todavía no tienen su intervención;
 * - las que vienen, con la proyección del calendario (calendario.ts).
 */
import type pg from 'pg';
import { puedeVerIntervencion, type UsuarioVisibilidad } from '../intervenciones/visibilidad.ts';
import { calendarioPreventivos } from '../preventivos/calendario.ts';

export const DIAS_REPOSICION = [30, 60, 90] as const;
export type DiasReposicion = (typeof DIAS_REPOSICION)[number];

const redondear = (n: number) => Math.round(n * 1000) / 1000;

/** Las cuentas de una fila (1.1 y 1.3). Pura. */
export function calcularReposicion(d: { hay: number; minimo: number | null; ya_pedido: number; preventivos: number }) {
  const vaAQuedar = redondear(d.hay + d.ya_pedido - d.preventivos);
  // Sin mínimo en la ficha, solo se sugiere lo que falta para los preventivos
  const piso = d.minimo ?? 0;
  return {
    va_a_quedar: vaAQuedar,
    pedir: Math.max(0, redondear(piso - vaAQuedar)),
    bajo_minimo: d.minimo !== null && d.hay < d.minimo,
    justo_en_minimo: d.minimo !== null && d.hay === d.minimo,
    quedan_justos: d.hay >= piso && vaAQuedar < piso,
  };
}

/** De dónde sale cada unidad de "Próximos preventivos". */
export interface PreventivoReposicion {
  tipo: 'ABIERTA' | 'VENCIDA' | 'PROYECTADA';
  /** AAAA-MM-DD. Nula en una abierta y en una vencida por uso. */
  fecha: string | null;
  /** La fecha sale del ritmo de uso del medidor. */
  estimada: boolean;
  cantidad: number;
  /** Solo en una abierta: lo previsto y lo que ya se pidió para esa intervención. */
  previsto: number | null;
  pedido: number | null;
  /** Nulos si la persona no puede ver esa máquina: se dice que es de otro sector. */
  intervencion_id: number | null;
  plan: { id: number; nombre: string } | null;
  maquina: { id: number; codigo: string | null; nombre: string } | null;
}

type Db = pg.Pool;

/** Lo previsto y sin usar de las intervenciones abiertas, menos lo pedido y todavía no recibido para cada una. */
const SQL_ABIERTAS = `
  WITH previstos AS (
    SELECT it.intervencion_id, itr.repuesto_id, SUM(itr.cantidad_prevista) AS cantidad
    FROM intervencion_tarea_repuestos itr
    JOIN intervencion_tareas it ON it.id = itr.intervencion_tarea_id
    JOIN intervenciones i ON i.id = it.intervencion_id
    WHERE NOT it.hecha AND itr.consumo_id IS NULL
      AND i.eliminado_en IS NULL AND i.estado NOT IN ('FINALIZADA', 'CANCELADA')
    GROUP BY it.intervencion_id, itr.repuesto_id
  ), pedidos AS (
    SELECT intervencion_id, repuesto_id, SUM(cantidad) AS cantidad
    FROM pedidos_repuesto
    WHERE intervencion_id IS NOT NULL AND estado IN ('PENDIENTE', 'PEDIDO') AND repuesto_id IS NOT NULL
    GROUP BY intervencion_id, repuesto_id
  )
  SELECT p.repuesto_id, p.intervencion_id, p.cantidad AS previsto, COALESCE(pe.cantidad, 0) AS pedido,
         i.creado_por_usuario_id, i.responsable_usuario_id,
         m.id AS maquina_id, m.codigo AS maquina_codigo, m.nombre AS maquina_nombre, m.sector_id
  FROM previstos p
  JOIN repuestos r ON r.id = p.repuesto_id AND r.activo AND r.lleva_stock
  JOIN intervenciones i ON i.id = p.intervencion_id
  JOIN maquinas m ON m.id = i.maquina_id
  LEFT JOIN pedidos pe ON pe.intervencion_id = p.intervencion_id AND pe.repuesto_id = p.repuesto_id
  ORDER BY p.intervencion_id`;

/** Las tareas activas de los planes activos que usan un repuesto con stock, con lo que dice la vista de cada una. */
const SQL_TAREAS = `
  SELECT v.id AS tarea_id, v.estado, TO_CHAR(v.proxima_fecha, 'YYYY-MM-DD') AS proxima_fecha,
         (v.primera_fecha IS NULL AND v.medidor_id IS NOT NULL) AS solo_por_uso, e.fecha_estimada IS NOT NULL AS con_estimacion,
         p.id AS plan_id, p.nombre AS plan_nombre,
         m.id AS maquina_id, m.codigo AS maquina_codigo, m.nombre AS maquina_nombre, m.sector_id,
         ptr.repuesto_id, ptr.cantidad
  FROM plan_tarea_repuestos ptr
  JOIN repuestos r ON r.id = ptr.repuesto_id AND r.activo AND r.lleva_stock
  JOIN v_plan_tareas_estado v ON v.id = ptr.plan_tarea_id
  JOIN planes_mantenimiento p ON p.id = v.plan_id
  JOIN maquinas m ON m.id = p.maquina_id
  LEFT JOIN v_plan_tareas_estimacion e ON e.tarea_id = v.id
  WHERE v.activo AND p.activo AND m.activo AND v.estado <> 'INACTIVA'
  ORDER BY v.id`;

interface Ocurrencia {
  tipo: 'VENCIDA' | 'PROYECTADA';
  fecha: string | null;
  estimada: boolean;
}

/**
 * Las veces que cada tarea se va a hacer en el período. La próxima cuenta una sola vez, aunque el
 * calendario la muestre dos (por fecha y por uso), y no cuenta si ya tiene su intervención abierta.
 */
export function ocurrencias(
  tarea: { estado: string; proxima_fecha: string | null },
  eventos: readonly { fecha: string; tipo: string; estado: string | null }[]
): Ocurrencia[] {
  const proxima = eventos
    .filter((e) => e.tipo === 'PENDIENTE' || e.tipo === 'ESTIMADA')
    .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))[0];
  const lista: Ocurrencia[] = [];
  if (tarea.estado === 'VENCIDA') {
    // Si el calendario la muestra en el período, venció por uso: su fecha todavía no llegó
    lista.push({ tipo: 'VENCIDA', fecha: proxima ? null : tarea.proxima_fecha, estimada: false });
  } else if (tarea.estado !== 'EN_CURSO' && proxima) {
    lista.push({ tipo: 'PROYECTADA', fecha: proxima.fecha, estimada: proxima.tipo === 'ESTIMADA' });
  }
  for (const e of eventos) if (e.tipo === 'PREVISTA') lista.push({ tipo: 'PROYECTADA', fecha: e.fecha, estimada: false });
  return lista;
}

export async function consultarReposicion(db: Db, dias: DiasReposicion, usuario: UsuarioVisibilidad) {
  const rango = (
    await db.query(
      `SELECT TO_CHAR(hoy_instalacion(), 'YYYY-MM-DD') AS desde, TO_CHAR(hoy_instalacion() + $1::int, 'YYYY-MM-DD') AS hasta`,
      [dias]
    )
  ).rows[0] as { desde: string; hasta: string };

  const [repuestos, pedidos, abiertas, tareas, calendario] = await Promise.all([
    db.query(
      `SELECT r.id, r.codigo, r.nombre, r.unidad, r.cantidad_disponible, r.stock_minimo, p.id AS proveedor_id, p.nombre AS proveedor_nombre
       FROM repuestos r LEFT JOIN proveedores p ON p.id = r.proveedor_id AND p.activo
       WHERE r.activo AND r.lleva_stock
       ORDER BY lower(trim(r.nombre)), r.id`
    ),
    db.query(
      `SELECT pr.id, pr.repuesto_id, pr.solicitud_id, pr.cantidad, COALESCE(rec.cantidad, 0) AS recibida,
              TO_CHAR(pr.pedido_en, 'YYYY-MM-DD') AS pedido_en
       FROM pedidos_repuesto pr
       LEFT JOIN (SELECT pedido_id, SUM(cantidad) AS cantidad FROM pedido_recepciones GROUP BY pedido_id) rec ON rec.pedido_id = pr.id
       WHERE pr.intervencion_id IS NULL AND pr.estado = 'PEDIDO'
       ORDER BY pr.id`
    ),
    db.query(SQL_ABIERTAS),
    db.query(SQL_TAREAS),
    calendarioPreventivos(db, { maquinaId: null, sectorId: null, plantaId: null, sectores: null }, rango.desde, rango.hasta),
  ]);

  const agrupar = <T>(filas: readonly T[], clave: (f: T) => number): Map<number, T[]> => {
    const m = new Map<number, T[]>();
    for (const f of filas) {
      const lista = m.get(clave(f));
      if (lista) lista.push(f);
      else m.set(clave(f), [f]);
    }
    return m;
  };
  const pedidosDe = agrupar(pedidos.rows, (p) => Number(p.repuesto_id));
  const abiertasDe = agrupar(abiertas.rows, (a) => Number(a.repuesto_id));
  const tareasDe = agrupar(tareas.rows, (x) => Number(x.repuesto_id));
  const eventosDe = agrupar(calendario.eventos, (e) => e.tarea_id);

  const alcance = usuario.permisos['INTERVENCIONES_VER'];
  const veMaquina = (sector: unknown) => alcance === 'TODAS' || (alcance === 'SECTORES' && usuario.sectores.includes(Number(sector)));
  const maquina = (f: any) => ({ id: Number(f.maquina_id), codigo: (f.maquina_codigo as string | null) || null, nombre: f.maquina_nombre as string });

  const filas = repuestos.rows.map((r) => {
    const id = Number(r.id);
    const detallePedidos = (pedidosDe.get(id) ?? []).map((p) => ({
      requerimiento: Number(p.solicitud_id),
      pedido_id: Number(p.id),
      pedido_en: p.pedido_en as string,
      falta: redondear(Number(p.cantidad) - Number(p.recibida)),
    }));

    const preventivos: PreventivoReposicion[] = [];
    for (const a of abiertasDe.get(id) ?? []) {
      const cantidad = Math.max(0, redondear(Number(a.previsto) - Number(a.pedido)));
      const ve =
        alcance !== undefined &&
        puedeVerIntervencion(usuario, {
          creado_por_usuario_id: Number(a.creado_por_usuario_id),
          responsable_usuario_id: a.responsable_usuario_id === null ? null : Number(a.responsable_usuario_id),
          sector_id: Number(a.sector_id),
        });
      preventivos.push({
        tipo: 'ABIERTA',
        fecha: null,
        estimada: false,
        cantidad,
        previsto: Number(a.previsto),
        pedido: Number(a.pedido),
        intervencion_id: ve ? Number(a.intervencion_id) : null,
        plan: null,
        maquina: ve ? maquina(a) : null,
      });
    }
    const sinFecha = new Set<number>();
    for (const t of tareasDe.get(id) ?? []) {
      const ve = veMaquina(t.sector_id);
      if (t.solo_por_uso && !t.con_estimacion && t.estado !== 'VENCIDA' && t.estado !== 'EN_CURSO') sinFecha.add(Number(t.plan_id));
      for (const o of ocurrencias(t, eventosDe.get(Number(t.tarea_id)) ?? [])) {
        preventivos.push({
          ...o,
          cantidad: Number(t.cantidad),
          previsto: null,
          pedido: null,
          intervencion_id: null,
          plan: ve ? { id: Number(t.plan_id), nombre: t.plan_nombre as string } : null,
          maquina: ve ? maquina(t) : null,
        });
      }
    }
    const orden = { ABIERTA: 0, VENCIDA: 1, PROYECTADA: 2 } as const;
    preventivos.sort((a, b) => orden[a.tipo] - orden[b.tipo] || (a.fecha ?? '').localeCompare(b.fecha ?? ''));

    const cuentas = {
      hay: Number(r.cantidad_disponible),
      minimo: r.stock_minimo === null ? null : Number(r.stock_minimo),
      ya_pedido: redondear(detallePedidos.reduce((s, p) => s + p.falta, 0)),
      preventivos: redondear(preventivos.reduce((s, p) => s + p.cantidad, 0)),
    };
    return {
      repuesto: { id, codigo: (r.codigo as string | null) || null, nombre: r.nombre as string, unidad: (r.unidad as string) || 'unidad' },
      proveedor: r.proveedor_id === null ? null : { id: Number(r.proveedor_id), nombre: r.proveedor_nombre as string },
      ...cuentas,
      ...calcularReposicion(cuentas),
      /** Los planes por uso que lo necesitan y todavía no tienen una fecha estimada: no están sumados. */
      planes_sin_fecha: sinFecha.size,
      detalle: { pedidos: detallePedidos, preventivos },
    };
  });

  return { dias, desde: rango.desde, hasta: rango.hasta, repuestos: filas };
}
