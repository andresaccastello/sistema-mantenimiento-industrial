import { Hono } from 'hono';
import type pg from 'pg';
import { pool } from '../db.ts';
import { requirePermission } from '../middleware.ts';
import { ErrorNegocio, responderError } from '../intervenciones/errores.ts';
import { bloquearIntervencion } from '../intervenciones/bloqueos.ts';
import { puedeVerIntervencion, type UsuarioVisibilidad } from '../intervenciones/visibilidad.ts';
import { getUsuarioContext } from '../preventivos/comun.ts';
import { textoOpcional } from '../preventivos/validaciones.ts';
import { parseIdRuta, validarCantidad, validarIdCuerpo } from '../repuestos/validaciones.ts';
import { veCostos } from '../repuestos/permisos.ts';
import { armarPedidoRespuesta, permisosPedidos, validarAutorizacionPedidos } from '../intervencionRepuestos.ts';
import { TIEMPOS_SMTP_PEDIDO } from '../avisos/envioAlMomento.ts';
import { sanitizarError } from '../avisos/transporteEmail.ts';
import { armarCsvSolicitud, aWindows1252, fechaCsv, nombreArchivoCsv, type RenglonCsv } from './csvSolicitud.ts';
import { armarMailSolicitud, textoMaquina } from './mailSolicitud.ts';
import { ESTADOS_PARA_REENVIAR, ESTADOS_PARA_SOLICITAR, estadoCompras } from './comun.ts';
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

const MAXIMO_RENGLONES = 50;

const noEncontrada = () => new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
const solicitudNoEncontrada = () => new ErrorNegocio(404, 'SOLICITUD_NO_ENCONTRADA', 'El requerimiento no existe');
const noConfigurado = () =>
  new ErrorNegocio(409, 'COMPRAS_NO_CONFIGURADO', 'Los requerimientos de materiales no están configurados');
const solicitudCancelada = () =>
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

