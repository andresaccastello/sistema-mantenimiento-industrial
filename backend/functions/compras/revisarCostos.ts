/**
 * Etapa CO3, 3 y 5.4 (D-048): lo que una persona decide sobre un renglón recibido, en
 * /api/costos-recibidos. Los handlers se montan en costosRecibidos.ts.
 *
 * Los bloqueos, como en la importación (5.3): el de la importación, las intervenciones por id y el
 * repuesto. Con ?simular=true hace lo mismo y lo revierte: así se muestra cómo queda el total.
 */
import type { Context } from 'hono';
import type pg from 'pg';
import { pool } from '../db.ts';
import { ErrorNegocio, responderError } from '../intervenciones/errores.ts';
import { recalcularCostosIntervencion } from '../intervenciones/costos.ts';
import { puedeVerIntervencion, type UsuarioVisibilidad } from '../intervenciones/visibilidad.ts';
import { getUsuarioContext } from '../preventivos/comun.ts';
import { validarIdCuerpo } from '../repuestos/validaciones.ts';
import { parseEnteroTexto } from '../validations.ts';
import {
  actualizarUltimosCostos,
  bloquearImportaciones,
  bloquearIntervencionesOrdenadas,
  cargarRenglones,
  guardarAsignacion,
  reevaluarAfectados,
  reevaluarIntervencion,
  reevaluarSinIntervencion,
  renglonesDeRepuesto,
  type AsignacionGuardada,
  type RenglonCargado,
  type RenglonesAfectados,
} from './asignacion.ts';
import { TIPOS_GASTO, faltaRepuesto, normalizarCodigo, tipoGastoAutomatico, type ResultadoAsignacion, type TipoGasto } from './asignarCostos.ts';

const invalido = (mensaje: string, campo?: string) =>
  new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje, campo ? { campo } : undefined);
const intervencionNoEncontrada = () => new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
const renglonNoEncontrado = () => new ErrorNegocio(404, 'RENGLON_NO_ENCONTRADO', 'El renglón no existe');

/** El mismo error que en la ficha del repuesto. */
const codigoRepetido = () =>
  new ErrorNegocio(409, 'CODIGO_DUPLICADO', 'Ya existe un repuesto con ese código en el sistema contable', { campo: 'codigo_externo' });

const MAXIMO_MOTIVO = 500;

// -------------------------------------------------------------
// La asignación, como la ve la API
// -------------------------------------------------------------

/** Las columnas de armarAsignacion, para un renglón `r`. */
export const SQL_ASIGNACION_COLUMNAS = `
  a.estado AS a_estado, a.motivo_pendiente AS a_motivo_pendiente, a.tipo_gasto AS a_tipo_gasto, a.manual AS a_manual,
  a.motivo AS a_motivo, a.actualizado_en AS a_actualizado_en,
  r.intervencion_id AS a_dice, r.requerimiento AS a_requerimiento, asol.intervencion_id AS a_del_requerimiento,
  (asol.id IS NOT NULL AND asol.intervencion_id IS NULL) AS a_req_stock,
  a.intervencion_id AS a_intervencion_id, (ai.eliminado_en IS NOT NULL) AS a_intervencion_eliminada,
  arep.id AS a_repuesto_id, arep.codigo AS a_repuesto_codigo, arep.nombre AS a_repuesto_nombre,
  arep.lleva_stock AS a_repuesto_lleva_stock, arep.codigo_externo AS a_repuesto_codigo_externo,
  au.id AS a_usuario_id, au.nombre AS a_usuario_nombre, au.apellido AS a_usuario_apellido`;
export const SQL_ASIGNACION_JOINS = `
  LEFT JOIN renglon_asignaciones a ON a.renglon_id = r.id
  LEFT JOIN intervenciones ai ON ai.id = a.intervencion_id
  LEFT JOIN solicitudes_compra asol ON asol.id = r.requerimiento
  LEFT JOIN repuestos arep ON arep.id = a.repuesto_id
  LEFT JOIN usuarios au ON au.id = a.usuario_id`;

