/**
 * Etapa CO3 (D-048): guarda a qué intervención va cada renglón recibido. Las reglas están en
 * asignarCostos.ts; acá se lee lo que hay, se clasifica y se guarda lo que cambió, con su historial.
 *
 * Todo corre dentro de la transacción de quien llama. El orden de los bloqueos es siempre el mismo
 * (5.3): el de la importación, las intervenciones por id y los repuestos por id.
 */
import type pg from 'pg';
import { registrarAuditoria } from '../intervenciones/auditoria.ts';
import { recalcularCostosIntervencion } from '../intervenciones/costos.ts';
import { usuarioSistemaId } from '../intervenciones/notificaciones.ts';
import { cambiarCosto } from '../repuestos/stock.ts';
import {
  clasificarRenglones,
  compararRenglones,
  esTransporte,
  normalizarCodigo,
  textoHistorial,
  tipoGastoAutomatico,
  ultimosCostos,
  type ContextoIntervencion,
  type DecisionRenglon,
  type EstadoAsignacion,
  type MotivoPendiente,
  type RenglonEvaluar,
  type ResultadoAsignacion,
  type TipoGasto,
} from './asignarCostos.ts';

/** El campo del historial con lo recibido: la API le saca el importe a quien no ve costos. */
export const CAMPO_COSTO_RECIBIDO = 'costo_recibido';

