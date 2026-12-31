import { Hono, type Context } from 'hono';
import { pool } from '../db.ts';
import { requirePermission } from '../middleware.ts';
import { ErrorNegocio, responderError } from '../intervenciones/errores.ts';
import { bloquearIntervencion } from '../intervenciones/bloqueos.ts';
import { puedeVerIntervencion, type UsuarioVisibilidad } from '../intervenciones/visibilidad.ts';
import { getUsuarioContext } from '../preventivos/comun.ts';
import { validarMotivo } from '../validations.ts';
import { parseIdRuta } from '../repuestos/validaciones.ts';
import { veCostos } from '../repuestos/permisos.ts';
import { SQL_PEDIDO, armarPedidoRespuesta, permisosPedidos, validarAutorizacionPedidos } from '../intervencionRepuestos.ts';
import { TIEMPOS_SMTP_PEDIDO } from '../avisos/envioAlMomento.ts';
import { aWindows1252, nombreArchivoCsv } from './csvSolicitud.ts';
import { crearSolicitud, mandarSolicitud, validarCuerpo } from './crearSolicitud.ts';
import { autorizarHoras } from './servicios.ts';
import { ESTADOS_PARA_REENVIAR, ESTADOS_PARA_SOLICITAR, estadoCompras, noConfigurado } from './comun.ts';
import { costosDeSolicitudes, type CostoDeSolicitud } from './recibidos.ts';
import { ESPERA_REENVIO_MINUTOS, SQL_CANCELADA, enviarSolicitud } from './envio.ts';

/**
 * Etapa CO1, 3.4: las solicitudes de compra de una intervención (D-046).
 * - GET  /:id/solicitudes: habilitado, puede_solicitar, el email de compras y las solicitudes.
 * - GET  /:id/solicitudes/borrador: lo que se puede pedir ahora (3.5).
 * - POST /:id/solicitudes: crea y manda (3.6 y 3.7).
 * - POST /:id/solicitudes/:sid/reenviar: vuelve a mandar la misma.
 * - GET  /:id/solicitudes/:sid/csv: el CSV guardado, en Windows-1252.
 * Un Hono sin middleware propio, montado al final de intervenciones.ts.
 */
const solicitudesCompraApp = new Hono();

const noEncontrada = () => new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
export const solicitudNoEncontrada = () => new ErrorNegocio(404, 'SOLICITUD_NO_ENCONTRADA', 'El requerimiento no existe');
export const solicitudCancelada = () =>
  new ErrorNegocio(409, 'SOLICITUD_CANCELADA', 'El requerimiento se canceló: no se vuelve a mandar');

interface IntervencionSolicitudes {
  id: number;
  estado: string;
  responsable_usuario_id: number | null;
}

/** La intervención visible para el usuario, sin bloquear. Eliminada o que no ve: 404. */
async function intervencionVisible(id: number, usuario: UsuarioVisibilidad): Promise<IntervencionSolicitudes> {
  const res = await pool.query(
    `SELECT i.id, i.estado, i.responsable_usuario_id, i.creado_por_usuario_id, i.eliminado_en, m.sector_id
     FROM intervenciones i JOIN maquinas m ON m.id = i.maquina_id
     WHERE i.id = $1`,
    [id]
  );
  const i = res.rows[0];
  if (!i || i.eliminado_en !== null) throw noEncontrada();
  const visible = puedeVerIntervencion(usuario, {
    creado_por_usuario_id: Number(i.creado_por_usuario_id),
    responsable_usuario_id: i.responsable_usuario_id ? Number(i.responsable_usuario_id) : null,
    sector_id: Number(i.sector_id),
  });
  if (!visible) throw noEncontrada();
  return {
    id: Number(i.id),
    estado: i.estado,
    responsable_usuario_id: i.responsable_usuario_id ? Number(i.responsable_usuario_id) : null,
  };
}