export function armarAsignacion(r: any) {
  return {
    estado: r.a_estado,
    motivo_pendiente: r.a_motivo_pendiente ?? null,
    // 9.2: "dice N.º 57, pero el requerimiento 12 es de la N.º 60"
    ...(r.a_motivo_pendiente === 'NO_COINCIDE'
      ? {
          no_coincide: {
            intervencion: Number(r.a_dice),
            requerimiento: Number(r.a_requerimiento),
            // Nula: el requerimiento es para stock (D-054)
            intervencion_requerimiento: r.a_del_requerimiento === null ? null : Number(r.a_del_requerimiento),
          },
        }
      : {}),
    // D-054: fue al stock y no se sabe qué repuesto es
    ...(faltaRepuesto({ estado: r.a_estado, repuesto_id: r.a_repuesto_id, tipo_gasto: r.a_tipo_gasto }) ? { falta_repuesto: true } : {}),
    intervencion:
      r.a_intervencion_id === null ? null : { id: Number(r.a_intervencion_id), eliminada: Boolean(r.a_intervencion_eliminada) },
    repuesto:
      r.a_repuesto_id === null
        ? null
        : {
            id: Number(r.a_repuesto_id),
            codigo: r.a_repuesto_codigo || null,
            nombre: r.a_repuesto_nombre,
            lleva_stock: Boolean(r.a_repuesto_lleva_stock),
            codigo_externo: r.a_repuesto_codigo_externo || null,
          },
    tipo_gasto: r.a_tipo_gasto as TipoGasto,
    manual: Boolean(r.a_manual),
    motivo: r.a_motivo ?? null,
    usuario: r.a_usuario_id === null ? null : { id: Number(r.a_usuario_id), nombre: r.a_usuario_nombre, apellido: r.a_usuario_apellido },
    actualizado_en: new Date(r.a_actualizado_en).toISOString(),
  };
}

// -------------------------------------------------------------
// GET /por-revisar
// -------------------------------------------------------------

export async function costosPorRevisar(c: Context) {
  try {
    const r = await pool.query(
      `SELECT count(*)::int AS cantidad, COALESCE(SUM(r.costo_total), 0) AS importe
       FROM renglon_asignaciones a JOIN comprobante_renglones r ON r.id = a.renglon_id
       WHERE a.estado = 'PENDIENTE'`
    );
    return c.json({ cantidad: Number(r.rows[0].cantidad), importe: Number(r.rows[0].importe) });
  } catch (err) {
    return responderError(c, err);
  }
}

// -------------------------------------------------------------
// GET /renglones/:id/opciones
// -------------------------------------------------------------

const MAXIMO_OPCIONES = 10;
const DIAS_CERRADA = 60;

/**
 * Las intervenciones sugeridas: la que ya tiene el renglón y las que usan o pidieron lo mismo. Si no
 * coinciden, primero la que dice el renglón y la de su requerimiento (9.2).
 */
