import { Hono } from 'hono';
import pg from 'pg';
import { pool } from './db.ts';
import { requirePermission } from './middleware.ts';
import { ErrorNegocio, responderError } from './intervenciones/errores.ts';
import { validarMotivo } from './validations.ts';
import { bloquearIntervencion } from './intervenciones/bloqueos.ts';
import { UsuarioVisibilidad, puedeVerIntervencion } from './intervenciones/visibilidad.ts';
import { veCostos, puedeCargarCostos } from './repuestos/permisos.ts';
import {
  validarCantidad,
  validarCosto,
  parseIdRuta,
  validarIdCuerpo,
  validarBooleano,
} from './repuestos/validaciones.ts';
import { moverStock, cambiarCosto } from './repuestos/stock.ts';
import {
  autorizarRegistroConsumo,
  autorizarAnulacionConsumo,
  registrarConsumo,
  anularConsumo,
} from './repuestos/consumos.ts';
import {
  COLUMNA_RECIBIDA,
  COLUMNAS_REALIZACION,
  JOIN_REALIZACION,
  costoDelSistemaContable,
  estadoCompras,
  noConfigurado,
  realizacionDePedido,
  recepcionDePedido,
  solicitudDePedido,
} from './compras/comun.ts';
import { ejecucionSinServicio } from './compras/ejecucion.ts';
import {
  autorizarHoras,
  corregirRealizacion,
  fechaDelCuerpo,
  horasDelCuerpo,
  insertarHorasServicio,
  quienDelCuerpo,
  resolverQuien,
  type QuienHizo,
} from './compras/servicios.ts';
import { textoRenglonAuditoria } from './intervencionCostos.ts';
import { registrarAuditoria } from './intervenciones/auditoria.ts';
import {
  costoPorRequerimiento,
  costosPendientes,
  recibidosDeIntervencion,
  SQL_USO_CON_COSTO_RECIBIDO,
  SQL_USOS_SIN_SU_COSTO,
} from './compras/recibidos.ts';

const intervencionRepuestosApp = new Hono();

function getUsuarioContext(c: any): UsuarioVisibilidad {
  return {
    id: (c.get as any)('userId') as number,
    permisos: ((c.get as any)('userPermissionsMap') as Record<string, any>) || {},
    sectores: ((c.get as any)('userSectores') as number[]) || [],
  };
}

export function permisosRepuestos(
  usuario: UsuarioVisibilidad,
  intervencion: { estado: string; responsable_usuario_id: number | null }
): { puede_registrar: boolean; puede_anular: boolean } {
  const tieneCambiarEstado = 'INTERVENCIONES_CAMBIAR_ESTADO' in usuario.permisos;
  const esResponsable =
    intervencion.responsable_usuario_id !== null &&
    Number(intervencion.responsable_usuario_id) === usuario.id;
  const tieneAsignar = 'INTERVENCIONES_ASIGNAR' in usuario.permisos;
  const tieneCorregir = 'INTERVENCIONES_CORREGIR' in usuario.permisos;

  const esActor = esResponsable || tieneAsignar;

  let puede_registrar = false;
  let puede_anular = false;

  if (intervencion.estado === 'EN_PROCESO' || intervencion.estado === 'EN_ESPERA_REPUESTOS') {
    puede_registrar = tieneCambiarEstado && esActor;
    puede_anular = tieneCambiarEstado && esActor;
  } else if (intervencion.estado === 'FINALIZADA') {
    puede_registrar = tieneCorregir;
    puede_anular = tieneCorregir;
  } else if (intervencion.estado === 'CANCELADA') {
    puede_registrar = false;
    puede_anular = tieneCorregir;
  } else {
    // PENDIENTE
    puede_registrar = false;
    puede_anular = false;
  }

  return { puede_registrar, puede_anular };
}

export function validarAutorizacionPedidos(
  usuario: UsuarioVisibilidad,
  intervencion: { estado: string; responsable_usuario_id: number | null }
) {
  const tieneGestionarRepuestos = 'REPUESTOS_GESTIONAR' in usuario.permisos;
  if (tieneGestionarRepuestos) {
    return;
  }

  const tieneCambiarEstado = 'INTERVENCIONES_CAMBIAR_ESTADO' in usuario.permisos;
  const esResponsable =
    intervencion.responsable_usuario_id !== null &&
    Number(intervencion.responsable_usuario_id) === usuario.id;
  const tieneAsignar = 'INTERVENCIONES_ASIGNAR' in usuario.permisos;

  if (tieneCambiarEstado) {
    if (esResponsable || tieneAsignar) {
      return;
    }
    throw new ErrorNegocio(403, 'NO_ES_RESPONSABLE', 'No es el responsable de la intervención ni tiene permiso de asignación');
  }

  throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'Permisos insuficientes para gestionar pedidos de repuesto');
}

export function permisosPedidos(
  usuario: UsuarioVisibilidad,
  intervencion: { estado: string; responsable_usuario_id: number | null }
): { puede_crear: boolean; puede_gestionar: boolean } {
  const tieneGestionarRepuestos = 'REPUESTOS_GESTIONAR' in usuario.permisos;
  const tieneCambiarEstado = 'INTERVENCIONES_CAMBIAR_ESTADO' in usuario.permisos;
  const esResponsable =
    intervencion.responsable_usuario_id !== null &&
    Number(intervencion.responsable_usuario_id) === usuario.id;
  const tieneAsignar = 'INTERVENCIONES_ASIGNAR' in usuario.permisos;
  const esActor = esResponsable || tieneAsignar;

  const puede_gestionar = tieneGestionarRepuestos || (tieneCambiarEstado && esActor);
  const estadoPermiteCrear =
    intervencion.estado === 'EN_PROCESO' || intervencion.estado === 'EN_ESPERA_REPUESTOS';
  const puede_crear = puede_gestionar && estadoPermiteCrear;

  return { puede_crear, puede_gestionar };
}

/** CO1, 3.3: `MATERIAL` (si no viene) o `SERVICIO`. */
function validarTipoPedido(val: unknown): 'MATERIAL' | 'SERVICIO' {
  if (val === undefined || val === null) return 'MATERIAL';
  if (val !== 'MATERIAL' && val !== 'SERVICIO') {
    throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'El tipo del pedido debe ser MATERIAL o SERVICIO');
  }
  return val;
}

function validarFechaYYYYMMDD(fechaStr: unknown, campo: string): string {
  if (typeof fechaStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fechaStr)) {
    throw new ErrorNegocio(422, 'DATOS_INVALIDOS', `El campo ${campo} debe tener formato YYYY-MM-DD`);
  }
  const [y, m, d] = fechaStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    throw new ErrorNegocio(422, 'DATOS_INVALIDOS', `El campo ${campo} no es una fecha válida en el calendario`);
  }
  return fechaStr;
}