export const SQL_SOLICITUD = `
  SELECT s.id, s.intervencion_id, s.estado_envio, s.intentos, s.enviado_en, s.destino, s.observacion, s.creado_en,
         u.id AS u_id, u.nombre AS u_nombre, u.apellido AS u_apellido,
         (SELECT count(*)::int FROM pedidos_repuesto pr WHERE pr.solicitud_id = s.id) AS renglones,
         ${SQL_CANCELADA} AS cancelada
  FROM solicitudes_compra s
  LEFT JOIN intervenciones i ON i.id = s.intervencion_id
  JOIN usuarios u ON u.id = s.creado_por_usuario_id
`;

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** Una solicitud, sin el texto ni el CSV. `puedeReenviarla`: habilitada, gestiona y en un estado que lo permite. */
export function armarSolicitud(row: any, puedeReenviarla: boolean, costo: CostoDeSolicitud) {
  const cancelada = Boolean(row.cancelada);
  return {
    id: Number(row.id),
    /** Nula en uno para stock (D-054). */
    intervencion_id: row.intervencion_id === null ? null : Number(row.intervencion_id),
    estado_envio: row.estado_envio as 'PENDIENTE' | 'ENVIADO' | 'ERROR',
    intentos: Number(row.intentos),
    enviado_en: iso(row.enviado_en),
    destino: row.destino as string,
    observacion: (row.observacion as string | null) || null,
    renglones: Number(row.renglones),
    cancelada,
    puede_reenviar: puedeReenviarla && !cancelada,
    creado_por: { id: Number(row.u_id), nombre: row.u_nombre as string, apellido: (row.u_apellido as string | null) || null },
    creado_en: iso(row.creado_en) as string,
    // D-050, 1.2: si llegó su costo
    costo,
  };
}

function gestiona(usuario: UsuarioVisibilidad, intervencion: IntervencionSolicitudes): boolean {
  return permisosPedidos(usuario, intervencion).puede_gestionar;
}

// -------------------------------------------------------------
// GET /:id/solicitudes
// -------------------------------------------------------------
solicitudesCompraApp.get('/:id/solicitudes', requirePermission('INTERVENCIONES_VER'), async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (!id) throw noEncontrada();
    const usuario = getUsuarioContext(c);
    const intervencion = await intervencionVisible(id, usuario);
    const compras = await estadoCompras();
    const { puede_crear } = permisosPedidos(usuario, intervencion);
    const reenvia = compras.habilitado && gestiona(usuario, intervencion) && ESTADOS_PARA_REENVIAR.includes(intervencion.estado);

    const res = await pool.query(`${SQL_SOLICITUD} WHERE s.intervencion_id = $1 ORDER BY s.id DESC`, [id]);
    const costos = await costosDeSolicitudes(pool, res.rows.map((r) => Number(r.id)), veCostos(c));
    return c.json({
      habilitado: compras.habilitado,
      puede_solicitar: compras.habilitado && puede_crear,
      email_compras: compras.habilitado ? compras.email : null,
      solicitudes: res.rows.map((r) => armarSolicitud(r, reenvia, costos.get(Number(r.id))!)),
    });
  } catch (err) {
    return responderError(c, err);
  }
});

// -------------------------------------------------------------
// GET /:id/solicitudes/borrador (3.5)
// -------------------------------------------------------------
/**
 * Los previstos de una preventiva que faltan: de las tareas sin hacer y sin uso cargado, sumados por
 * repuesto, menos lo pedido (no cancelado) en la misma intervención y, si lleva stock, lo disponible.
 */
const SQL_PREVISTOS = `
  WITH previstos AS (
    SELECT itr.repuesto_id, SUM(itr.cantidad_prevista) AS cantidad
    FROM intervencion_tarea_repuestos itr
    JOIN intervencion_tareas it ON it.id = itr.intervencion_tarea_id
    WHERE it.intervencion_id = $1 AND NOT it.hecha AND itr.consumo_id IS NULL
    GROUP BY itr.repuesto_id
  ), pedidos AS (
    SELECT repuesto_id, SUM(cantidad) AS cantidad
    FROM pedidos_repuesto
    WHERE intervencion_id = $1 AND estado <> 'CANCELADO' AND repuesto_id IS NOT NULL
    GROUP BY repuesto_id
  )
  SELECT * FROM (
    SELECT r.id, r.codigo, r.codigo_externo, r.nombre, r.unidad, r.lleva_stock,
           pv.id AS proveedor_id, pv.nombre AS proveedor_nombre,
           pr.cantidad
             - COALESCE(pe.cantidad, 0)
             - CASE WHEN r.lleva_stock THEN GREATEST(r.cantidad_disponible, 0) ELSE 0 END AS falta
    FROM previstos pr
    JOIN repuestos r ON r.id = pr.repuesto_id
    LEFT JOIN pedidos pe ON pe.repuesto_id = pr.repuesto_id
    LEFT JOIN proveedores pv ON pv.id = r.proveedor_id AND pv.activo = TRUE
    WHERE r.activo = TRUE
  ) x
  WHERE falta > 0
  ORDER BY lower(trim(nombre)) ASC, id ASC
`;