/** 4.1 de la CO2 y 5.3: una importación o una decisión por vez. Va antes que cualquier otro bloqueo. */
export async function bloquearImportaciones(client: pg.PoolClient): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('importaciones_costos'))`);
}

/** Bloquea las intervenciones por id y devuelve las que existen, con si están eliminadas. */
export async function bloquearIntervencionesOrdenadas(
  client: pg.PoolClient,
  ids: Iterable<number>
): Promise<Map<number, { eliminada: boolean }>> {
  const lista = [...new Set(ids)].sort((a, b) => a - b);
  if (lista.length === 0) return new Map();
  const r = await client.query(
    'SELECT id, eliminado_en FROM intervenciones WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE',
    [lista]
  );
  return new Map(r.rows.map((i) => [Number(i.id), { eliminada: i.eliminado_en !== null }]));
}

export interface AsignacionGuardada {
  estado: EstadoAsignacion;
  motivo_pendiente: MotivoPendiente | null;
  intervencion_id: number | null;
  repuesto_id: number | null;
  tipo_gasto: TipoGasto;
  manual: boolean;
}

export interface RenglonCargado {
  renglon: RenglonEvaluar;
  /** Lo guardado, o nulo si todavía no tiene asignación. */
  previa: AsignacionGuardada | null;
}

/**
 * Los renglones con lo que hace falta para clasificarlos. `intervencion_id` es la del renglón, si no
 * está eliminada, o si no la de su requerimiento (regla 2). Si las dos valen y son distintas, ninguna,
 * y `no_coincide` dice cuáles son (9.2). `repuesto`, el del catálogo que hoy tiene
 * ese código, o el que se reconoció al importar; en uno asignado a mano, el que eligió la persona.
 *
 * D-054: si el requerimiento es para stock y no dice una intervención válida, `para_stock`. Ahí el
 * repuesto tiene que llevar stock; sin código, es el que se pidió si era lo único, acá y en la factura.
 */
export async function cargarRenglones(
  db: Pick<pg.PoolClient, 'query'>,
  condicion: string,
  params: unknown[]
): Promise<RenglonCargado[]> {
  const res = await db.query(
    `SELECT r.id, r.orden, r.articulo_codigo, r.descripcion, r.cantidad, r.costo_unitario, r.costo_total, r.requerimiento,
            c.tipo, c.letra, c.punto_venta, c.numero, c.proveedor_cuit, to_char(c.fecha, 'YYYY-MM-DD') AS fecha, c.proveedor_id,
            CASE WHEN i1.eliminado_en IS NULL THEN i1.id END AS del_renglon,
            CASE WHEN i2.eliminado_en IS NULL THEN i2.id END AS del_requerimiento,
            (sc.id IS NOT NULL AND sc.intervencion_id IS NULL) AS req_stock, r.comprobante_id,
            rep.id AS rep_id, rep.lleva_stock,
            a.renglon_id AS a_id, a.estado, a.motivo_pendiente, a.intervencion_id AS a_intervencion_id,
            a.repuesto_id AS a_repuesto_id, a.tipo_gasto, a.manual, a.motivo
     FROM comprobante_renglones r
     JOIN comprobantes_costo c ON c.id = r.comprobante_id
     LEFT JOIN renglon_asignaciones a ON a.renglon_id = r.id
     LEFT JOIN intervenciones i1 ON i1.id = r.intervencion_id
     LEFT JOIN solicitudes_compra sc ON sc.id = r.requerimiento
     LEFT JOIN intervenciones i2 ON i2.id = sc.intervencion_id
     LEFT JOIN repuestos rc ON upper(trim(rc.codigo_externo)) = upper(trim(r.articulo_codigo))
     LEFT JOIN repuestos rep ON rep.id =
       CASE WHEN a.manual AND a.estado IN ('ASIGNADO', 'STOCK') THEN a.repuesto_id ELSE COALESCE(rc.id, r.repuesto_id) END
     WHERE ${condicion}`,
    params
  );
  if (res.rows.length === 0) return [];

  // Los pedidos de los requerimientos, para el tipo del gasto (2.3)
  const requerimientos = [...new Set(res.rows.filter((r) => r.requerimiento !== null).map((r) => Number(r.requerimiento)))];
  const pedidos = new Map<number, RenglonEvaluar['pedidos']>();
  if (requerimientos.length > 0) {
    const p = await db.query(
      `SELECT pr.solicitud_id, pr.tipo, COALESCE(pr.descripcion, rep.nombre) AS descripcion
       FROM pedidos_repuesto pr
       LEFT JOIN repuestos rep ON rep.id = pr.repuesto_id
       WHERE pr.solicitud_id = ANY($1::bigint[])`,
      [requerimientos]
    );
    for (const f of p.rows) {
      const solicitud = Number(f.solicitud_id);
      pedidos.set(solicitud, [...(pedidos.get(solicitud) ?? []), { descripcion: f.descripcion ?? '', tipo: f.tipo }]);
    }
  }

  const unicos = await repuestosUnicos(db, res.rows.filter((r) => r.req_stock));

  const idONull = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return res.rows.map((r) => {
    let decision: DecisionRenglon | null = null;
    if (r.manual && r.estado === 'ASIGNADO') {
      decision = {
        estado: 'ASIGNADO',
        intervencion_id: Number(r.a_intervencion_id),
        tipo_gasto: r.tipo_gasto,
        repuesto_id: idONull(r.a_repuesto_id),
      };
    } else if (r.manual && r.estado === 'STOCK') {
      decision = { estado: 'STOCK', tipo_gasto: r.tipo_gasto, repuesto_id: idONull(r.a_repuesto_id) };
    } else if (r.manual) {
      decision = { estado: 'DESCARTADO', motivo: r.motivo };
    }
    const delRenglon = idONull(r.del_renglon);
    const delRequerimiento = idONull(r.del_requerimiento);
    const reqStock = Boolean(r.req_stock);
    const noCoincide = delRenglon !== null && (reqStock || (delRequerimiento !== null && delRenglon !== delRequerimiento));
    const paraStock = reqStock && !noCoincide;
    let repuesto = r.rep_id === null ? null : { id: Number(r.rep_id), lleva_stock: Boolean(r.lleva_stock) };
    if (paraStock && decision === null) {
      if (repuesto && !repuesto.lleva_stock) repuesto = null;
      else repuesto ??= unicos.get(Number(r.id)) ?? null;
    }
    return {
      renglon: {
        id: Number(r.id),
        orden: Number(r.orden),
        comprobante: {
          tipo: r.tipo,
          letra: r.letra,
          punto_venta: Number(r.punto_venta),
          numero: Number(r.numero),
          proveedor_cuit: r.proveedor_cuit,
          fecha: r.fecha,
          proveedor_id: idONull(r.proveedor_id),
        },
        intervencion_id: noCoincide ? null : (delRenglon ?? delRequerimiento),
        no_coincide: noCoincide
          ? { intervencion: delRenglon, requerimiento: Number(r.requerimiento), intervencion_requerimiento: delRequerimiento }
          : null,
        ...(paraStock ? { para_stock: true } : {}),
        articulo_codigo: r.articulo_codigo ?? null,
        descripcion: r.descripcion,
        cantidad: Number(r.cantidad),
        costo_unitario: Number(r.costo_unitario),
        costo_total: Number(r.costo_total),
        repuesto,
        pedidos: r.requerimiento === null ? [] : (pedidos.get(Number(r.requerimiento)) ?? []),
        decision,
      },
      previa:
        r.a_id === null
          ? null
          : {
              estado: r.estado,
              motivo_pendiente: r.motivo_pendiente ?? null,
              intervencion_id: idONull(r.a_intervencion_id),
              repuesto_id: idONull(r.a_repuesto_id),
              tipo_gasto: r.tipo_gasto,
              manual: Boolean(r.manual),
            },
    };
  });
}

/**
 * D-054: por renglón, el repuesto que no hace falta decir. El requerimiento para stock tiene un solo
 * renglón sin cancelar, y el comprobante un solo renglón de material: es ese. No vale en una nota de crédito.
 */
async function repuestosUnicos(
  db: Pick<pg.PoolClient, 'query'>,
  filas: any[]
): Promise<Map<number, { id: number; lleva_stock: boolean }>> {
  const unicos = new Map<number, { id: number; lleva_stock: boolean }>();
  const candidatas = filas.filter((r) => r.rep_id === null && r.tipo !== 'NC' && !esTransporte(r));
  if (candidatas.length === 0) return unicos;
  const pedidos = await db.query(
    `SELECT pr.solicitud_id, min(pr.repuesto_id) AS repuesto_id
     FROM pedidos_repuesto pr JOIN repuestos rep ON rep.id = pr.repuesto_id AND rep.lleva_stock
     WHERE pr.solicitud_id = ANY($1::bigint[]) AND pr.estado <> 'CANCELADO'
     GROUP BY pr.solicitud_id HAVING count(*) = 1`,
    [[...new Set(candidatas.map((r) => Number(r.requerimiento)))]]
  );
  const pedido = new Map(pedidos.rows.map((p) => [Number(p.solicitud_id), Number(p.repuesto_id)]));
  const hermanos = await db.query(
    'SELECT comprobante_id, articulo_codigo, descripcion FROM comprobante_renglones WHERE comprobante_id = ANY($1::bigint[])',
    [[...new Set(candidatas.map((r) => Number(r.comprobante_id)))]]
  );
  const materiales = new Map<number, number>();
  for (const h of hermanos.rows) {
    if (!esTransporte(h)) materiales.set(Number(h.comprobante_id), (materiales.get(Number(h.comprobante_id)) ?? 0) + 1);
  }
  for (const r of candidatas) {
    const repuestoId = pedido.get(Number(r.requerimiento));
    if (repuestoId !== undefined && materiales.get(Number(r.comprobante_id)) === 1) {
      unicos.set(Number(r.id), { id: repuestoId, lleva_stock: true });
    }
  }
  return unicos;
}

/** Lo que la intervención ya tiene, sin los renglones recibidos. */
export async function contextoIntervencion(
  db: Pick<pg.PoolClient, 'query'>,
  intervencionId: number
): Promise<ContextoIntervencion> {
  const r = (
    await db.query(
      `SELECT
         (SELECT COALESCE(SUM(importe), 0) FROM v_gastos_intervencion WHERE intervencion_id = $1 AND origen <> 'RECIBIDO') AS total,
         (SELECT COALESCE(SUM(importe), 0) FROM v_gastos_intervencion
           WHERE intervencion_id = $1 AND origen <> 'RECIBIDO' AND tipo = 'REPUESTOS') AS repuestos,
         (SELECT COALESCE(array_agg(DISTINCT repuesto_id::text), '{}') FROM v_gastos_intervencion
           WHERE intervencion_id = $1 AND origen = 'USO' AND importe > 0) AS con_uso,
         (SELECT COALESCE(array_agg(DISTINCT proveedor_id::text), '{}') FROM v_gastos_intervencion
           WHERE intervencion_id = $1 AND origen = 'COSTO' AND importe > 0 AND proveedor_id IS NOT NULL) AS con_costo`,
      [intervencionId]
    )
  ).rows[0];
  return {
    total_base: Number(r.total),
    repuestos_base: Number(r.repuestos),
    repuestos_con_importe: r.con_uso.map(Number),
    proveedores_con_importe: r.con_costo.map(Number),
  };
}

const ETIQUETA_GASTO: Record<TipoGasto, string> = {
  REPUESTOS: 'repuestos',
  SERVICIO_EXTERNO: 'servicio externo',
  TRANSPORTE: 'transporte',
  OTRO: 'otro',
};

export interface CambioAsignacion {
  renglon: RenglonEvaluar;
  previa: AsignacionGuardada | null;
  nueva: ResultadoAsignacion;
}

/**
 * Guarda una asignación, si cambió, y lo anota en el historial de las intervenciones que toca.
 * Devuelve false si no cambió nada: no se escribe.
 */
export async function guardarAsignacion(
  client: pg.PoolClient,
  { renglon, previa, nueva }: CambioAsignacion,
  autorId: number,
  motivo: string | null = null
): Promise<boolean> {
  const cambioDonde =
    previa === null ||
    previa.estado !== nueva.estado ||
    previa.motivo_pendiente !== nueva.motivo_pendiente ||
    previa.intervencion_id !== nueva.intervencion_id;
  const cambioTipo = previa !== null && previa.tipo_gasto !== nueva.tipo_gasto;
  const cambioRepuesto = previa !== null && previa.repuesto_id !== nueva.repuesto_id;
  const igual = !cambioDonde && !cambioTipo && !cambioRepuesto && previa!.manual === nueva.manual;
  if (igual && nueva.estado !== 'DESCARTADO') return false;

  await client.query(
    `INSERT INTO renglon_asignaciones
       (renglon_id, estado, motivo_pendiente, intervencion_id, repuesto_id, tipo_gasto, manual, motivo, usuario_id, actualizado_en)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
     ON CONFLICT (renglon_id) DO UPDATE SET
       estado = EXCLUDED.estado, motivo_pendiente = EXCLUDED.motivo_pendiente, intervencion_id = EXCLUDED.intervencion_id,
       repuesto_id = EXCLUDED.repuesto_id, tipo_gasto = EXCLUDED.tipo_gasto, manual = EXCLUDED.manual,
       motivo = EXCLUDED.motivo, usuario_id = EXCLUDED.usuario_id, actualizado_en = NOW()`,
    [
      renglon.id,
      nueva.estado,
      nueva.motivo_pendiente,
      nueva.intervencion_id,
      nueva.repuesto_id,
      nueva.tipo_gasto,
      nueva.manual,
      nueva.estado === 'DESCARTADO' ? motivo : null,
      nueva.manual ? autorId : null,
    ]
  );

  const anotar = (intervencionId: number, valorNuevo: string) =>
    registrarAuditoria(client, {
      intervencionId,
      tipoEvento: 'CORRECCION_COSTO',
      campo: CAMPO_COSTO_RECIBIDO,
      valorNuevo,
      motivo: nueva.estado === 'DESCARTADO' ? motivo : null,
      usuarioId: autorId,
    });

  // La que lo tenía y ya no
  const salioDe = previa?.intervencion_id ?? null;
  if (salioDe !== null && salioDe !== nueva.intervencion_id) {
    const motivoSalida = nueva.motivo_pendiente === 'NO_COINCIDE' ? 'NO_COINCIDE' : 'SIN_INTERVENCION';
    const base = textoHistorial(renglon, { estado: 'PENDIENTE', motivo_pendiente: motivoSalida });
    await anotar(
      salioDe,
      nueva.intervencion_id === null
        ? base
        : base.replace(/: no suma, por revisar \(.*\)$/, `: no suma, pasó a la intervención N.º ${nueva.intervencion_id}`)
    );
  }
  // La que lo tiene. El tipo y el repuesto se aclaran cuando cambian
  if (nueva.intervencion_id !== null && (cambioDonde || cambioTipo || cambioRepuesto)) {
    const detalle: string[] = [];
    if (cambioTipo) detalle.push(`tipo de gasto: ${ETIQUETA_GASTO[nueva.tipo_gasto]}`);
    if (cambioRepuesto) {
      const rep =
        nueva.repuesto_id === null
          ? null
          : (await client.query('SELECT nombre FROM repuestos WHERE id = $1', [nueva.repuesto_id])).rows[0];
      detalle.push(rep ? `es el repuesto ${rep.nombre}` : 'sin repuesto');
    }
    const conDetalle =
      detalle.length === 0 ? renglon : { ...renglon, descripcion: `${renglon.descripcion} (${detalle.join('; ')})` };
    await anotar(nueva.intervencion_id, textoHistorial(conDetalle, nueva));
  }
  return true;
}

/**
 * 2.5: el último costo de los repuestos de estos renglones, si el comprobante más nuevo es uno de
 * ellos. Bloquea los repuestos por id antes de mirar, para que dos asignaciones a la vez se vean.
 */
export async function actualizarUltimosCostos(
  client: pg.PoolClient,
  cambios: { renglon: RenglonEvaluar; nueva: ResultadoAsignacion }[],
  autorId: number
): Promise<void> {
  const aplicados = cambios.filter(
    ({ renglon, nueva }) =>
      nueva.repuesto_id !== null &&
      (nueva.estado === 'ASIGNADO' || nueva.estado === 'STOCK') &&
      (renglon.comprobante.tipo === 'FC' || renglon.comprobante.tipo === 'RI')
  );
  if (aplicados.length === 0) return;
  const repuestos = [...new Set(aplicados.map((a) => a.nueva.repuesto_id as number))].sort((a, b) => a - b);
  await client.query('SELECT id FROM repuestos WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE', [repuestos]);

  // De cada repuesto, los renglones del último día: el desempate es el de compararRenglones
  const filas = await cargarRenglones(
    client,
    `r.id IN (
       SELECT x.renglon_id FROM (
         SELECT a2.renglon_id, RANK() OVER (PARTITION BY a2.repuesto_id ORDER BY c2.fecha DESC) AS puesto
         FROM renglon_asignaciones a2
         JOIN comprobante_renglones r2 ON r2.id = a2.renglon_id
         JOIN comprobantes_costo c2 ON c2.id = r2.comprobante_id
         WHERE a2.repuesto_id = ANY($1::bigint[]) AND a2.estado IN ('ASIGNADO', 'STOCK') AND c2.tipo IN ('FC', 'RI')
       ) x WHERE x.puesto = 1
     )`,
    [repuestos]
  );
  const ultimos = ultimosCostos(
    filas.map(({ renglon, previa }) => ({
      renglon: { ...renglon, repuesto: previa?.repuesto_id ? { id: previa.repuesto_id, lleva_stock: false } : null },
      estado: previa?.estado ?? 'PENDIENTE',
    }))
  );
  const delCambio = new Set(aplicados.map((a) => a.renglon.id));
  for (const repuestoId of repuestos) {
    const u = ultimos.get(repuestoId);
    if (u && delCambio.has(u.renglon_id)) {
      await cambiarCosto(client, { repuestoId, costo: u.costo_unitario, origen: 'COMPROBANTE', usuarioId: autorId });
    }
  }
}

export interface OpcionesReevaluar {
  /** Lo que tenía cada renglón antes de volver a automático, y quién lo pidió. */
  previas?: Map<number, AsignacionGuardada | null>;
  autorId?: number;
}

/** Guarda lo que cambió de una lista ya clasificada. Lo automático, a nombre del usuario del sistema. */
async function guardarCambios(
  client: pg.PoolClient,
  cargados: RenglonCargado[],
  resultados: Map<number, ResultadoAsignacion>,
  opciones: OpcionesReevaluar
): Promise<void> {
  const cambios: { renglon: RenglonEvaluar; nueva: ResultadoAsignacion }[] = [];
  let sistema: number | null = null;
  for (const { renglon, previa } of [...cargados].sort((a, b) => compararRenglones(a.renglon, b.renglon))) {
    const nueva = resultados.get(renglon.id)!;
    if (nueva.manual) continue;
    const pedida = opciones.previas?.has(renglon.id) ?? false;
    const anterior = pedida ? (opciones.previas!.get(renglon.id) ?? null) : previa;
    sistema ??= await usuarioSistemaId(client);
    const autor = pedida && opciones.autorId !== undefined ? opciones.autorId : sistema;
    if (await guardarAsignacion(client, { renglon, previa: anterior, nueva }, autor)) cambios.push({ renglon, nueva });
  }
  if (cambios.length > 0) await actualizarUltimosCostos(client, cambios, sistema ?? (await usuarioSistemaId(client)));
}

/**
 * Vuelve a evaluar lo automático de una intervención ya bloqueada (1.8). Lo que estaba antes de la
 * CO3 (SIN_PROCESAR) no se toca: sale con "Volver a automático".
 */
export async function reevaluarIntervencion(
  client: pg.PoolClient,
  intervencionId: number,
  opciones: OpcionesReevaluar = {}
): Promise<void> {
  const cargados = (
    await cargarRenglones(
      client,
      `(r.intervencion_id = $1 OR a.intervencion_id = $1
         OR r.requerimiento IN (SELECT s.id FROM solicitudes_compra s WHERE s.intervencion_id = $1))
       AND a.motivo_pendiente IS DISTINCT FROM 'SIN_PROCESAR'`,
      [intervencionId]
    )
  ).filter(({ renglon, previa }) =>
    renglon.decision?.estado === 'ASIGNADO'
      ? renglon.decision.intervencion_id === intervencionId
      : renglon.intervencion_id === intervencionId ||
        // 9.2: estaba acá, y después apareció el requerimiento en otra: deja de sumar
        (Boolean(renglon.no_coincide) && !renglon.decision && previa?.intervencion_id === intervencionId)
  );
  if (cargados.length === 0) return;
  const contexto = await contextoIntervencion(client, intervencionId);
  const resultados = clasificarRenglones(
    cargados.map((c) => c.renglon),
    new Map([[intervencionId, contexto]])
  );
  await guardarCambios(client, cargados, resultados, opciones);
}

/** Los renglones que no tienen intervención: quedan por revisar, con el repuesto que hoy se reconozca. */
export async function reevaluarSinIntervencion(
  client: pg.PoolClient,
  renglonIds: number[],
  opciones: OpcionesReevaluar = {}
): Promise<void> {
  if (renglonIds.length === 0) return;
  const cargados = (await cargarRenglones(client, 'r.id = ANY($1::bigint[])', [renglonIds])).filter(
    ({ renglon }) => renglon.intervencion_id === null && !renglon.decision
  );
  const resultados = clasificarRenglones(
    cargados.map((c) => c.renglon),
    new Map()
  );
  await guardarCambios(client, cargados, resultados, opciones);
}

/**
 * Al eliminar una intervención, lo automático deja de tener una intervención válida (regla 2): va a la
 * de su requerimiento, si es otra, o queda por revisar. Lo que asignó una persona se conserva.
 * Lo que no coincidía entre ella y otra va a la otra (9.2).
 */
export async function soltarDeEliminada(client: pg.PoolClient, intervencionId: number): Promise<void> {
  const cargados = await cargarRenglones(
    client,
    `NOT a.manual AND a.motivo_pendiente IS DISTINCT FROM 'SIN_PROCESAR'
     AND (a.intervencion_id = $1
          OR (a.motivo_pendiente = 'NO_COINCIDE' AND (r.intervencion_id = $1 OR sc.intervencion_id = $1)))`,
    [intervencionId]
  );
  await reevaluarSinIntervencion(client, cargados.map((c) => c.renglon.id));
  const otras = new Set(cargados.map((c) => c.renglon.intervencion_id).filter((i): i is number => i !== null));
  for (const id of [...otras].sort((a, b) => a - b)) await recalcularCostosIntervencion(client, id);
}

/**
 * Para que un archivo no falle por una sola intervención (2.2): sus renglones nuevos quedan por
 * revisar, sin procesar, y lo demás de la intervención no se toca. Pasa si un ajuste a mano ya
 * restaba de lo que había, y con lo nuevo el total quedaría negativo.
 */
export async function dejarSinProcesar(client: pg.PoolClient, intervencionId: number, renglonIds: number[]): Promise<void> {
  const sistema = await usuarioSistemaId(client);
  const cargados = await cargarRenglones(client, 'r.id = ANY($1::bigint[])', [renglonIds]);
  for (const { renglon, previa } of cargados) {
    const nueva: ResultadoAsignacion = {
      estado: 'PENDIENTE',
      motivo_pendiente: 'SIN_PROCESAR',
      intervencion_id: intervencionId,
      repuesto_id: renglon.repuesto?.id ?? null,
      tipo_gasto: tipoGastoAutomatico(renglon),
      manual: false,
    };
    await guardarAsignacion(client, { renglon, previa, nueva }, sistema);
  }
}

/**
 * Antes de cambiar el código o "lleva stock" de un repuesto: bloquea la importación y las
 * intervenciones con costos recibidos de esos códigos o de ese repuesto. Va antes que el repuesto (5.3).
 */
export async function bloquearAfectados(
  client: pg.PoolClient,
  codigos: (string | null)[],
  repuestoId: number | null
): Promise<RenglonesAfectados> {
  if (repuestoId === null && codigos.every((c) => normalizarCodigo(c) === null)) return { intervenciones: [], sinIntervencion: [] };
  await bloquearImportaciones(client);
  const afectados = await renglonesDeRepuesto(client, codigos, repuestoId);
  await bloquearIntervencionesOrdenadas(client, afectados.intervenciones);
  return afectados;
}

/** Vuelve a evaluar y a sumar lo que tocó un cambio de un repuesto. Las intervenciones ya están bloqueadas. */
export async function reevaluarAfectados(client: pg.PoolClient, afectados: RenglonesAfectados): Promise<void> {
  await reevaluarSinIntervencion(client, afectados.sinIntervencion);
  for (const id of afectados.intervenciones) await recalcularCostosIntervencion(client, id);
}

export interface RenglonesAfectados {
  /** Por id. */
  intervenciones: number[];
  sinIntervencion: number[];
}

/**
 * Sección 3: lo que hay que volver a evaluar cuando cambia el código o "lleva stock" de un repuesto:
 * los renglones sin decisión con alguno de esos códigos, o con ese repuesto.
 */
export async function renglonesDeRepuesto(
  db: Pick<pg.PoolClient, 'query'>,
  codigos: (string | null)[],
  repuestoId: number | null
): Promise<RenglonesAfectados> {
  const claves = [...new Set(codigos.map(normalizarCodigo).filter((c): c is string => c !== null))];
  const cargados = await cargarRenglones(
    db,
    `(upper(trim(r.articulo_codigo)) = ANY($1::text[]) OR a.repuesto_id = $2::bigint OR r.repuesto_id = $2::bigint)
     AND NOT COALESCE(a.manual, FALSE) AND a.motivo_pendiente IS DISTINCT FROM 'SIN_PROCESAR'`,
    [claves, repuestoId]
  );
  return {
    intervenciones: [
      ...new Set(cargados.map((c) => c.renglon.intervencion_id).filter((i): i is number => i !== null)),
    ].sort((a, b) => a - b),
    sinIntervencion: cargados.filter((c) => c.renglon.intervencion_id === null).map((c) => c.renglon.id),
  };
}