const SQL_CONSUMO_COMPLETO = `
  SELECT
    ir.*,
    ROUND(ir.cantidad * ir.costo_unitario_aplicado, 2) AS importe,
    ${SQL_USO_CON_COSTO_RECIBIDO} AS costo_recibido,
    esp.solicitud_id AS esp_solicitud_id,
    esp.recibidos AS esp_recibidos,
    esp.usos AS esp_usos,
    r.codigo AS repuesto_codigo,
    r.nombre AS repuesto_nombre,
    r.unidad AS repuesto_unidad,
    reg.id AS reg_user_id,
    reg.nombre AS reg_user_nombre,
    reg.apellido AS reg_user_apellido,
    anul.id AS anul_user_id,
    anul.nombre AS anul_user_nombre,
    anul.apellido AS anul_user_apellido
  FROM intervencion_repuestos ir
  JOIN repuestos r ON r.id = ir.repuesto_id
  LEFT JOIN usuarios reg ON reg.id = ir.registrado_por_usuario_id
  LEFT JOIN usuarios anul ON anul.id = ir.anulado_por_usuario_id
  LEFT JOIN LATERAL (
    SELECT u.solicitud_id, u.recibidos, u.usos FROM ${SQL_USOS_SIN_SU_COSTO} u
    WHERE u.intervencion_id = ir.intervencion_id AND u.id = ir.id
  ) esp ON TRUE
`;

function armarConsumoRespuesta(row: any, tienePermisoCostos: boolean) {
  const cantidad = Number(row.cantidad);
  const costoAplicado = tienePermisoCostos ? Number(row.costo_unitario_aplicado) : null;
  const importe = tienePermisoCostos && row.importe !== null && row.importe !== undefined
    ? Number(row.importe)
    : null;

  return {
    id: Number(row.id),
    repuesto: {
      id: Number(row.repuesto_id),
      codigo: row.repuesto_codigo || null,
      nombre: row.repuesto_nombre,
      unidad: row.repuesto_unidad || 'unidad',
    },
    cantidad,
    costo_unitario_aplicado: costoAplicado,
    importe,
    observacion: row.observacion || null,
    registrado_por: row.reg_user_id
      ? {
          id: Number(row.reg_user_id),
          nombre: row.reg_user_nombre,
          apellido: row.reg_user_apellido || null,
        }
      : null,
    registrado_en: row.creado_en,
    movimiento_id: row.movimiento_id ? Number(row.movimiento_id) : null,
    movio_stock: row.movimiento_id !== null,
    anulado: row.anulado_en !== null,
    anulado_por: row.anul_user_id
      ? {
          id: Number(row.anul_user_id),
          nombre: row.anul_user_nombre,
          apellido: row.anul_user_apellido || null,
        }
      : null,
    anulado_en: row.anulado_en || null,
    motivo_anulacion: row.motivo_anulacion || null,
    motivo_sin_pedido: row.motivo_sin_pedido || null,
    // CO3, 5.5 (D-048): su costo llega del sistema contable, y si ya llegó
    costo_por_recibir: Boolean(row.costo_por_recibir),
    costo_recibido: Boolean(row.costo_por_recibir && row.costo_recibido),
    // D-050: sin su costo por repuesto, lo que se sabe por su requerimiento
    costo_requerimiento: costoPorRequerimiento(row.esp_solicitud_id, row.esp_recibidos, row.esp_usos),
  };
}

/** CO1, 8.3: por qué un uso se carga a mano, sin requerimiento. */
const MOTIVOS_SIN_PEDIDO = ['YA_DISPONIBLE', 'COMPRA_URGENTE', 'OTRO'] as const;

function validarMotivoSinPedido(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  if (typeof val !== 'string' || !(MOTIVOS_SIN_PEDIDO as readonly string[]).includes(val)) {
    throw new ErrorNegocio(422, 'DATOS_INVALIDOS', `motivo_sin_pedido debe ser ${MOTIVOS_SIN_PEDIDO.join(', ')}`, {
      campo: 'motivo_sin_pedido',
    });
  }
  return val;
}

/** Un pedido con lo que muestra la respuesta. Le falta el WHERE. */
export const SQL_PEDIDO = `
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
    sc.enviado_en AS solicitud_enviado_en,
    ${COLUMNA_RECIBIDA},
    ${COLUMNAS_REALIZACION}
  FROM pedidos_repuesto pr
  LEFT JOIN repuestos r ON r.id = pr.repuesto_id
  LEFT JOIN proveedores p ON p.id = pr.proveedor_id
  LEFT JOIN usuarios u ON u.id = pr.creado_por_usuario_id
  LEFT JOIN solicitudes_compra sc ON sc.id = pr.solicitud_id
  ${JOIN_REALIZACION}
`;

/**
 * Un pedido de la intervención. PC1, 4: suma costo_unitario (solo con permiso de costos), comprobante y consumo_id.
 * CO1, 3.3: suma tipo y solicitud (las columnas solicitud_estado_envio y solicitud_enviado_en, de solicitudes_compra).
 */
export function armarPedidoRespuesta(row: any, tienePermisoCostos: boolean) {
  return {
    id: Number(row.id),
    /** Nula en uno para stock (D-054). */
    intervencion_id: row.intervencion_id === null ? null : Number(row.intervencion_id),
    tipo: row.tipo as 'MATERIAL' | 'SERVICIO',
    repuesto: row.repuesto_id
      ? {
          id: Number(row.repuesto_id),
          codigo: row.repuesto_codigo || null,
          nombre: row.repuesto_nombre,
          unidad: row.repuesto_unidad || 'unidad',
          lleva_stock: Boolean(row.repuesto_lleva_stock),
        }
      : null,
    descripcion: row.descripcion || null,
    cantidad: Number(row.cantidad),
    ...recepcionDePedido(row),
    proveedor: row.proveedor_id
      ? {
          id: Number(row.proveedor_id),
          nombre: row.proveedor_nombre,
        }
      : null,
    estado: row.estado,
    pedido_en: row.pedido_en_str || null,
    esperado_para: row.esperado_para_str || null,
    recibido_en: row.recibido_en || null,
    observacion: row.observacion || null,
    motivo_cancelacion: row.motivo_cancelacion || null,
    ingreso_stock: row.movimiento_id !== null,
    costo_unitario:
      tienePermisoCostos && row.costo_unitario !== null && row.costo_unitario !== undefined
        ? Number(row.costo_unitario)
        : null,
    comprobante: row.comprobante || null,
    consumo_id: row.consumo_id ? Number(row.consumo_id) : null,
    solicitud: solicitudDePedido(row),
    realizacion: realizacionDePedido(row),
    creado_por: row.creador_id
      ? {
          id: Number(row.creador_id),
          nombre: row.creador_nombre,
          apellido: row.creador_apellido || null,
        }
      : null,
    creado_en: row.creado_en,
    actualizado_en: row.actualizado_en,
  };
}

// -------------------------------------------------------------
// 5.1 Consumos en la intervención
// -------------------------------------------------------------

// GET /:id/repuestos
intervencionRepuestosApp.get('/:id/repuestos', requirePermission('INTERVENCIONES_VER'), async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (!id) {
      throw new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
    }
    const usuario = getUsuarioContext(c);

    // Valida existencia, no eliminación y visibilidad sin bloquear
    const resI = await pool.query(
      `SELECT i.id, i.estado, i.responsable_usuario_id, i.creado_por_usuario_id, i.eliminado_en,
              i.costo_repuestos, m.sector_id
       FROM intervenciones i
       JOIN maquinas m ON m.id = i.maquina_id
       WHERE i.id = $1`,
      [id]
    );

    if (resI.rows.length === 0 || resI.rows[0].eliminado_en !== null) {
      throw new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
    }

    const intervencion = resI.rows[0];
    const visible = puedeVerIntervencion(usuario, {
      creado_por_usuario_id: Number(intervencion.creado_por_usuario_id),
      responsable_usuario_id: intervencion.responsable_usuario_id ? Number(intervencion.responsable_usuario_id) : null,
      sector_id: Number(intervencion.sector_id),
    });

    if (!visible) {
      throw new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
    }

    const tienePermisoCostos = veCostos(c);
    const { puede_registrar, puede_anular } = permisosRepuestos(usuario, intervencion);

    const sql = `
      ${SQL_CONSUMO_COMPLETO}
      WHERE ir.intervencion_id = $1
      ORDER BY ir.id ASC
    `;

    const res = await pool.query(sql, [id]);
    const consumos = res.rows.map((row) => armarConsumoRespuesta(row, tienePermisoCostos));
    const totalRepuestos = tienePermisoCostos ? Number(intervencion.costo_repuestos || 0) : null;

    return c.json(
      {
        consumos,
        total_repuestos: totalRepuestos,
        recibidos: await recibidosDeIntervencion(pool, id, tienePermisoCostos),
        costos_pendientes: await costosPendientes(pool, id),
        ve_costos: tienePermisoCostos,
        puede_registrar,
        puede_anular,
      },
      200
    );
  } catch (err) {
    return responderError(c, err);
  }
});