export async function opcionesRenglon(c: Context) {
  try {
    const id = parseEnteroTexto(c.req.param('id') ?? '', 1);
    if (id === null) throw renglonNoEncontrado();
    const usuario = getUsuarioContext(c);
    const [cargado] = await cargarRenglones(pool, 'r.id = $1', [id]);
    if (!cargado) throw renglonNoEncontrado();
    const { renglon, previa } = cargado;
    const repuestoId = previa?.repuesto_id ?? renglon.repuesto?.id ?? null;
    const propia = previa?.intervencion_id ?? renglon.intervencion_id;
    const delRequerimiento = renglon.no_coincide?.intervencion_requerimiento ?? null;
    const delComprobante = sinNulos([renglon.no_coincide?.intervencion ?? null, propia]).filter((i) => i !== delRequerimiento);

    const res = await pool.query(
      `WITH porque AS (
         SELECT unnest($1::bigint[]) AS intervencion_id, 1 AS orden, 'COMPROBANTE' AS motivo
         UNION SELECT $5::bigint, 1, 'REQUERIMIENTO' WHERE $5::bigint IS NOT NULL
         UNION SELECT ir.intervencion_id, 2, 'REPUESTO' FROM intervencion_repuestos ir WHERE ir.repuesto_id = $2 AND ir.anulado_en IS NULL
         UNION SELECT pr.intervencion_id, 2, 'REPUESTO' FROM pedidos_repuesto pr WHERE pr.repuesto_id = $2 AND pr.estado <> 'CANCELADO'
         UNION SELECT pr.intervencion_id, 3, 'PROVEEDOR' FROM pedidos_repuesto pr WHERE pr.proveedor_id = $3 AND pr.estado <> 'CANCELADO'
         UNION SELECT ic.intervencion_id, 3, 'PROVEEDOR' FROM intervencion_costos ic WHERE ic.proveedor_id = $3 AND ic.anulado_en IS NULL
       )
       SELECT i.id, i.descripcion, i.estado, i.fecha_finalizacion, i.costo_total_estimado,
              i.creado_por_usuario_id, i.responsable_usuario_id, m.sector_id,
              m.id AS maquina_id, m.codigo AS maquina_codigo, m.nombre AS maquina_nombre,
              array_agg(p.motivo ORDER BY p.orden) AS motivos, MIN(p.orden) AS orden, count(*)::int AS cuantos
       FROM porque p
       JOIN intervenciones i ON i.id = p.intervencion_id
       JOIN maquinas m ON m.id = i.maquina_id
       WHERE i.eliminado_en IS NULL
         AND (p.orden = 1 OR i.estado NOT IN ('FINALIZADA', 'CANCELADA')
              OR COALESCE(i.fecha_finalizacion, i.actualizado_en) >= $4::date - ${DIAS_CERRADA})
       GROUP BY i.id, m.id
       ORDER BY MIN(p.orden), bool_or(p.motivo = 'COMPROBANTE') DESC, count(*) DESC, i.id DESC`,
      [delComprobante, repuestoId, renglon.comprobante.proveedor_id, renglon.comprobante.fecha, delRequerimiento]
    );
    const veCostos = 'COSTOS_VER' in usuario.permisos;
    const opciones = res.rows
      .filter((i) =>
        puedeVerIntervencion(usuario, {
          creado_por_usuario_id: Number(i.creado_por_usuario_id),
          responsable_usuario_id: i.responsable_usuario_id === null ? null : Number(i.responsable_usuario_id),
          sector_id: Number(i.sector_id),
        })
      )
      .slice(0, MAXIMO_OPCIONES)
      .map((i) => ({
        id: Number(i.id),
        descripcion: i.descripcion,
        estado: i.estado,
        maquina: { id: Number(i.maquina_id), codigo: i.maquina_codigo, nombre: i.maquina_nombre },
        motivos: i.motivos as ('COMPROBANTE' | 'REQUERIMIENTO' | 'REPUESTO' | 'PROVEEDOR')[],
        total: veCostos ? Number(i.costo_total_estimado) : null,
      }));
    const paraStock = await requerimientoParaStock(pool, id);
    return c.json({ opciones, ...(paraStock ? { para_stock: paraStock } : {}) });
  } catch (err) {
    return responderError(c, err);
  }
}