const SQL_SOLICITUD = `
  SELECT s.id, s.intervencion_id, s.estado_envio, s.intentos, s.enviado_en, s.destino, s.observacion, s.creado_en,
         u.id AS u_id, u.nombre AS u_nombre, u.apellido AS u_apellido,
         (SELECT count(*)::int FROM pedidos_repuesto pr WHERE pr.solicitud_id = s.id) AS renglones,
         ${SQL_CANCELADA} AS cancelada
  FROM solicitudes_compra s
  JOIN intervenciones i ON i.id = s.intervencion_id
  JOIN usuarios u ON u.id = s.creado_por_usuario_id
`;

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** Una solicitud, sin el texto ni el CSV. `puedeReenviarla`: habilitada, gestiona y en un estado que lo permite. */
function armarSolicitud(row: any, puedeReenviarla: boolean, costo: CostoDeSolicitud) {
  const cancelada = Boolean(row.cancelada);
  return {
    id: Number(row.id),
    intervencion_id: Number(row.intervencion_id),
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
const SQL_PEDIDO = `
  SELECT
    pr.*,
    TO_CHAR(pr.pedido_en, 'YYYY-MM-DD') AS pedido_en_str,
    TO_CHAR(pr.esperado_para, 'YYYY-MM-DD') AS esperado_para_str,
    r.codigo AS repuesto_codigo,
    r.codigo_externo AS repuesto_codigo_externo,
    r.nombre AS repuesto_nombre,
    r.unidad AS repuesto_unidad,
    r.lleva_stock AS repuesto_lleva_stock,
    p.nombre AS proveedor_nombre,
    u.nombre AS creador_nombre,
    u.apellido AS creador_apellido,
    u.id AS creador_id,
    sc.estado_envio AS solicitud_estado_envio,
    sc.enviado_en AS solicitud_enviado_en
  FROM pedidos_repuesto pr
  LEFT JOIN repuestos r ON r.id = pr.repuesto_id
  LEFT JOIN proveedores p ON p.id = pr.proveedor_id
  LEFT JOIN usuarios u ON u.id = pr.creado_por_usuario_id
  LEFT JOIN solicitudes_compra sc ON sc.id = pr.solicitud_id
`;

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
interface PrevistoCuerpo {
  repuestoId: number;
  cantidad: number;
  proveedorId: number | null;
}

const invalido = (mensaje: string) => new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje);

function validarCuerpo(body: unknown): { pedidoIds: number[]; previstos: PrevistoCuerpo[]; observacion: string | null } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalido('El cuerpo de la solicitud debe ser un objeto JSON');
  }
  const b = body as Record<string, unknown>;

  let pedidoIds: number[] = [];
  if (b.pedido_ids !== undefined && b.pedido_ids !== null) {
    if (!Array.isArray(b.pedido_ids)) throw invalido('pedido_ids debe ser una lista');
    pedidoIds = b.pedido_ids.map((v) => validarIdCuerpo(v, 'DATOS_INVALIDOS', 'pedido_ids'));
  }

  let previstos: PrevistoCuerpo[] = [];
  if (b.previstos !== undefined && b.previstos !== null) {
    if (!Array.isArray(b.previstos)) throw invalido('previstos debe ser una lista');
    previstos = b.previstos.map((v) => {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) throw invalido('Cada previsto debe ser un objeto');
      const p = v as Record<string, unknown>;
      return {
        repuestoId: validarIdCuerpo(p.repuesto_id, 'DATOS_INVALIDOS', 'previstos.repuesto_id'),
        cantidad: validarCantidad(p.cantidad, 'previstos.cantidad'),
        proveedorId:
          p.proveedor_id === undefined || p.proveedor_id === null
            ? null
            : validarIdCuerpo(p.proveedor_id, 'DATOS_INVALIDOS', 'previstos.proveedor_id'),
      };
    });
  }

  const total = pedidoIds.length + previstos.length;
  if (total < 1 || total > MAXIMO_RENGLONES) {
    throw invalido(`La solicitud lleva de 1 a ${MAXIMO_RENGLONES} renglones`);
  }
  if (new Set(pedidoIds).size !== pedidoIds.length) throw invalido('Hay un pedido repetido');
  if (new Set(previstos.map((p) => p.repuestoId)).size !== previstos.length) throw invalido('Hay un repuesto previsto repetido');

  const observacion = textoOpcional(b.observacion, 'observacion', 500);
  return { pedidoIds, previstos, observacion };
}

/** El texto de un renglón: el nombre del repuesto, el texto libre, o `nombre - texto` si tiene los dos. */
function descripcionRenglon(nombreRepuesto: string | null, descripcion: string | null): string {
  if (nombreRepuesto && descripcion) return `${nombreRepuesto} - ${descripcion}`;
  return nombreRepuesto ?? descripcion ?? '';
}

async function firmaDelSistema(db: Pick<pg.PoolClient, 'query'>): Promise<string> {
  const res = await db.query('SELECT nombre_sistema, nombre_empresa FROM configuracion_sistema WHERE id = 1');
  const row = res.rows[0];
  return (row?.nombre_empresa as string) || (row?.nombre_sistema as string) || 'Sistema de Mantenimiento Industrial';
}