// POST /:id/repuestos
intervencionRepuestosApp.post('/:id/repuestos', async (c) => {
  const client = await pool.connect();
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (!id) {
      throw new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
    }
    const usuario = getUsuarioContext(c);

    let body: any;
    try {
      body = await c.req.json();
    } catch {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Cuerpo JSON inválido');
    }

    await client.query('BEGIN');

    // 1. Bloqueo de máquina e intervención y control de visibilidad
    const { intervencion } = await bloquearIntervencion(client, id, usuario);

    // 2. Control de permisos según el estado
    const motivo = autorizarRegistroConsumo(usuario, intervencion, body.motivo);

    // 3. Validar campos del consumo
    const repuestoId = validarIdCuerpo(body.repuesto_id, 'DATOS_INVALIDOS', 'repuesto_id');

    const cantidad = validarCantidad(body.cantidad, 'cantidad');

    const observacion = typeof body.observacion === 'string' && body.observacion.trim()
      ? body.observacion.trim()
      : null;
    if (observacion && observacion.length > 500) {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'La observación no puede superar los 500 caracteres');
    }

    // CO1, 8.3: con la función habilitada y la intervención abierta, cargarlo a mano dice por qué.
    // En una FINALIZADA no se pide (la corrección ya lleva su motivo); con la función apagada, es opcional.
    // CO7 (D-054): tampoco si el repuesto lleva stock, porque sale del depósito.
    const motivoSinPedido = validarMotivoSinPedido(body.motivo_sin_pedido);
    if (motivoSinPedido === 'OTRO' && !observacion) {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Con el motivo «Otro», contá en la observación por qué', {
        campo: 'observacion',
      });
    }
    const abierta = intervencion.estado === 'EN_PROCESO' || intervencion.estado === 'EN_ESPERA_REPUESTOS';
    if (motivoSinPedido === null && abierta && (await estadoCompras(client)).habilitado) {
      // FOR UPDATE, como registrarConsumo: que no deje de llevar stock entre esto y el uso
      const rep = await client.query('SELECT lleva_stock FROM repuestos WHERE id = $1 FOR UPDATE', [repuestoId]);
      if (rep.rows[0]?.lleva_stock !== true) {
        throw new ErrorNegocio(
          422,
          'MOTIVO_SIN_PEDIDO_REQUERIDO',
          'Para cargarlo sin requerimiento, elegí el motivo: ya lo tenía mantenimiento, se compró de urgencia u otro',
          { campo: 'motivo_sin_pedido' }
        );
      }
    }

    // 4. Registrar el consumo: stock, costos y auditoría
    const consumoId = await registrarConsumo(client, {
      intervencionId: id,
      estadoIntervencion: intervencion.estado,
      usuarioId: usuario.id,
      repuestoId,
      cantidad,
      observacion,
      motivo,
      costoUnitario: body.costo_unitario,
      puedeCargarCostos: puedeCargarCostos(c),
      motivoSinPedido,
    });

    await client.query('COMMIT');

    const tienePermisoCostos = veCostos(c);
    const resConsumo = await pool.query(
      `${SQL_CONSUMO_COMPLETO} WHERE ir.id = $1`,
      [consumoId]
    );

    return c.json(armarConsumoRespuesta(resConsumo.rows[0], tienePermisoCostos), 201);
  } catch (err) {
    await client.query('ROLLBACK');
    return responderError(c, err);
  } finally {
    client.release();
  }
});

// POST /:id/repuestos/:consumoId/anular
intervencionRepuestosApp.post('/:id/repuestos/:consumoId/anular', async (c) => {
  const client = await pool.connect();
  try {
    const id = parseIdRuta(c.req.param('id'));
    const consumoId = parseIdRuta(c.req.param('consumoId'));
    if (!id || !consumoId) {
      throw new ErrorNegocio(404, 'CONSUMO_NO_ENCONTRADO', 'Consumo no encontrado');
    }
    const usuario = getUsuarioContext(c);

    let body: any;
    try {
      body = await c.req.json();
    } catch {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Cuerpo JSON inválido');
    }

    const motivoTrim = validarMotivo(body.motivo);

    await client.query('BEGIN');

    // 1. Bloqueo de máquina e intervención
    const { intervencion } = await bloquearIntervencion(client, id, usuario);

    // 2. Control de permisos
    autorizarAnulacionConsumo(usuario, intervencion);

    // 3. Anular: devolución de stock, costos y auditoría
    await anularConsumo(client, {
      intervencionId: id,
      estadoIntervencion: intervencion.estado,
      usuarioId: usuario.id,
      consumoId,
      motivo: motivoTrim,
    });

    await client.query('COMMIT');

    const tienePermisoCostos = veCostos(c);
    const resConsumo = await pool.query(
      `${SQL_CONSUMO_COMPLETO} WHERE ir.id = $1`,
      [consumoId]
    );

    return c.json(armarConsumoRespuesta(resConsumo.rows[0], tienePermisoCostos), 200);
  } catch (err) {
    await client.query('ROLLBACK');
    return responderError(c, err);
  } finally {
    client.release();
  }
});

// -------------------------------------------------------------
// 5.2 Pedidos en la intervención
// -------------------------------------------------------------

// GET /:id/pedidos
intervencionRepuestosApp.get('/:id/pedidos', requirePermission('INTERVENCIONES_VER'), async (c) => {
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (!id) {
      throw new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
    }
    const usuario = getUsuarioContext(c);

    // Valida existencia, no eliminación y visibilidad sin bloquear
    const resI = await pool.query(
      `SELECT i.id, i.estado, i.responsable_usuario_id, i.creado_por_usuario_id, i.eliminado_en, m.sector_id
       FROM intervenciones i
       JOIN maquinas m ON m.id = i.maquina_id
       WHERE i.id = $1`,
      [id]
    );

    if (resI.rows.length === 0 || resI.rows[0].eliminado_en !== null) {
      throw new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
    }

    const intervencion = resI.rows[0];
    const visible = puedeVerIntervencion(usuario, {
      creado_por_usuario_id: Number(intervencion.creado_por_usuario_id),
      responsable_usuario_id: intervencion.responsable_usuario_id ? Number(intervencion.responsable_usuario_id) : null,
      sector_id: Number(intervencion.sector_id),
    });

    if (!visible) {
      throw new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
    }

    const { puede_crear, puede_gestionar } = permisosPedidos(usuario, intervencion);

    const sql = `
      ${SQL_PEDIDO}
      WHERE pr.intervencion_id = $1
      ORDER BY
        CASE WHEN pr.estado IN ('PENDIENTE', 'PEDIDO') THEN 0 ELSE 1 END ASC,
        pr.id ASC
    `;

    const res = await pool.query(sql, [id]);
    const pedidos = res.rows.map((row) => armarPedidoRespuesta(row, veCostos(c)));

    return c.json(
      {
        pedidos,
        puede_crear,
        puede_gestionar,
      },
      200
    );
  } catch (err) {
    return responderError(c, err);
  }
});