/** D-054: si el requerimiento del renglón es para stock, cuál es y los repuestos que pidió. */
async function requerimientoParaStock(db: Pick<pg.PoolClient, 'query'>, renglonId: number) {
  const r = await db.query(
    `SELECT s.id AS solicitud_id, rep.id, rep.codigo, rep.nombre
     FROM comprobante_renglones cr
     JOIN solicitudes_compra s ON s.id = cr.requerimiento AND s.intervencion_id IS NULL
     LEFT JOIN pedidos_repuesto pr ON pr.solicitud_id = s.id AND pr.estado <> 'CANCELADO'
     LEFT JOIN repuestos rep ON rep.id = pr.repuesto_id
     WHERE cr.id = $1
     ORDER BY pr.id`,
    [renglonId]
  );
  if (r.rows.length === 0) return null;
  return {
    requerimiento: Number(r.rows[0].solicitud_id),
    repuestos: r.rows
      .filter((f) => f.id !== null)
      .map((f) => ({ id: Number(f.id), codigo: (f.codigo as string | null) || null, nombre: f.nombre as string })),
  };
}

// -------------------------------------------------------------
// PUT y DELETE /renglones/:id/asignacion
// -------------------------------------------------------------

type DecisionPedida =
  | { decision: 'ASIGNAR'; intervencionId: number; tipoGasto: TipoGasto | null; repuestoId: number | null | undefined; guardarCodigo: boolean }
  /** D-054: es para stock, por su requerimiento. */
  | { decision: 'STOCK'; tipoGasto: TipoGasto | null; repuestoId: number | null | undefined; guardarCodigo: boolean }
  | { decision: 'DESCARTAR'; motivo: string };

function validarDecision(body: any): DecisionPedida {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw invalido('El cuerpo tiene que ser un objeto');
  if (body.decision === 'DESCARTAR') {
    if (typeof body.motivo !== 'string' || body.motivo.trim().length < 5) {
      throw invalido('Contá por qué no corresponde, en al menos 5 caracteres', 'motivo');
    }
    const motivo = body.motivo.trim();
    if (motivo.length > MAXIMO_MOTIVO) throw invalido(`El motivo no puede superar los ${MAXIMO_MOTIVO} caracteres`, 'motivo');
    return { decision: 'DESCARTAR', motivo };
  }
  if (body.decision !== 'ASIGNAR' && body.decision !== 'STOCK') {
    throw invalido('decision tiene que ser ASIGNAR, STOCK o DESCARTAR', 'decision');
  }
  if (body.decision === 'STOCK' && body.intervencion_id !== undefined && body.intervencion_id !== null) {
    throw invalido('Lo que es para stock no lleva intervención', 'intervencion_id');
  }
  const intervencionId = body.decision === 'STOCK' ? null : validarIdCuerpo(body.intervencion_id, 'DATOS_INVALIDOS', 'intervencion_id');
  let tipoGasto: TipoGasto | null = null;
  if (body.tipo_gasto !== undefined) {
    if (!(TIPOS_GASTO as readonly unknown[]).includes(body.tipo_gasto)) {
      throw invalido(`tipo_gasto tiene que ser ${TIPOS_GASTO.join(', ')}`, 'tipo_gasto');
    }
    tipoGasto = body.tipo_gasto;
  }
  let repuestoId: number | null | undefined = body.repuesto_id;
  if (repuestoId !== undefined && repuestoId !== null) repuestoId = validarIdCuerpo(repuestoId, 'DATOS_INVALIDOS', 'repuesto_id');
  const guardarCodigo = body.guardar_codigo ?? false;
  if (typeof guardarCodigo !== 'boolean') throw invalido('guardar_codigo tiene que ser true o false', 'guardar_codigo');
  if (guardarCodigo && !repuestoId) throw invalido('Para guardar el código, elegí el repuesto', 'repuesto_id');
  if (intervencionId === null) return { decision: 'STOCK', tipoGasto, repuestoId, guardarCodigo };
  return { decision: 'ASIGNAR', intervencionId, tipoGasto, repuestoId, guardarCodigo };
}

function leerSimular(c: Context): boolean {
  const v = c.req.query('simular');
  if (v === undefined || v === 'false') return false;
  if (v === 'true') return true;
  throw invalido('simular tiene que ser true o false', 'simular');
}

