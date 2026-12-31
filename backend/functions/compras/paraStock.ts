/**
 * Etapa CO7 (D-054): los requerimientos para reponer stock, que no tienen intervención.
 * - crear: varios repuestos en un solo requerimiento, con su mail y su CSV.
 * - recibir: es lo único que sube el stock. Puede llegar en partes; cada parte es un ingreso.
 * - cancelar: si ya llegó algo, lo que se cierra es el resto.
 * Las rutas están en requerimientosStock.ts. Todo corre en la transacción de quien llama.
 */
import type pg from 'pg';
import { ErrorNegocio } from '../intervenciones/errores.ts';
import type { UsuarioVisibilidad } from '../intervenciones/visibilidad.ts';
import { textoOpcional } from '../preventivos/validaciones.ts';
import { moverStock } from '../repuestos/stock.ts';
import { formatearCantidad, validarBooleano, validarCantidad, validarIdCuerpo } from '../repuestos/validaciones.ts';
import { validarMotivo } from '../validations.ts';
import { MAXIMO_RENGLONES, firmaDelSistema } from './crearSolicitud.ts';
import { armarCsvSolicitud, type RenglonCsv } from './csvSolicitud.ts';
import { armarMailSolicitud } from './mailSolicitud.ts';

const invalido = (mensaje: string, campo?: string) =>
  new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje, campo ? { campo } : undefined);

const redondear = (n: number) => Math.round(n * 1000) / 1000;

function objeto(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw invalido('El cuerpo debe ser un objeto JSON');
  return body as Record<string, unknown>;
}

// -------------------------------------------------------------
// Crear (1.4 y 2)
// -------------------------------------------------------------

export interface CuerpoParaStock {
  renglones: { repuestoId: number; cantidad: number; proveedorId: number | null }[];
  observacion: string | null;
}

export function validarCuerpoParaStock(body: unknown): CuerpoParaStock {
  const b = objeto(body);
  if (b.intervencion_id !== undefined && b.intervencion_id !== null) {
    throw invalido('Un requerimiento para stock no lleva intervención', 'intervencion_id');
  }
  if (!Array.isArray(b.renglones)) throw invalido('renglones debe ser una lista', 'renglones');
  if (b.renglones.length < 1 || b.renglones.length > MAXIMO_RENGLONES) {
    throw invalido(`El requerimiento lleva de 1 a ${MAXIMO_RENGLONES} repuestos`, 'renglones');
  }
  const renglones = b.renglones.map((v) => {
    const r = objeto(v);
    // 2.1: sin intervención no va un servicio ni un texto libre
    if (r.tipo !== undefined && r.tipo !== 'MATERIAL') throw invalido('Para stock solo se piden repuestos, no servicios', 'tipo');
    if (r.repuesto_id === undefined || r.repuesto_id === null) {
      throw invalido('Para stock, cada renglón lleva un repuesto del catálogo', 'repuesto_id');
    }
    return {
      repuestoId: validarIdCuerpo(r.repuesto_id, 'DATOS_INVALIDOS', 'repuesto_id'),
      cantidad: validarCantidad(r.cantidad, 'cantidad'),
      proveedorId:
        r.proveedor_id === undefined || r.proveedor_id === null
          ? null
          : validarIdCuerpo(r.proveedor_id, 'DATOS_INVALIDOS', 'proveedor_id'),
    };
  });
  if (new Set(renglones.map((r) => r.repuestoId)).size !== renglones.length) throw invalido('Hay un repuesto repetido', 'renglones');
  return { renglones, observacion: textoOpcional(b.observacion, 'observacion', 500) };
}