// POST /:id/pedidos
intervencionRepuestosApp.post('/:id/pedidos', async (c) => {
  const client = await pool.connect();
  try {
    const id = parseIdRuta(c.req.param('id'));
    if (!id) {
      throw new ErrorNegocio(404, 'INTERVENCION_NO_ENCONTRADA', 'Intervención no encontrada');
    }
    const usuario = getUsuarioContext(c);

    let body: any;
    try {
      body = await c.req.json();
    } catch {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Cuerpo JSON inválido');
    }

    await client.query('BEGIN');

    const { intervencion } = await bloquearIntervencion(client, id, usuario);

    // Permisos y estado
    validarAutorizacionPedidos(usuario, intervencion);

    if (intervencion.estado !== 'EN_PROCESO' && intervencion.estado !== 'EN_ESPERA_REPUESTOS') {
      throw new ErrorNegocio(409, 'ESTADO_NO_PERMITE_PEDIDOS', 'El estado de la intervención no permite crear pedidos');
    }

    // CO1, 3.3: material o servicio de un tercero. Un servicio es siempre texto libre.
    const tipo = validarTipoPedido(body.tipo);

    // Validar repuesto_id y descripción
    let repuestoId: number | null = null;
    if (body.repuesto_id !== undefined && body.repuesto_id !== null) {
      if (tipo === 'SERVICIO') {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Un servicio de un tercero no lleva repuesto del catálogo');
      }
      repuestoId = validarIdCuerpo(body.repuesto_id, 'REPUESTO_INVALIDO', 'repuesto_id');
      const repRes = await client.query('SELECT id, activo FROM repuestos WHERE id = $1 FOR SHARE', [repuestoId]);
      if (repRes.rows.length === 0 || !repRes.rows[0].activo) {
        throw new ErrorNegocio(422, 'REPUESTO_INVALIDO', 'El repuesto no existe o está inactivo');
      }
    }

    let descripcion: string | null = null;
    if (body.descripcion !== undefined && body.descripcion !== null) {
      const dTrim = typeof body.descripcion === 'string' ? body.descripcion.trim() : '';
      if (dTrim.length > 200) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'La descripción no puede superar los 200 caracteres');
      }
      descripcion = dTrim.length > 0 ? dTrim : null;
    }

    if (repuestoId === null) {
      if (!descripcion || descripcion.length < 3) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Debe indicar un repuesto o una descripción de al menos 3 caracteres');
      }
    }

    // cantidad
    const cantidad = validarCantidad(body.cantidad, 'cantidad');

    // proveedor_id
    let proveedorId: number | null = null;
    if (body.proveedor_id !== undefined && body.proveedor_id !== null) {
      proveedorId = validarIdCuerpo(body.proveedor_id, 'PROVEEDOR_INVALIDO', 'proveedor_id');
      const provRes = await client.query('SELECT id, activo FROM proveedores WHERE id = $1 FOR SHARE', [proveedorId]);
      if (provRes.rows.length === 0 || !provRes.rows[0].activo) {
        throw new ErrorNegocio(422, 'PROVEEDOR_INVALIDO', 'El proveedor no existe o está inactivo');
      }
    }

    // pedido_en y esperado_para
    let pedidoEn: string | null = null;
    if (body.pedido_en !== undefined && body.pedido_en !== null) {
      pedidoEn = validarFechaYYYYMMDD(body.pedido_en, 'pedido_en');
    }

    let esperadoPara: string | null = null;
    if (body.esperado_para !== undefined && body.esperado_para !== null) {
      esperadoPara = validarFechaYYYYMMDD(body.esperado_para, 'esperado_para');
    }

    if (pedidoEn && esperadoPara && esperadoPara < pedidoEn) {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'La fecha esperada no puede ser anterior a la fecha de pedido');
    }

    const estado = pedidoEn ? 'PEDIDO' : 'PENDIENTE';

    const observacion = typeof body.observacion === 'string' && body.observacion.trim()
      ? body.observacion.trim()
      : null;
    if (observacion && observacion.length > 500) {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'La observación no puede superar los 500 caracteres');
    }

    const ins = await client.query(
      `INSERT INTO pedidos_repuesto (
         intervencion_id, repuesto_id, descripcion, cantidad, proveedor_id, estado,
         pedido_en, esperado_para, observacion, creado_por_usuario_id, actualizado_por_usuario_id,
         creado_en, actualizado_en, tipo
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, NOW(), NOW(), $11)
       RETURNING id`,
      [
        id,
        repuestoId,
        descripcion,
        cantidad,
        proveedorId,
        estado,
        pedidoEn,
        esperadoPara,
        observacion,
        usuario.id,
        tipo,
      ]
    );
    const pedidoId = Number(ins.rows[0].id);

    await client.query('COMMIT');

    const resDet = await pool.query(`${SQL_PEDIDO} WHERE pr.id = $1`, [pedidoId]);
    return c.json(armarPedidoRespuesta(resDet.rows[0], veCostos(c)), 201);
  } catch (err) {
    await client.query('ROLLBACK');
    return responderError(c, err);
  } finally {
    client.release();
  }
});