solicitudesCompraApp.get('/:id/solicitudes/borrador', requirePermission('INTERVENCIONES_VER'), async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (!id) throw noEncontrada();
    const usuario = getUsuarioContext(c);
    await intervencionVisible(id, usuario);

    const resPedidos = await pool.query(
      `${SQL_PEDIDO} WHERE pr.intervencion_id = $1 AND pr.estado = 'PENDIENTE' AND pr.solicitud_id IS NULL ORDER BY pr.id ASC`,
      [id]
    );
    const resPrevistos = await pool.query(SQL_PREVISTOS, [id]);
    const tienePermisoCostos = veCostos(c);
    return c.json({
      pedidos: resPedidos.rows.map((row) => ({
        ...armarPedidoRespuesta(row, tienePermisoCostos),
        codigo_externo: (row.repuesto_codigo_externo as string | null) || null,
      })),
      previstos: resPrevistos.rows.map((r) => ({
        repuesto: {
          id: Number(r.id),
          codigo: r.codigo || null,
          codigo_externo: r.codigo_externo || null,
          nombre: r.nombre as string,
          unidad: (r.unidad as string) || 'unidad',
          lleva_stock: Boolean(r.lleva_stock),
        },
        cantidad: Number(r.falta),
        proveedor: r.proveedor_id ? { id: Number(r.proveedor_id), nombre: r.proveedor_nombre as string } : null,
      })),
    });
  } catch (err) {
    return responderError(c, err);
  }
});

// -------------------------------------------------------------
// POST /:id/solicitudes (3.6 y 3.7)
// -------------------------------------------------------------
const invalido = (mensaje: string) => new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje);

/** Solo trabajos ya hechos: lo único que se puede mandar con la intervención finalizada (D-051). */
function soloRealizados(body: unknown): boolean {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const vacia = (v: unknown) => v === undefined || v === null || (Array.isArray(v) && v.length === 0);
  return !vacia(b.servicios_realizados) && vacia(b.pedido_ids) && vacia(b.previstos);
}

export async function leerSolicitud(sid: number, puedeReenviarla: boolean, conCostos: boolean) {
  const res = await pool.query(`${SQL_SOLICITUD} WHERE s.id = $1`, [sid]);
  const costos = await costosDeSolicitudes(pool, [sid], conCostos);
  return armarSolicitud(res.rows[0], puedeReenviarla, costos.get(sid)!);
}

solicitudesCompraApp.post('/:id/solicitudes', async (c) => {
  const client = await pool.connect();
  let sid: number | null = null;
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (!id) throw noEncontrada();
    const usuario = getUsuarioContext(c);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw invalido('Cuerpo JSON inválido');
    }

    await client.query('BEGIN');

    // 1. La intervención, bloqueada; quién y cuándo (1.3); la función, habilitada (1.2)
    const { intervencion, maquina } = await bloquearIntervencion(client, id, usuario);
    validarAutorizacionPedidos(usuario, intervencion);
    const corrige = intervencion.estado === 'FINALIZADA' && soloRealizados(body);
    if (!ESTADOS_PARA_SOLICITAR.includes(intervencion.estado) && !corrige) {
      throw new ErrorNegocio(409, 'ESTADO_NO_PERMITE_PEDIDOS', 'El estado de la intervención no permite pedir materiales');
    }
    if (corrige && !('INTERVENCIONES_CORREGIR' in usuario.permisos)) {
      throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No tiene permiso para corregir una intervención finalizada');
    }
    const compras = await estadoCompras(client);
    if (!compras.habilitado || !compras.email) throw noConfigurado();

    const cuerpo = validarCuerpo(body);
    if (cuerpo.servicios.some((s) => s.horas !== null)) autorizarHoras(usuario, intervencion);
    const motivo = corrige ? validarMotivo((body as Record<string, unknown>).motivo) : null;

    // 2. Los pedidos, los trabajos ya hechos, y la solicitud con su mail y su CSV
    sid = await crearSolicitud(client, { intervencion, maquina, usuario, destino: compras.email, cuerpo, motivo });

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    client.release();
    return responderError(c, err);
  }
  client.release();

  // 3. El envío: después del COMMIT y antes de responder (3.7)
  const enviadoAhora = await mandarSolicitud(sid);
  try {
    return c.json({ ...(await leerSolicitud(sid, true, veCostos(c))), enviado_ahora: enviadoAhora }, 201);
  } catch (err) {
    return responderError(c, err);
  }
});