/** Crea el requerimiento con sus pedidos, ya en PEDIDO, y guarda el mail y el CSV. Devuelve su número. */
export async function crearParaStock(
  client: pg.PoolClient,
  d: { usuario: UsuarioVisibilidad; destino: string; cuerpo: CuerpoParaStock }
): Promise<number> {
  const { renglones, observacion } = d.cuerpo;

  // Los repuestos, por id: no se dan de baja ni dejan de llevar stock mientras se piden
  const reps = await client.query(
    `SELECT id, nombre, unidad, codigo_externo, activo, lleva_stock
     FROM repuestos WHERE id = ANY($1::bigint[]) ORDER BY id FOR SHARE`,
    [renglones.map((r) => r.repuestoId)]
  );
  const repuestos = new Map(reps.rows.map((r) => [Number(r.id), r]));
  const provs = await client.query(
    'SELECT id, nombre, codigo_externo, activo FROM proveedores WHERE id = ANY($1::bigint[]) ORDER BY id FOR SHARE',
    [renglones.map((r) => r.proveedorId).filter((p) => p !== null)]
  );
  const proveedores = new Map(provs.rows.map((p) => [Number(p.id), p]));
  for (const r of renglones) {
    const rep = repuestos.get(r.repuestoId);
    if (!rep || !rep.activo) throw new ErrorNegocio(422, 'REPUESTO_INVALIDO', 'El repuesto no existe o está inactivo', { repuesto_id: r.repuestoId });
    if (!rep.lleva_stock) {
      throw new ErrorNegocio(422, 'REPUESTO_SIN_CONTROL_STOCK', `${rep.nombre} no lleva stock: se pide desde una intervención`, {
        repuesto_id: r.repuestoId,
      });
    }
    if (r.proveedorId !== null && !proveedores.get(r.proveedorId)?.activo) {
      throw new ErrorNegocio(422, 'PROVEEDOR_INVALIDO', 'El proveedor no existe o está inactivo', { proveedor_id: r.proveedorId });
    }
  }

  const u = (
    await client.query(
      `SELECT nombre, apellido, email, TO_CHAR(hoy_instalacion(), 'YYYY-MM-DD') AS hoy FROM usuarios WHERE id = $1`,
      [d.usuario.id]
    )
  ).rows[0];
  const solicitante = [u.nombre, u.apellido].filter(Boolean).join(' ');
  const responderA = (u.email as string | null)?.trim() || null;

  const sid = Number(
    (
      await client.query(
        `INSERT INTO solicitudes_compra (intervencion_id, destino, responder_a, asunto, texto, html, csv, observacion, creado_por_usuario_id)
         VALUES (NULL, $1, $2, '', '', '', '', $3, $4) RETURNING id`,
        [d.destino, responderA, observacion, d.usuario.id]
      )
    ).rows[0].id
  );
  // El orden de los ids es el de los renglones del mail
  await client.query(
    `INSERT INTO pedidos_repuesto (
       intervencion_id, solicitud_id, repuesto_id, cantidad, proveedor_id, estado, tipo, pedido_en,
       creado_por_usuario_id, actualizado_por_usuario_id, creado_en, actualizado_en
     )
     SELECT NULL, $1, x.repuesto_id, x.cantidad, x.proveedor_id, 'PEDIDO', 'MATERIAL', $2::date, $3, $3, NOW(), NOW()
     FROM unnest($4::bigint[], $5::numeric[], $6::bigint[]) WITH ORDINALITY AS x(repuesto_id, cantidad, proveedor_id, orden)
     ORDER BY x.orden`,
    [
      sid,
      u.hoy,
      d.usuario.id,
      renglones.map((r) => r.repuestoId),
      renglones.map((r) => r.cantidad),
      renglones.map((r) => r.proveedorId),
    ]
  );

  const filas: RenglonCsv[] = renglones.map((r) => {
    const rep = repuestos.get(r.repuestoId)!;
    const prov = r.proveedorId === null ? null : proveedores.get(r.proveedorId)!;
    return {
      tipo: 'MATERIAL',
      articuloCodigo: rep.codigo_externo || null,
      descripcion: rep.nombre,
      cantidad: r.cantidad,
      unidad: rep.unidad || 'unidad',
      proveedorCodigo: prov?.codigo_externo || null,
      proveedorNombre: prov?.nombre ?? null,
      necesarioPara: null,
      observacion: null,
    };
  });
  const mail = armarMailSolicitud({
    solicitud: sid,
    intervencion: null,
    solicitante,
    solicitanteConEmail: responderA !== null,
    observacionGeneral: observacion,
    renglones: filas,
    firma: await firmaDelSistema(client),
  });
  const csv = armarCsvSolicitud({
    solicitud: sid,
    fecha: u.hoy,
    intervencion: null,
    maquina: '',
    solicitante,
    observacionGeneral: observacion,
    renglones: filas,
  });
  await client.query('UPDATE solicitudes_compra SET asunto = $1, texto = $2, html = $3, csv = $4 WHERE id = $5', [
    mail.asunto,
    mail.texto,
    mail.html,
    csv,
    sid,
  ]);
  return sid;
}

// -------------------------------------------------------------
// Recibir y cancelar (3)
// -------------------------------------------------------------

/** El pedido, bloqueado, con lo que ya llegó. De otro requerimiento o de una intervención: 404. */
async function bloquearPedido(client: pg.PoolClient, solicitudId: number, pedidoId: number) {
  const r = await client.query(
    `SELECT id, repuesto_id, proveedor_id, cantidad, estado FROM pedidos_repuesto
     WHERE id = $1 AND solicitud_id = $2 AND intervencion_id IS NULL FOR UPDATE`,
    [pedidoId, solicitudId]
  );
  if (r.rows.length === 0) throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', 'Pedido no encontrado');
  const p = r.rows[0];
  if (p.estado === 'RECIBIDO' || p.estado === 'CANCELADO') {
    throw new ErrorNegocio(409, 'PEDIDO_CERRADO', 'Este pedido ya está cerrado');
  }
  // Con el pedido bloqueado, para ver lo que cargó quien lo tenía antes
  const recibido = Number(
    (await client.query('SELECT COALESCE(SUM(cantidad), 0) AS n FROM pedido_recepciones WHERE pedido_id = $1', [pedidoId])).rows[0].n
  );
  return {
    repuestoId: Number(p.repuesto_id),
    proveedorId: p.proveedor_id === null ? null : Number(p.proveedor_id),
    recibido,
    falta: redondear(Number(p.cantidad) - recibido),
  };
}