// PATCH /:id/pedidos/:pedidoId
intervencionRepuestosApp.patch('/:id/pedidos/:pedidoId', async (c) => {
  const client = await pool.connect();
  try {
    const id = parseIdRuta(c.req.param('id'));
    const pedidoId = parseIdRuta(c.req.param('pedidoId'));
    if (!id || !pedidoId) {
      throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', 'Pedido no encontrado');
    }
    const usuario = getUsuarioContext(c);

    let body: any;
    try {
      body = await c.req.json();
    } catch {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Cuerpo JSON inválido');
    }

    await client.query('BEGIN');

    const { intervencion } = await bloquearIntervencion(client, id, usuario);
    validarAutorizacionPedidos(usuario, intervencion);

    const pedRes = await client.query(
      `SELECT pr.*,
              TO_CHAR(pr.pedido_en, 'YYYY-MM-DD') AS pedido_en_str,
              TO_CHAR(pr.esperado_para, 'YYYY-MM-DD') AS esperado_para_str
       FROM pedidos_repuesto pr
       WHERE pr.id = $1 FOR UPDATE`,
      [pedidoId]
    );
    if (pedRes.rows.length === 0 || Number(pedRes.rows[0].intervencion_id) !== id) {
      throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', 'Pedido no encontrado');
    }
    const actual = pedRes.rows[0];

    if (actual.estado === 'RECIBIDO' || actual.estado === 'CANCELADO') {
      throw new ErrorNegocio(409, 'PEDIDO_CERRADO', 'No se puede modificar un pedido cerrado');
    }

    const yaSolicitado = actual.solicitud_id !== null;
    const errorYaSolicitado = () =>
      new ErrorNegocio(
        409,
        'PEDIDO_YA_SOLICITADO',
        'Este pedido ya se mandó a administración: solo se pueden cambiar la fecha esperada y la observación. Para corregirlo, cancelalo y pedilo de nuevo.'
      );

    // CO1, 3.3: el tipo no se cambia
    if (body.tipo !== undefined && body.tipo !== actual.tipo) {
      if (yaSolicitado) throw errorYaSolicitado();
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'No se puede cambiar el tipo del pedido');
    }
    if (actual.tipo === 'SERVICIO' && body.repuesto_id !== undefined && body.repuesto_id !== null) {
      if (yaSolicitado) throw errorYaSolicitado();
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Un servicio de un tercero no lleva repuesto del catálogo');
    }

    let repuestoId = actual.repuesto_id;
    if (body.repuesto_id !== undefined) {
      if (body.repuesto_id === null) {
        repuestoId = null;
      } else {
        const rId = validarIdCuerpo(body.repuesto_id, 'REPUESTO_INVALIDO', 'repuesto_id');
        const repRes = await client.query('SELECT id, activo FROM repuestos WHERE id = $1 FOR SHARE', [rId]);
        if (repRes.rows.length === 0 || !repRes.rows[0].activo) {
          throw new ErrorNegocio(422, 'REPUESTO_INVALIDO', 'El repuesto no existe o está inactivo');
        }
        repuestoId = rId;
      }
    }

    let descripcion = actual.descripcion;
    if (body.descripcion !== undefined) {
      if (body.descripcion === null) {
        descripcion = null;
      } else {
        const dTrim = typeof body.descripcion === 'string' ? body.descripcion.trim() : '';
        if (dTrim.length > 200) {
          throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'La descripción no puede superar los 200 caracteres');
        }
        descripcion = dTrim.length > 0 ? dTrim : null;
      }
    }

    if (repuestoId === null) {
      if (!descripcion || descripcion.length < 3) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Debe indicar un repuesto o una descripción de al menos 3 caracteres');
      }
    }

    let cantidad = Number(actual.cantidad);
    if (body.cantidad !== undefined) {
      cantidad = validarCantidad(body.cantidad, 'cantidad');
    }

    let proveedorId = actual.proveedor_id;
    if (body.proveedor_id !== undefined) {
      if (body.proveedor_id === null) {
        proveedorId = null;
      } else {
        const pId = validarIdCuerpo(body.proveedor_id, 'PROVEEDOR_INVALIDO', 'proveedor_id');
        const provRes = await client.query('SELECT id, activo FROM proveedores WHERE id = $1 FOR SHARE', [pId]);
        if (provRes.rows.length === 0 || !provRes.rows[0].activo) {
          throw new ErrorNegocio(422, 'PROVEEDOR_INVALIDO', 'El proveedor no existe o está inactivo');
        }
        proveedorId = pId;
      }
    }

    let pedidoEn = actual.pedido_en_str;
    if (body.pedido_en !== undefined) {
      if (body.pedido_en === null) {
        pedidoEn = null;
      } else {
        pedidoEn = validarFechaYYYYMMDD(body.pedido_en, 'pedido_en');
      }
    }

    let esperadoPara = actual.esperado_para_str;
    if (body.esperado_para !== undefined) {
      if (body.esperado_para === null) {
        esperadoPara = null;
      } else {
        esperadoPara = validarFechaYYYYMMDD(body.esperado_para, 'esperado_para');
      }
    }

    if (pedidoEn && esperadoPara && esperadoPara < pedidoEn) {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'La fecha esperada no puede ser anterior a la fecha de pedido');
    }

    const estado = pedidoEn ? 'PEDIDO' : 'PENDIENTE';

    let observacion = actual.observacion;
    if (body.observacion !== undefined) {
      if (body.observacion === null) {
        observacion = null;
      } else {
        const oTrim = typeof body.observacion === 'string' ? body.observacion.trim() : '';
        if (oTrim.length > 500) {
          throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'La observación no puede superar los 500 caracteres');
        }
        observacion = oTrim.length > 0 ? oTrim : null;
      }
    }

    // CO1, 1.7: lo enviado no se cambia. En un pedido ya solicitado, solo la fecha esperada y la observación.
    if (yaSolicitado) {
      const idONulo = (v: unknown) => (v === null || v === undefined ? null : Number(v));
      const cambia =
        idONulo(repuestoId) !== idONulo(actual.repuesto_id) ||
        (descripcion ?? null) !== (actual.descripcion ?? null) ||
        Math.abs(cantidad - Number(actual.cantidad)) > 1e-9 ||
        idONulo(proveedorId) !== idONulo(actual.proveedor_id) ||
        (pedidoEn ?? null) !== (actual.pedido_en_str ?? null);
      if (cambia) throw errorYaSolicitado();
    }

    await client.query(
      `UPDATE pedidos_repuesto
       SET repuesto_id = $1, descripcion = $2, cantidad = $3, proveedor_id = $4,
           estado = $5, pedido_en = $6, esperado_para = $7, observacion = $8,
           actualizado_por_usuario_id = $9, actualizado_en = NOW()
       WHERE id = $10`,
      [
        repuestoId,
        descripcion,
        cantidad,
        proveedorId,
        estado,
        pedidoEn,
        esperadoPara,
        observacion,
        usuario.id,
        pedidoId,
      ]
    );

    await client.query('COMMIT');

    const resDet = await pool.query(`${SQL_PEDIDO} WHERE pr.id = $1`, [pedidoId]);
    return c.json(armarPedidoRespuesta(resDet.rows[0], veCostos(c)), 200);
  } catch (err) {
    await client.query('ROLLBACK');
    return responderError(c, err);
  } finally {
    client.release();
  }
});

/**
 * CO1, 8.4: la tarea sin hacer de la intervención que tiene previsto el repuesto (la primera, en su orden),
 * o null. La intervención ya está bloqueada; las tareas se leen con FOR SHARE.
 */
async function tareaConPrevisto(client: pg.PoolClient, intervencionId: number, repuestoId: number): Promise<string | null> {
  const r = await client.query(
    `SELECT it.accion
     FROM intervencion_tarea_repuestos itr
     JOIN intervencion_tareas it ON it.id = itr.intervencion_tarea_id
     WHERE it.intervencion_id = $1 AND itr.repuesto_id = $2 AND NOT it.hecha
     ORDER BY it.orden, it.id
     LIMIT 1
     FOR SHARE OF it`,
    [intervencionId, repuestoId]
  );
  return r.rows.length > 0 ? String(r.rows[0].accion) : null;
}

function textoRepuestoPrevisto(tarea: string): string {
  return `Está previsto en la tarea «${tarea}»: se carga como usado cuando la marcás como hecha.`;
}