async function leerSolicitud(sid: number, puedeReenviarla: boolean, conCostos: boolean) {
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
    if (!ESTADOS_PARA_SOLICITAR.includes(intervencion.estado)) {
      throw new ErrorNegocio(409, 'ESTADO_NO_PERMITE_PEDIDOS', 'El estado de la intervención no permite pedir materiales');
    }
    const compras = await estadoCompras(client);
    if (!compras.habilitado || !compras.email) throw noConfigurado();

    const { pedidoIds, previstos, observacion } = validarCuerpo(body);
    const hoy = String((await client.query(`SELECT TO_CHAR(hoy_instalacion(), 'YYYY-MM-DD') AS hoy`)).rows[0].hoy);

    // 2. Los pedidos, bloqueados: de la intervención, PENDIENTE y sin solicitud
    const resPed = await client.query(
      `SELECT id, intervencion_id, estado, solicitud_id, TO_CHAR(esperado_para, 'YYYY-MM-DD') AS esperado
       FROM pedidos_repuesto WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`,
      [pedidoIds]
    );
    const porId = new Map(resPed.rows.map((r) => [Number(r.id), r]));
    for (const pid of pedidoIds) {
      const p = porId.get(pid);
      if (!p || Number(p.intervencion_id) !== id) {
        throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', `El pedido N.º ${pid} no es de esta intervención`);
      }
      if (p.estado === 'RECIBIDO' || p.estado === 'CANCELADO') {
        throw new ErrorNegocio(409, 'PEDIDO_CERRADO', `El pedido N.º ${pid} ya está cerrado`);
      }
      if (p.solicitud_id !== null || p.estado !== 'PENDIENTE') {
        throw new ErrorNegocio(409, 'PEDIDO_YA_SOLICITADO', `El pedido N.º ${pid} ya se mandó a administración`);
      }
      if (p.esperado && p.esperado < hoy) {
        throw invalido(`El pedido N.º ${pid} se espera para el ${fechaCsv(p.esperado)}, antes de hoy: cambiá la fecha`);
      }
    }

    // 3. Los pedidos de los previstos
    const ids = [...pedidoIds];
    for (const pv of previstos) {
      const rep = await client.query('SELECT id, activo FROM repuestos WHERE id = $1 FOR SHARE', [pv.repuestoId]);
      if (rep.rows.length === 0 || !rep.rows[0].activo) {
        throw new ErrorNegocio(422, 'REPUESTO_INVALIDO', 'El repuesto no existe o está inactivo');
      }
      if (pv.proveedorId !== null) {
        const prov = await client.query('SELECT id, activo FROM proveedores WHERE id = $1 FOR SHARE', [pv.proveedorId]);
        if (prov.rows.length === 0 || !prov.rows[0].activo) {
          throw new ErrorNegocio(422, 'PROVEEDOR_INVALIDO', 'El proveedor no existe o está inactivo');
        }
      }
      const ins = await client.query(
        `INSERT INTO pedidos_repuesto (
           intervencion_id, repuesto_id, cantidad, proveedor_id, estado, tipo,
           creado_por_usuario_id, actualizado_por_usuario_id, creado_en, actualizado_en
         ) VALUES ($1, $2, $3, $4, 'PENDIENTE', 'MATERIAL', $5, $5, NOW(), NOW())
         RETURNING id`,
        [id, pv.repuestoId, pv.cantidad, pv.proveedorId, usuario.id]
      );
      ids.push(Number(ins.rows[0].id));
    }

    // 4. La solicitud, con el texto y el CSV ya armados
    const resUsr = await client.query('SELECT nombre, apellido, email FROM usuarios WHERE id = $1', [usuario.id]);
    const u = resUsr.rows[0];
    const solicitante = [u.nombre, u.apellido].filter(Boolean).join(' ');
    const responderA = (u.email as string | null)?.trim() || null;

    const resSol = await client.query(
      `INSERT INTO solicitudes_compra (intervencion_id, destino, responder_a, asunto, texto, html, csv, observacion, creado_por_usuario_id)
       VALUES ($1, $2, $3, '', '', '', '', $4, $5) RETURNING id`,
      [id, compras.email, responderA, observacion, usuario.id]
    );
    sid = Number(resSol.rows[0].id);

    const resRen = await client.query(
      `SELECT pr.id, pr.tipo, pr.descripcion, pr.cantidad, pr.observacion,
              TO_CHAR(pr.esperado_para, 'YYYY-MM-DD') AS esperado,
              r.nombre AS repuesto_nombre, r.unidad AS repuesto_unidad, r.codigo_externo AS repuesto_codigo_externo,
              p.nombre AS proveedor_nombre, p.codigo_externo AS proveedor_codigo_externo
       FROM pedidos_repuesto pr
       LEFT JOIN repuestos r ON r.id = pr.repuesto_id
       LEFT JOIN proveedores p ON p.id = pr.proveedor_id
       WHERE pr.id = ANY($1::bigint[])`,
      [ids]
    );
    const filas = new Map(resRen.rows.map((r) => [Number(r.id), r]));
    const renglones: RenglonCsv[] = ids.map((pid) => {
      const r = filas.get(pid)!;
      return {
        tipo: r.tipo,
        articuloCodigo: r.repuesto_codigo_externo || null,
        descripcion: descripcionRenglon(r.repuesto_nombre || null, r.descripcion || null),
        cantidad: Number(r.cantidad),
        unidad: r.repuesto_nombre ? r.repuesto_unidad || 'unidad' : null,
        proveedorCodigo: r.proveedor_codigo_externo || null,
        proveedorNombre: r.proveedor_nombre || null,
        necesarioPara: r.esperado || null,
        observacion: r.observacion || null,
      };
    });

    const resSector = await client.query('SELECT nombre FROM sectores WHERE id = $1', [maquina.sector_id]);
    const mail = armarMailSolicitud({
      solicitud: sid,
      intervencion: id,
      maquinaCodigo: maquina.codigo,
      maquinaNombre: maquina.nombre,
      sector: resSector.rows[0]?.nombre ?? '',
      solicitante,
      solicitanteConEmail: responderA !== null,
      observacionGeneral: observacion,
      renglones,
      firma: await firmaDelSistema(client),
    });
    const csv = armarCsvSolicitud({
      solicitud: sid,
      fecha: hoy,
      intervencion: id,
      maquina: textoMaquina(maquina.codigo, maquina.nombre),
      solicitante,
      observacionGeneral: observacion,
      renglones,
    });
    await client.query('UPDATE solicitudes_compra SET asunto = $1, texto = $2, html = $3, csv = $4 WHERE id = $5', [
      mail.asunto,
      mail.texto,
      mail.html,
      csv,
      sid,
    ]);

    // 5. Los pedidos pasan a PEDIDO, con la fecha de hoy y la solicitud (1.6)
    await client.query(
      `UPDATE pedidos_repuesto
       SET estado = 'PEDIDO', pedido_en = $1::date, solicitud_id = $2,
           actualizado_por_usuario_id = $3, actualizado_en = NOW()
       WHERE id = ANY($4::bigint[])`,
      [hoy, sid, usuario.id, ids]
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    client.release();
    return responderError(c, err);
  }
  client.release();

  // 6. El envío: después del COMMIT y antes de responder (3.7). Si falla, la solicitud queda PENDIENTE.
  let enviadoAhora = false;
  try {
    const r = await enviarSolicitud(sid, { modo: 'pendiente', tiempos: TIEMPOS_SMTP_PEDIDO });
    enviadoAhora = r.resultado === 'ENVIADO';
  } catch (err) {
    console.error(`No se pudo mandar la solicitud de compra ${sid}: ${sanitizarError(err)}`);
  }
  try {
    return c.json({ ...(await leerSolicitud(sid, true, veCostos(c))), enviado_ahora: enviadoAhora }, 201);
  } catch (err) {
    return responderError(c, err);
  }
});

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
    const compras = await estadoCompras();
    if (!compras.habilitado) throw noConfigurado();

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
    return c.json({ ...(await leerSolicitud(sid, true, veCostos(c))), enviado_ahora: r.resultado === 'ENVIADO' }, 200);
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
    return c.body(new Uint8Array(aWindows1252(res.rows[0].csv)), 200, {
      'Content-Type': 'text/csv; charset=windows-1252',
      'Content-Disposition': `attachment; filename="${nombreArchivoCsv(sid)}"`,
    });
  } catch (err) {
    return responderError(c, err);
  }
});

export default solicitudesCompraApp;