/** Vuelve a mandar uno, ya autorizado. Devuelve si salió ahora. */
export async function reenviarSolicitud(sid: number): Promise<boolean> {
  if (!(await estadoCompras()).habilitado) throw noConfigurado();
  const r = await enviarSolicitud(sid, { modo: 'reenvio', tiempos: TIEMPOS_SMTP_PEDIDO });
  if (r.resultado === 'CANCELADA') throw solicitudCancelada();
  if (r.resultado === 'DESHABILITADO') throw noConfigurado();
  if (r.resultado === 'RECIENTE') {
    throw new ErrorNegocio(
      409,
      'ENVIO_RECIENTE',
      `Se envió hace menos de ${ESPERA_REENVIO_MINUTOS} minutos. Antes de repetirlo, preguntales si les llegó.`,
      { disponible_en: r.disponible_en }
    );
  }
  if (r.resultado === 'NO_TOMADA') {
    throw new ErrorNegocio(409, 'ENVIO_EN_CURSO', 'El requerimiento se está mandando en este momento. Probá de nuevo en un rato.');
  }
  return r.resultado === 'ENVIADO';
}

/** El CSV guardado, en Windows-1252. */
export function responderCsv(c: Context, sid: number, csv: string) {
  return c.body(new Uint8Array(aWindows1252(csv)), 200, {
    'Content-Type': 'text/csv; charset=windows-1252',
    'Content-Disposition': `attachment; filename="${nombreArchivoCsv(sid)}"`,
  });
}

// -------------------------------------------------------------
// POST /:id/solicitudes/:sid/reenviar
// -------------------------------------------------------------
solicitudesCompraApp.post('/:id/solicitudes/:sid/reenviar', async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    const sid = parseIdRuta(c.req.param('sid'));
    if (!id) throw noEncontrada();
    const usuario = getUsuarioContext(c);
    const intervencion = await intervencionVisible(id, usuario);
    if (!sid) throw solicitudNoEncontrada();
    validarAutorizacionPedidos(usuario, intervencion);

    const res = await pool.query(`${SQL_SOLICITUD} WHERE s.id = $1 AND s.intervencion_id = $2`, [sid, id]);
    if (res.rows.length === 0) throw solicitudNoEncontrada();
    if (intervencion.estado === 'CANCELADA' || res.rows[0].cancelada) throw solicitudCancelada();
    if (!ESTADOS_PARA_REENVIAR.includes(intervencion.estado)) {
      throw new ErrorNegocio(409, 'ESTADO_NO_PERMITE_PEDIDOS', 'El estado de la intervención no permite reenviar el requerimiento');
    }
    const enviado = await reenviarSolicitud(sid);
    return c.json({ ...(await leerSolicitud(sid, true, veCostos(c))), enviado_ahora: enviado }, 200);
  } catch (err) {
    return responderError(c, err);
  }
});

// -------------------------------------------------------------
// GET /:id/solicitudes/:sid/csv
// -------------------------------------------------------------
solicitudesCompraApp.get('/:id/solicitudes/:sid/csv', requirePermission('INTERVENCIONES_VER'), async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    const sid = parseIdRuta(c.req.param('sid'));
    if (!id) throw noEncontrada();
    await intervencionVisible(id, getUsuarioContext(c));
    if (!sid) throw solicitudNoEncontrada();
    const res = await pool.query('SELECT csv FROM solicitudes_compra WHERE id = $1 AND intervencion_id = $2', [sid, id]);
    if (res.rows.length === 0) throw solicitudNoEncontrada();
    return responderCsv(c, sid, res.rows[0].csv);
  } catch (err) {
    return responderError(c, err);
  }
});

export default solicitudesCompraApp;