// POST /:id/pedidos/:pedidoId/recibir
intervencionRepuestosApp.post('/:id/pedidos/:pedidoId/recibir', async (c) => {
  const client = await pool.connect();
  try {
    const id = parseIdRuta(c.req.param('id'));
    const pedidoId = parseIdRuta(c.req.param('pedidoId'));
    if (!id || !pedidoId) {
      throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', 'Pedido no encontrado');
    }
    const usuario = getUsuarioContext(c);

    let body: any = {};
    try {
      body = await c.req.json();
    } catch {
      // cuerpo opcional
    }

    await client.query('BEGIN');

    const { intervencion } = await bloquearIntervencion(client, id, usuario);
    validarAutorizacionPedidos(usuario, intervencion);

    const pedRes = await client.query(
      `SELECT pr.*,
              TO_CHAR(pr.pedido_en, 'YYYY-MM-DD') AS pedido_en_str,
              TO_CHAR(pr.esperado_para, 'YYYY-MM-DD') AS esperado_para_str
       FROM pedidos_repuesto pr
       WHERE pr.id = $1 FOR UPDATE`,
      [pedidoId]
    );
    if (pedRes.rows.length === 0 || Number(pedRes.rows[0].intervencion_id) !== id) {
      throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', 'Pedido no encontrado');
    }
    const pedido = pedRes.rows[0];

    if (pedido.estado === 'RECIBIDO' || pedido.estado === 'CANCELADO') {
      throw new ErrorNegocio(409, 'PEDIDO_CERRADO', 'No se puede recibir un pedido cerrado');
    }

    // CO1, 3.3: un servicio se recibe solo con fecha, comprobante y costo: nunca entra al stock ni se usa
    if (pedido.tipo === 'SERVICIO') {
      if (body.ingresar_stock !== undefined && validarBooleano(body.ingresar_stock, 'ingresar_stock')) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Un servicio de un tercero no entra al stock');
      }
      if (body.usar !== undefined && body.usar !== null) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Un servicio de un tercero no se carga como repuesto usado');
      }
      if (body.repuesto_id !== undefined && body.repuesto_id !== null) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Un servicio de un tercero no lleva repuesto del catálogo');
      }
    }

    let recibidoEn: string = new Date().toISOString();
    if (body.recibido_en !== undefined && body.recibido_en !== null) {
      const dRec = new Date(body.recibido_en);
      if (isNaN(dRec.getTime())) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Fecha de recepción inválida');
      }
      if (dRec.getTime() > Date.now() + 60000) {
        throw new ErrorNegocio(422, 'FECHA_INCOHERENTE', 'La fecha de recepción no puede estar en el futuro');
      }
      recibidoEn = dRec.toISOString();
    }

    let ingresarStock = false;
    if (body.ingresar_stock !== undefined) {
      ingresarStock = validarBooleano(body.ingresar_stock, 'ingresar_stock');
    }
    let movimientoId: number | null = null;

    // PC1, 4: el comprobante y el costo se guardan en el pedido, entre o no al stock
    let comprobante: string | null = null;
    if (body.comprobante !== undefined && body.comprobante !== null) {
      if (typeof body.comprobante !== 'string') {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'El comprobante debe ser texto');
      }
      const cTrim = body.comprobante.trim();
      if (cTrim.length > 60) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'El comprobante no puede superar los 60 caracteres');
      }
      comprobante = cTrim.length > 0 ? cTrim : null;
    }

    let costoUnitario: number | null = null;
    if (body.costo_unitario !== undefined && body.costo_unitario !== null) {
      // CO3 (D-048): con el circuito activado, lo que se pagó lo dice la factura, entre o no al stock
      if ((await estadoCompras(client)).habilitado) {
        throw costoDelSistemaContable(422, 'El costo llega del sistema contable: recibí el pedido sin costo', 'costo_unitario');
      }
      if (!puedeCargarCostos(c)) {
        throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No tiene permiso para registrar costos');
      }
      costoUnitario = validarCosto(body.costo_unitario, 'costo_unitario');
    }

    // CO5, 1.2 (D-051): con el circuito, quién hizo el servicio y sus horas
    let quien: QuienHizo | null = null;
    let horas: number | null = null;
    let motivoHoras: string | null = null;
    if (pedido.tipo === 'SERVICIO' && (await estadoCompras(client)).habilitado) {
      if (pedido.solicitud_id === null) {
        throw new ErrorNegocio(
          409,
          'SERVICIO_SIN_ENVIAR',
          'Este servicio todavía no se mandó a administración: mandalo en un requerimiento antes de marcarlo como realizado'
        );
      }
      const sugeridoId = pedido.proveedor_id ? Number(pedido.proveedor_id) : null;
      const elegido = quienDelCuerpo(body) ?? (sugeridoId === null ? null : { id: sugeridoId });
      if (elegido === null) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Indicá quién hizo el trabajo', { campo: 'realizado_por' });
      }
      quien = await resolverQuien(client, elegido, sugeridoId);
      horas = horasDelCuerpo(body.horas);
      if (horas !== null) {
        autorizarHoras(usuario, intervencion);
        if (intervencion.estado === 'FINALIZADA') motivoHoras = validarMotivo(body.motivo);
      }
    } else if ([body.realizado_por_id, body.realizado_por_nombre, body.horas].some((v) => v !== undefined && v !== null)) {
      throw new ErrorNegocio(
        422,
        'DATOS_INVALIDOS',
        'Quién lo hizo y las horas van solo en un servicio, con los requerimientos de materiales configurados'
      );
    }

    // PC1, 4: usar lo recibido en esta intervención (D3), y el repuesto de un pedido de texto libre (D2)
    let usar: { cantidad?: unknown } | null = null;
    if (body.usar !== undefined && body.usar !== null) {
      if (typeof body.usar !== 'object' || Array.isArray(body.usar)) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'El campo usar debe ser un objeto con la cantidad');
      }
      usar = body.usar;
    }

    let repuestoCuerpoId: number | null = null;
    if (body.repuesto_id !== undefined && body.repuesto_id !== null) {
      if (pedido.repuesto_id) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'El pedido ya tiene un repuesto del catálogo');
      }
      if (!usar) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'El repuesto del catálogo se elige solo para usar el pedido');
      }
      repuestoCuerpoId = validarIdCuerpo(body.repuesto_id, 'DATOS_INVALIDOS', 'repuesto_id');
    }

    // El repuesto del pedido: el que tiene, o el que se elige para usarlo
    const repuestoPedidoId: number | null = pedido.repuesto_id ? Number(pedido.repuesto_id) : repuestoCuerpoId;

    let cantidadUso = 0;
    if (usar) {
      // 1. El estado, antes que autorizarRegistroConsumo: con una finalizada aceptaría una corrección (D5)
      if (intervencion.estado !== 'EN_PROCESO' && intervencion.estado !== 'EN_ESPERA_REPUESTOS') {
        throw new ErrorNegocio(
          409,
          'ESTADO_NO_PERMITE_REPUESTOS',
          'Solo se puede usar en una intervención en proceso o esperando repuestos'
        );
      }
      // 2. Quién recibe, igual que al cargar un uso
      autorizarRegistroConsumo(usuario, intervencion, undefined);
      // 3. El repuesto
      if (repuestoPedidoId === null) {
        throw new ErrorNegocio(422, 'PEDIDO_SIN_REPUESTO', 'Para usarlo, elegí el repuesto del catálogo');
      }
      const repUso = await client.query('SELECT id, lleva_stock FROM repuestos WHERE id = $1 FOR UPDATE', [
        repuestoPedidoId,
      ]);
      if (repUso.rows.length === 0) {
        throw new ErrorNegocio(422, 'REPUESTO_INVALIDO', 'El repuesto no existe');
      }
      // CO1, 8.4: si está previsto en una tarea sin hacer, el uso se carga al marcarla; si no, se cuenta dos veces
      const tarea = await tareaConPrevisto(client, id, repuestoPedidoId);
      if (tarea !== null) {
        throw new ErrorNegocio(422, 'REPUESTO_PREVISTO', textoRepuestoPrevisto(tarea), { tarea });
      }
      // 4. La cantidad: con stock, de más de 0 a lo recibido; sin stock, todo lo recibido
      const cantidadPedido = Number(pedido.cantidad);
      if (repUso.rows[0].lleva_stock) {
        if (!ingresarStock) {
          throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Para usarlo, primero tiene que entrar al stock');
        }
        cantidadUso = validarCantidad(usar.cantidad, 'usar.cantidad');
        if (cantidadUso > cantidadPedido + 1e-9) {
          throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'No se puede usar más de lo recibido');
        }
      } else {
        cantidadUso = validarCantidad(usar.cantidad, 'usar.cantidad');
        if (Math.abs(cantidadUso - cantidadPedido) > 1e-9) {
          throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Un repuesto sin stock se usa entero: la cantidad es la del pedido');
        }
      }
    }

    if (ingresarStock) {
      if (!repuestoPedidoId) {
        throw new ErrorNegocio(422, 'PEDIDO_SIN_REPUESTO', 'El pedido no tiene un repuesto del catálogo asociado');
      }

      const repRes = await client.query(
        'SELECT id, activo, lleva_stock, costo_unitario FROM repuestos WHERE id = $1 FOR UPDATE',
        [repuestoPedidoId]
      );
      if (repRes.rows.length === 0) {
        throw new ErrorNegocio(404, 'REPUESTO_NO_ENCONTRADO', 'Repuesto no encontrado');
      }
      const repuesto = repRes.rows[0];

      if (!repuesto.activo) {
        throw new ErrorNegocio(409, 'REPUESTO_INACTIVO', 'El repuesto está inactivo');
      }
      if (!repuesto.lleva_stock) {
        throw new ErrorNegocio(409, 'REPUESTO_SIN_CONTROL_STOCK', 'El repuesto no lleva control de stock');
      }

      const mov = await moverStock(client, {
        repuestoId: repuestoPedidoId,
        tipo: 'INGRESO',
        delta: Number(pedido.cantidad),
        usuarioId: usuario.id,
        intervencionId: id,
        proveedorId: pedido.proveedor_id ? Number(pedido.proveedor_id) : null,
        comprobante,
        costoUnitario,
        observacion: `Pedido N.º ${pedidoId} de la intervención N.º ${id}`,
      });
      movimientoId = mov.id;

      if (costoUnitario !== null) {
        await cambiarCosto(client, {
          repuestoId: repuestoPedidoId,
          costo: costoUnitario,
          origen: 'INGRESO',
          usuarioId: usuario.id,
        });
      }
    }

    // El uso, con la misma función que un uso cargado a mano. Con stock, sale al costo
    // del repuesto (ya actualizado por el ingreso); sin stock, al del cuerpo o al del repuesto.
    let consumoId: number | null = null;
    if (usar && repuestoPedidoId !== null) {
      const sinStock = !ingresarStock;
      consumoId = await registrarConsumo(client, {
        intervencionId: id,
        estadoIntervencion: intervencion.estado,
        usuarioId: usuario.id,
        repuestoId: repuestoPedidoId,
        cantidad: cantidadUso,
        observacion: `Pedido N.º ${pedidoId}`,
        motivo: null,
        costoUnitario: sinStock && costoUnitario !== null ? costoUnitario : undefined,
        puedeCargarCostos: puedeCargarCostos(c),
      });
    }

    await client.query(
      `UPDATE pedidos_repuesto
       SET estado = 'RECIBIDO', recibido_en = $1, movimiento_id = $2,
           costo_unitario = $3, comprobante = $4, consumo_id = $5,
           repuesto_id = COALESCE(repuesto_id, $6),
           realizado_por_id = $9, realizado_por_texto = $10,
           actualizado_por_usuario_id = $7, actualizado_en = NOW()
       WHERE id = $8`,
      [
        recibidoEn,
        movimientoId,
        costoUnitario,
        comprobante,
        consumoId,
        repuestoCuerpoId,
        usuario.id,
        pedidoId,
        quien?.id ?? null,
        quien !== null && quien.id === null ? quien.nombre : null,
      ]
    );

    if (quien !== null && horas !== null) {
      const renglonId = await insertarHorasServicio(client, {
        intervencionId: id,
        pedidoId,
        quien,
        horas,
        descripcion: pedido.descripcion,
        motivo: motivoHoras,
        usuarioId: usuario.id,
      });
      if (motivoHoras !== null) {
        await registrarAuditoria(client, {
          intervencionId: id,
          tipoEvento: 'CORRECCION_COSTO',
          campo: 'costos',
          valorNuevo: `Se agregó: ${await textoRenglonAuditoria(client, renglonId)}`,
          motivo: motivoHoras,
          usuarioId: usuario.id,
        });
      }
    }

    // Para ofrecer "Reanudar" (6.3): cuántos pedidos de la intervención quedan abiertos
    const resAbiertos = await client.query(
      `SELECT count(*)::int AS abiertos FROM pedidos_repuesto
       WHERE intervencion_id = $1 AND estado IN ('PENDIENTE', 'PEDIDO')`,
      [id]
    );
    const pedidosAbiertos = Number(resAbiertos.rows[0].abiertos);

    await client.query('COMMIT');

    const resDet = await pool.query(`${SQL_PEDIDO} WHERE pr.id = $1`, [pedidoId]);
    return c.json(
      {
        ...armarPedidoRespuesta(resDet.rows[0], veCostos(c)),
        intervencion_estado: intervencion.estado,
        pedidos_abiertos: pedidosAbiertos,
      },
      200
    );
  } catch (err) {
    await client.query('ROLLBACK');
    return responderError(c, err);
  } finally {
    client.release();
  }
});