/** Todas tienen que existir, no estar eliminadas (salvo la que ya tenía el renglón) y verse. */
async function controlarVisibles(client: pg.PoolClient, usuario: UsuarioVisibilidad, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const r = await client.query(
    `SELECT i.id, i.creado_por_usuario_id, i.responsable_usuario_id, m.sector_id
     FROM intervenciones i JOIN maquinas m ON m.id = i.maquina_id WHERE i.id = ANY($1::bigint[])`,
    [ids]
  );
  const visibles = new Set(
    r.rows
      .filter((i) =>
        puedeVerIntervencion(usuario, {
          creado_por_usuario_id: Number(i.creado_por_usuario_id),
          responsable_usuario_id: i.responsable_usuario_id === null ? null : Number(i.responsable_usuario_id),
          sector_id: Number(i.sector_id),
        })
      )
      .map((i) => Number(i.id))
  );
  if (ids.some((id) => !visibles.has(id))) throw intervencionNoEncontrada();
}

async function totales(client: pg.PoolClient, ids: number[]): Promise<Map<number, number>> {
  const r = await client.query('SELECT id, costo_total_estimado FROM intervenciones WHERE id = ANY($1::bigint[])', [ids]);
  return new Map(r.rows.map((i) => [Number(i.id), Number(i.costo_total_estimado)]));
}

const sinNulos = (ids: (number | null)[]) => [...new Set(ids.filter((i): i is number => i !== null))].sort((a, b) => a - b);

/**
 * Lo común de decidir y de volver a automático: bloquea en orden, aplica, recalcula las
 * intervenciones que toca y devuelve cómo quedó el renglón y los totales antes y después.
 */