const SQL_CERRAR_RESTO = `
  UPDATE pedidos_repuesto
  SET estado = 'RECIBIDO', recibido_en = COALESCE($2::timestamptz, (SELECT max(recibido_en) FROM pedido_recepciones WHERE pedido_id = $1)),
      resto_no_viene_en = NOW(), resto_no_viene_por_usuario_id = $3, actualizado_por_usuario_id = $3, actualizado_en = NOW()
  WHERE id = $1`;

/** 3.1 y 3.2: entra al stock lo que llegó. Si es menos, `resto`: PENDIENTE (por omisión) o NO_VIENE. */
export async function recibirParaStock(
  client: pg.PoolClient,
  d: { solicitudId: number; pedidoId: number; usuario: UsuarioVisibilidad; body: unknown }
): Promise<void> {
  const b = objeto(d.body);
  const cantidad = validarCantidad(b.cantidad, 'cantidad');
  const resto = b.resto ?? 'PENDIENTE';
  if (resto !== 'PENDIENTE' && resto !== 'NO_VIENE') throw invalido('resto tiene que ser PENDIENTE o NO_VIENE', 'resto');
  const confirmaDeMas = b.confirmar_de_mas === undefined ? false : validarBooleano(b.confirmar_de_mas, 'confirmar_de_mas');
  // 3.3: lo que costó lo dice la factura
  if (b.costo_unitario !== undefined && b.costo_unitario !== null) {
    throw invalido('El costo llega con la factura: recibilo sin costo', 'costo_unitario');
  }
  const comprobante = textoOpcional(b.comprobante, 'comprobante', 60);
  let recibidoEn = new Date().toISOString();
  if (b.recibido_en !== undefined && b.recibido_en !== null) {
    const f = typeof b.recibido_en === 'string' ? new Date(b.recibido_en) : new Date(NaN);
    if (isNaN(f.getTime())) throw invalido('Fecha de recepción inválida', 'recibido_en');
    if (f.getTime() > Date.now() + 60000) {
      throw new ErrorNegocio(422, 'FECHA_INCOHERENTE', 'La fecha de recepción no puede estar en el futuro');
    }
    recibidoEn = f.toISOString();
  }

  const pedido = await bloquearPedido(client, d.solicitudId, d.pedidoId);
  if (cantidad > pedido.falta && !confirmaDeMas) {
    throw new ErrorNegocio(
      409,
      'LLEGO_DE_MAS',
      `Faltaban ${formatearCantidad(pedido.falta)} y cargaste ${formatearCantidad(cantidad)}. Si llegó de más, confirmalo.`,
      { falta: pedido.falta }
    );
  }

  const mov = await moverStock(client, {
    repuestoId: pedido.repuestoId,
    tipo: 'INGRESO',
    delta: cantidad,
    usuarioId: d.usuario.id,
    proveedorId: pedido.proveedorId,
    comprobante,
    observacion: `Requerimiento N.º ${d.solicitudId}, para stock`,
  });
  await client.query(
    `INSERT INTO pedido_recepciones (pedido_id, cantidad, movimiento_id, recibido_en, registrado_por_usuario_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [d.pedidoId, cantidad, mov.id, recibidoEn, d.usuario.id]
  );
  // El renglón guarda su último ingreso; todos están en pedido_recepciones
  await client.query(
    `UPDATE pedidos_repuesto
     SET movimiento_id = $2, comprobante = COALESCE($3, comprobante), actualizado_por_usuario_id = $4, actualizado_en = NOW()
     WHERE id = $1`,
    [d.pedidoId, mov.id, comprobante, d.usuario.id]
  );
  if (cantidad >= pedido.falta) {
    await client.query(`UPDATE pedidos_repuesto SET estado = 'RECIBIDO', recibido_en = $2 WHERE id = $1`, [d.pedidoId, recibidoEn]);
  } else if (resto === 'NO_VIENE') {
    await client.query(SQL_CERRAR_RESTO, [d.pedidoId, recibidoEn, d.usuario.id]);
  }
}

/** Sin nada recibido, lo cancela, con su motivo. Si ya llegó una parte, "el resto no viene": queda recibido con eso. */
export async function cancelarParaStock(
  client: pg.PoolClient,
  d: { solicitudId: number; pedidoId: number; usuario: UsuarioVisibilidad; body: unknown }
): Promise<void> {
  const pedido = await bloquearPedido(client, d.solicitudId, d.pedidoId);
  if (pedido.recibido > 0) {
    await client.query(SQL_CERRAR_RESTO, [d.pedidoId, null, d.usuario.id]);
    return;
  }
  const motivo = validarMotivo(objeto(d.body).motivo);
  await client.query(
    `UPDATE pedidos_repuesto
     SET estado = 'CANCELADO', motivo_cancelacion = $2, actualizado_por_usuario_id = $3, actualizado_en = NOW()
     WHERE id = $1`,
    [d.pedidoId, motivo, d.usuario.id]
  );
}