/**
 * CO5, 1.2 (D-051) y CO6, 4: POST /:id/pedidos/:pedidoId/horas, corregir un servicio ya realizado.
 * `{ horas?, realizado_por_id? | realizado_por_nombre?, fecha?, motivo? }`: solo lo que cambia. Las horas llevan
 * el nombre de quien vino: si cambia cualquiera de los dos, se anula el renglón que había y se crea otro, en
 * la misma transacción. `horas: null` solo anula. Con la intervención finalizada, el motivo es obligatorio.
 * Permisos: quién vino y la fecha, los de pedir; y si el servicio tiene horas o se cambian, los de los costos.
 */
const MOTIVO_CORRECCION_HORAS = 'Corrección de las horas del servicio';

intervencionRepuestosApp.post('/:id/pedidos/:pedidoId/horas', async (c) => {
  const client = await pool.connect();
  try {
    const id = parseIdRuta(c.req.param('id'));
    const pedidoId = parseIdRuta(c.req.param('pedidoId'));
    if (!id || !pedidoId) {
      throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', 'Pedido no encontrado');
    }
    const usuario = getUsuarioContext(c);

    let body: any;
    try {
      body = await c.req.json();
    } catch {
      body = null;
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Indicá las horas del servicio', { campo: 'horas' });
    }

    await client.query('BEGIN');

    const { intervencion } = await bloquearIntervencion(client, id, usuario);
    const cambiaRealizacion = [body.realizado_por_id, body.realizado_por_nombre, body.fecha].some((v) => v !== undefined && v !== null);
    if (cambiaRealizacion) validarAutorizacionPedidos(usuario, intervencion);
    if (intervencion.estado === 'PENDIENTE' || intervencion.estado === 'CANCELADA') {
      throw new ErrorNegocio(409, 'ESTADO_NO_PERMITE_COSTOS', 'El estado de la intervención no permite corregir el servicio');
    }
    const finalizada = intervencion.estado === 'FINALIZADA';
    if (finalizada && !('INTERVENCIONES_CORREGIR' in usuario.permisos)) {
      throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No tiene permiso para corregir una intervención finalizada');
    }
    if (!(await estadoCompras(client)).habilitado) throw noConfigurado();

    const pedRes = await client.query('SELECT * FROM pedidos_repuesto WHERE id = $1 FOR UPDATE', [pedidoId]);
    if (pedRes.rows.length === 0 || Number(pedRes.rows[0].intervencion_id) !== id) {
      throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', 'Pedido no encontrado');
    }
    const pedido = pedRes.rows[0];
    const actual = (
      await client.query('SELECT id, horas FROM intervencion_costos WHERE pedido_id = $1 AND anulado_en IS NULL FOR UPDATE', [pedidoId])
    ).rows[0];
    if (actual || body.horas !== undefined) autorizarHoras(usuario, intervencion);
    if (pedido.tipo !== 'SERVICIO' || pedido.estado !== 'RECIBIDO') {
      throw new ErrorNegocio(409, 'SERVICIO_SIN_REALIZAR', 'Las horas se cargan en un servicio realizado');
    }

    // 1. Lo que se pide cambiar
    const horas = horasDelCuerpo(body.horas);
    const quienPedido = quienDelCuerpo(body);
    const fecha = fechaDelCuerpo(body.fecha);
    if (body.horas === undefined && quienPedido === null && fecha === null) {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Indicá qué se corrige: quién vino, la fecha o las horas', { campo: 'horas' });
    }
    if (body.horas === null && !actual && quienPedido === null && fecha === null) {
      throw new ErrorNegocio(409, 'SERVICIO_SIN_HORAS', 'Este servicio no tiene horas cargadas');
    }
    const motivo = finalizada ? validarMotivo(body.motivo) : null;

    // 2. Quién lo hizo. Los servicios realizados antes de la 038 no lo dicen: con horas, hace falta
    const actualId = pedido.realizado_por_id === null ? null : Number(pedido.realizado_por_id);
    const anterior: QuienHizo | null =
      pedido.realizado_por_texto !== null
        ? { id: null, nombre: pedido.realizado_por_texto }
        : actualId !== null
          ? await resolverQuien(client, { id: actualId }, actualId)
          : null;
    const quedanHoras = body.horas === undefined ? (actual ? Number(actual.horas) : null) : horas;
    const sugeridoId = Number(pedido.proveedor_id) || null;
    const elegido = quienPedido ?? (anterior === null && quedanHoras !== null && sugeridoId !== null ? { id: sugeridoId } : null);
    const nuevo = elegido === null ? null : await resolverQuien(client, elegido, actualId ?? sugeridoId);
    const quien = nuevo ?? anterior;
    if (quedanHoras !== null && quien === null) {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Indicá quién hizo el trabajo', { campo: 'realizado_por' });
    }

    // 3. Quién y cuándo
    const cambio = await corregirRealizacion(client, { pedidoId, quien: nuevo, fecha, usuarioId: usuario.id });
    if (finalizada && cambio !== null) {
      await registrarAuditoria(client, {
        intervencionId: id,
        tipoEvento: 'OTRO',
        campo: 'servicios',
        valorAnterior: cambio.antes,
        valorNuevo: `Se corrigió "${pedido.descripcion}". Antes: ${cambio.antes}. Ahora: ${cambio.ahora}.`,
        motivo,
        usuarioId: usuario.id,
      });
    }

    // 4. Las horas: se anulan y se crean otra vez si cambiaron ellas o quién las hizo
    const auditar = async (accion: string, renglonId: number) => {
      if (!finalizada) return;
      await registrarAuditoria(client, {
        intervencionId: id,
        tipoEvento: 'CORRECCION_COSTO',
        campo: 'costos',
        valorNuevo: `${accion}: ${await textoRenglonAuditoria(client, renglonId)}`,
        motivo,
        usuarioId: usuario.id,
      });
    };
    const otroQuien = nuevo !== null && (nuevo.id !== (anterior?.id ?? null) || nuevo.nombre !== anterior?.nombre);
    if (body.horas !== undefined || (actual && otroQuien)) {
      if (actual) {
        await client.query(
          'UPDATE intervencion_costos SET anulado_en = NOW(), anulado_por_usuario_id = $1, motivo_anulacion = $2 WHERE id = $3',
          [usuario.id, motivo ?? MOTIVO_CORRECCION_HORAS, actual.id]
        );
        await auditar('Se anuló', Number(actual.id));
      }
      if (quedanHoras !== null) {
        const renglonId = await insertarHorasServicio(client, {
          intervencionId: id,
          pedidoId,
          quien: quien!,
          horas: quedanHoras,
          descripcion: pedido.descripcion,
          motivo,
          usuarioId: usuario.id,
        });
        await auditar('Se agregó', renglonId);
      }
    }

    await client.query('COMMIT');

    const resDet = await pool.query(`${SQL_PEDIDO} WHERE pr.id = $1`, [pedidoId]);
    return c.json(armarPedidoRespuesta(resDet.rows[0], veCostos(c)), 200);
  } catch (err) {
    await client.query('ROLLBACK');
    return responderError(c, err);
  } finally {
    client.release();
  }
});