async function cambiarRenglon(
  c: Context,
  preparar: (client: pg.PoolClient, cargado: RenglonCargado) => Promise<{ nuevas: number[]; afectados: RenglonesAfectados }>,
  aplicar: (client: pg.PoolClient, cargado: RenglonCargado, usuario: UsuarioVisibilidad) => Promise<void>
) {
  const client = await pool.connect();
  try {
    const id = parseEnteroTexto(c.req.param('id') ?? '', 1);
    if (id === null) throw renglonNoEncontrado();
    const usuario = getUsuarioContext(c);
    const simular = leerSimular(c);

    await client.query('BEGIN');
    await bloquearImportaciones(client);
    const leer = async () => (await cargarRenglones(client, 'r.id = $1', [id]))[0];
    let cargado = await leer();
    if (!cargado) throw renglonNoEncontrado();
    const { nuevas, afectados } = await preparar(client, cargado);
    const propias = sinNulos([cargado.previa?.intervencion_id ?? null, cargado.renglon.intervencion_id]);
    const bloqueadas = await bloquearIntervencionesOrdenadas(client, [...propias, ...nuevas, ...afectados.intervenciones]);
    // Con todo bloqueado, se vuelve a leer: lo automático pudo cambiar mientras se esperaba
    cargado = (await leer())!;
    if (nuevas.some((n) => bloqueadas.get(n)?.eliminada !== false)) throw intervencionNoEncontrada();
    await controlarVisibles(client, usuario, sinNulos([...propias, ...nuevas]));

    const tocadas = sinNulos([...propias, ...nuevas]).filter((n) => bloqueadas.get(n)?.eliminada === false);
    const antes = await totales(client, tocadas);
    await aplicar(client, cargado, usuario);
    for (const n of tocadas) await recalcularCostosIntervencion(client, n);
    await reevaluarAfectados(client, {
      sinIntervencion: afectados.sinIntervencion.filter((r) => r !== id),
      intervenciones: afectados.intervenciones.filter((n) => !tocadas.includes(n)),
    });
    const despues = await totales(client, tocadas);

    const fila = (
      await client.query(
        `SELECT r.id, ${SQL_ASIGNACION_COLUMNAS} FROM comprobante_renglones r ${SQL_ASIGNACION_JOINS} WHERE r.id = $1`,
        [id]
      )
    ).rows[0];
    await client.query(simular ? 'ROLLBACK' : 'COMMIT');
    const veCostos = 'COSTOS_VER' in usuario.permisos;
    return c.json({
      renglon_id: id,
      simulada: simular,
      asignacion: armarAsignacion(fila),
      intervenciones: tocadas.map((n) => ({
        id: n,
        total_antes: veCostos ? antes.get(n)! : null,
        total_despues: veCostos ? despues.get(n)! : null,
      })),
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return responderError(c, err);
  } finally {
    client.release();
  }
}

const NADA: RenglonesAfectados = { intervenciones: [], sinIntervencion: [] };

/** PUT /renglones/:id/asignacion: { decision: 'ASIGNAR', intervencion_id, … }, { decision: 'STOCK', repuesto_id, … } o { decision: 'DESCARTAR', motivo }. */
export async function decidirRenglon(c: Context) {
  let d: DecisionPedida;
  try {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw invalido('Cuerpo JSON inválido');
    }
    d = validarDecision(body);
  } catch (err) {
    return responderError(c, err);
  }

  return cambiarRenglon(
    c,
    async (client, { renglon }) => {
      if (d.decision === 'DESCARTAR') return { nuevas: [], afectados: NADA };
      return {
        nuevas: d.decision === 'STOCK' ? [] : [d.intervencionId],
        afectados: d.guardarCodigo ? await renglonesDeRepuesto(client, [renglon.articulo_codigo], d.repuestoId!) : NADA,
      };
    },
    async (client, { renglon, previa }, usuario) => {
      if (d.decision === 'DESCARTAR') {
        const nueva: ResultadoAsignacion = {
          estado: 'DESCARTADO',
          motivo_pendiente: null,
          intervencion_id: previa?.intervencion_id ?? renglon.intervencion_id,
          repuesto_id: previa?.repuesto_id ?? renglon.repuesto?.id ?? null,
          tipo_gasto: previa?.tipo_gasto ?? tipoGastoAutomatico(renglon),
          manual: true,
        };
        await guardarAsignacion(client, { renglon, previa, nueva }, usuario.id, d.motivo);
        return;
      }

      if (d.decision === 'STOCK' && (await requerimientoParaStock(client, renglon.id)) === null) {
        throw new ErrorNegocio(409, 'REQUERIMIENTO_NO_ES_STOCK', 'Solo va al stock lo que tiene un requerimiento para stock');
      }
      const repuestoId = d.repuestoId === undefined ? (previa?.repuesto_id ?? renglon.repuesto?.id ?? null) : d.repuestoId;
      if (d.repuestoId) {
        const rep = await client.query('SELECT id, codigo_externo FROM repuestos WHERE id = $1 FOR UPDATE', [d.repuestoId]);
        if (rep.rows.length === 0) throw new ErrorNegocio(422, 'REPUESTO_INVALIDO', 'El repuesto no existe');
        if (d.guardarCodigo) await guardarCodigo(client, d.repuestoId, rep.rows[0].codigo_externo, renglon.articulo_codigo);
      }
      if (d.decision === 'STOCK') {
        await mandarAlStock(client, { renglon, previa }, { repuestoId, tipoGasto: d.tipoGasto }, usuario.id);
        return;
      }
      const nueva: ResultadoAsignacion = {
        estado: 'ASIGNADO',
        motivo_pendiente: null,
        intervencion_id: d.intervencionId,
        repuesto_id: repuestoId,
        tipo_gasto: d.tipoGasto ?? (repuestoId !== null ? 'REPUESTOS' : (previa?.tipo_gasto ?? tipoGastoAutomatico(renglon))),
        manual: true,
      };
      await guardarAsignacion(client, { renglon, previa, nueva }, usuario.id);
      await actualizarUltimosCostos(client, [{ renglon, nueva }], usuario.id);
    }
  );
}

/** D-054: "Es para stock". Con un repuesto que lleve stock o, si es un flete o un servicio, sin ninguno. */
async function mandarAlStock(
  client: pg.PoolClient,
  { renglon, previa }: RenglonCargado,
  d: { repuestoId: number | null; tipoGasto: TipoGasto | null },
  usuarioId: number
): Promise<void> {
  const tipoGasto = d.tipoGasto ?? (d.repuestoId !== null ? 'REPUESTOS' : (previa?.tipo_gasto ?? tipoGastoAutomatico(renglon)));
  const repuestoId = tipoGasto === 'REPUESTOS' ? d.repuestoId : null;
  if (tipoGasto === 'REPUESTOS') {
    if (repuestoId === null) throw invalido('Elegí qué repuesto es', 'repuesto_id');
    const rep = await client.query('SELECT lleva_stock FROM repuestos WHERE id = $1 FOR UPDATE', [repuestoId]);
    if (!rep.rows[0]?.lleva_stock) {
      throw new ErrorNegocio(422, 'REPUESTO_SIN_CONTROL_STOCK', 'Ese repuesto no lleva stock: elegí otro', { campo: 'repuesto_id' });
    }
  }
  const nueva: ResultadoAsignacion = {
    estado: 'STOCK',
    motivo_pendiente: null,
    intervencion_id: null,
    repuesto_id: repuestoId,
    tipo_gasto: tipoGasto,
    manual: true,
  };
  await guardarAsignacion(client, { renglon, previa, nueva }, usuarioId);
  await actualizarUltimosCostos(client, [{ renglon, nueva }], usuarioId);
}

/** "Es este repuesto": guarda el código del sistema contable en el repuesto, si no tenía uno. */
async function guardarCodigo(client: pg.PoolClient, repuestoId: number, actual: string | null, codigo: string | null) {
  if (!codigo?.trim()) throw invalido('El renglón no tiene un código de artículo para guardar', 'guardar_codigo');
  if (actual?.trim()) {
    if (normalizarCodigo(actual) === normalizarCodigo(codigo)) return;
    throw new ErrorNegocio(409, 'REPUESTO_CON_CODIGO', 'El repuesto ya tiene otro código del sistema contable', { codigo_externo: actual });
  }
  const otro = await client.query('SELECT 1 FROM repuestos WHERE upper(trim(codigo_externo)) = upper(trim($1)) AND id <> $2', [codigo, repuestoId]);
  if (otro.rows.length > 0) {
    throw codigoRepetido();
  }
  try {
    await client.query('UPDATE repuestos SET codigo_externo = $1, actualizado_en = NOW() WHERE id = $2', [codigo.trim(), repuestoId]);
  } catch (err: any) {
    throw err?.code === '23505' ? codigoRepetido() : err;
  }
}

/** DELETE /renglones/:id/asignacion: borra la decisión y se aplican las reglas. */
export async function volverAAutomatico(c: Context) {
  return cambiarRenglon(
    c,
    async () => ({ nuevas: [], afectados: NADA }),
    async (client, { previa }, usuario) => {
      const id = parseEnteroTexto(c.req.param('id') ?? '', 1)!;
      if (previa && !previa.manual && previa.motivo_pendiente !== 'SIN_PROCESAR') return; // Ya es automático
      await client.query('DELETE FROM renglon_asignaciones WHERE renglon_id = $1', [id]);
      // Sin la decisión, el repuesto vuelve a ser el del código
      const [{ renglon }] = await cargarRenglones(client, 'r.id = $1', [id]);
      const opciones = { previas: new Map<number, AsignacionGuardada | null>([[id, previa]]), autorId: usuario.id };
      if (renglon.intervencion_id === null) await reevaluarSinIntervencion(client, [id], opciones);
      else await reevaluarIntervencion(client, renglon.intervencion_id, opciones);
    }
  );
}