// POST /:id/pedidos/:pedidoId/cancelar
intervencionRepuestosApp.post('/:id/pedidos/:pedidoId/cancelar', async (c) => {
  const client = await pool.connect();
  try {
    const id = parseIdRuta(c.req.param('id'));
    const pedidoId = parseIdRuta(c.req.param('pedidoId'));
    if (!id || !pedidoId) {
      throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', 'Pedido no encontrado');
    }
    const usuario = getUsuarioContext(c);

    let body: any;
    try {
      body = await c.req.json();
    } catch {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Cuerpo JSON inválido');
    }

    const motivoTrim = validarMotivo(body.motivo);

    await client.query('BEGIN');

    const { intervencion } = await bloquearIntervencion(client, id, usuario);
    validarAutorizacionPedidos(usuario, intervencion);

    const pedRes = await client.query(
      `SELECT pr.*,
              TO_CHAR(pr.pedido_en, 'YYYY-MM-DD') AS pedido_en_str,
              TO_CHAR(pr.esperado_para, 'YYYY-MM-DD') AS esperado_para_str
       FROM pedidos_repuesto pr
       WHERE pr.id = $1 FOR UPDATE`,
      [pedidoId]
    );
    if (pedRes.rows.length === 0 || Number(pedRes.rows[0].intervencion_id) !== id) {
      throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', 'Pedido no encontrado');
    }
    const pedido = pedRes.rows[0];

    if (pedido.estado === 'RECIBIDO' || pedido.estado === 'CANCELADO') {
      throw new ErrorNegocio(409, 'PEDIDO_CERRADO', 'No se puede cancelar un pedido cerrado');
    }

    await client.query(
      `UPDATE pedidos_repuesto
       SET estado = 'CANCELADO', motivo_cancelacion = $1,
           actualizado_por_usuario_id = $2, actualizado_en = NOW()
       WHERE id = $3`,
      [motivoTrim, usuario.id, pedidoId]
    );
    if (pedido.tipo === 'SERVICIO') {
      await ejecucionSinServicio(client, { intervencionId: id, motivo: motivoTrim, usuarioId: usuario.id });
    }

    await client.query('COMMIT');

    const resDet = await pool.query(`${SQL_PEDIDO} WHERE pr.id = $1`, [pedidoId]);
    return c.json(armarPedidoRespuesta(resDet.rows[0], veCostos(c)), 200);
  } catch (err) {
    await client.query('ROLLBACK');
    return responderError(c, err);
  } finally {
    client.release();
  }
});

export default intervencionRepuestosApp;
