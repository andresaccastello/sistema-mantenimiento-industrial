import type pg from 'pg';
import { ErrorNegocio } from '../intervenciones/errores.ts';
import { bloquearIntervencion } from '../intervenciones/bloqueos.ts';
import { registrarAuditoria } from '../intervenciones/auditoria.ts';
import type { UsuarioVisibilidad } from '../intervenciones/visibilidad.ts';
import { textoOpcional } from '../preventivos/validaciones.ts';
import { validarCantidad, validarIdCuerpo } from '../repuestos/validaciones.ts';
import { validarAutorizacionPedidos } from '../intervencionRepuestos.ts';
import { TIEMPOS_SMTP_PEDIDO } from '../avisos/envioAlMomento.ts';
import { sanitizarError } from '../avisos/transporteEmail.ts';
import { armarCsvSolicitud, fechaCsv, type RenglonCsv } from './csvSolicitud.ts';
import { armarMailSolicitud, textoMaquina, textoRealizado } from './mailSolicitud.ts';
import { estadoCompras, noConfigurado } from './comun.ts';
import { sumarEjecucion } from './ejecucion.ts';
import { enviarSolicitud } from './envio.ts';
import { autorizarHoras, insertarHorasServicio, resolverQuien, validarServicios, type ServicioCuerpo } from './servicios.ts';

/**
 * CO1, 3.6 y 3.7, y CO5 (D-051): crear un requerimiento dentro de una transacción ya abierta y con la
 * intervención bloqueada. Lo usan el POST de solicitudes, y finalizar y resolver ahora.
 * El mail se manda aparte, después del COMMIT, con `mandarSolicitud`.
 */

export const MAXIMO_RENGLONES = 50;

interface PrevistoCuerpo {
  repuestoId: number;
  cantidad: number;
  proveedorId: number | null;
}

export interface CuerpoSolicitud {
  pedidoIds: number[];
  previstos: PrevistoCuerpo[];
  servicios: ServicioCuerpo[];
  observacion: string | null;
}

const invalido = (mensaje: string) => new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje);

export function validarCuerpo(body: unknown): CuerpoSolicitud {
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

  const servicios = validarServicios(b.servicios_realizados);

  const total = pedidoIds.length + previstos.length + servicios.length;
  if (total < 1 || total > MAXIMO_RENGLONES) {
    throw invalido(`La solicitud lleva de 1 a ${MAXIMO_RENGLONES} renglones`);
  }
  if (new Set(pedidoIds).size !== pedidoIds.length) throw invalido('Hay un pedido repetido');
  if (new Set(previstos.map((p) => p.repuestoId)).size !== previstos.length) throw invalido('Hay un repuesto previsto repetido');

  const observacion = textoOpcional(b.observacion, 'observacion', 500);
  return { pedidoIds, previstos, servicios, observacion };
}

/** El texto de un renglón: el nombre del repuesto, el texto libre, o `nombre - texto` si tiene los dos. */
function descripcionRenglon(nombreRepuesto: string | null, descripcion: string | null): string {
  if (nombreRepuesto && descripcion) return `${nombreRepuesto} - ${descripcion}`;
  return nombreRepuesto ?? descripcion ?? '';
}

export async function firmaDelSistema(db: Pick<pg.PoolClient, 'query'>): Promise<string> {
  const res = await db.query('SELECT nombre_sistema, nombre_empresa FROM configuracion_sistema WHERE id = 1');
  const row = res.rows[0];
  return (row?.nombre_empresa as string) || (row?.nombre_sistema as string) || 'Sistema de Mantenimiento Industrial';
}

const SQL_ZONA = `COALESCE((SELECT zona_horaria FROM configuracion_sistema WHERE id = 1), 'America/Argentina/Buenos_Aires')`;

/** Los pedidos de los trabajos ya hechos: nacen realizados, con quién y cuándo, y con sus horas si se cargaron (D-051). */
async function crearServiciosRealizados(
  client: pg.PoolClient,
  d: { intervencionId: number; usuarioId: number; servicios: ServicioCuerpo[]; hoy: string; motivo: string | null }
): Promise<number[]> {
  const ids: number[] = [];
  for (const s of d.servicios) {
    const fecha = s.fecha ?? d.hoy;
    if (fecha > d.hoy) throw new ErrorNegocio(422, 'FECHA_INCOHERENTE', 'La fecha del trabajo no puede estar en el futuro');
    const quien = await resolverQuien(client, s.quien);
    const ins = await client.query(
      `INSERT INTO pedidos_repuesto (
         intervencion_id, descripcion, cantidad, proveedor_id, estado, tipo, pedido_en, recibido_en,
         realizado_por_id, realizado_por_texto, observacion,
         creado_por_usuario_id, actualizado_por_usuario_id, creado_en, actualizado_en
       ) VALUES (
         $1, $2, 1, $3, 'RECIBIDO', 'SERVICIO', $4::date,
         CASE WHEN $5::date = $4::date THEN NOW() ELSE ($5::date + TIME '12:00') AT TIME ZONE ${SQL_ZONA} END,
         $3, $6, $7, $8, $8, NOW(), NOW()
       ) RETURNING id`,
      [
        d.intervencionId, s.descripcion, quien.id, d.hoy, fecha,
        quien.id === null ? quien.nombre : null, s.observacion, d.usuarioId,
      ]
    );
    const pedidoId = Number(ins.rows[0].id);
    ids.push(pedidoId);
    if (s.horas !== null) {
      await insertarHorasServicio(client, {
        intervencionId: d.intervencionId, pedidoId, quien, horas: s.horas,
        descripcion: s.descripcion, motivo: d.motivo, usuarioId: d.usuarioId,
      });
    }
    // Con la intervención finalizada queda en el historial, como toda corrección
    if (d.motivo !== null) {
      await registrarAuditoria(client, {
        intervencionId: d.intervencionId,
        tipoEvento: 'OTRO',
        campo: 'servicios',
        valorNuevo: `Se agregó un trabajo ya realizado: ${textoRealizado({ por: quien.nombre, fecha, horas: s.horas }, s.descripcion)}`,
        motivo: d.motivo,
        usuarioId: d.usuarioId,
      });
    }
  }
  return ids;
}

/** Crea el requerimiento, con su mail y su CSV guardados. Devuelve su número. */
export async function crearSolicitud(
  client: pg.PoolClient,
  d: {
    intervencion: { id: number };
    maquina: { codigo: string | null; nombre: string; sector_id: number };
    usuario: UsuarioVisibilidad;
    destino: string;
    cuerpo: CuerpoSolicitud;
    /** Con la intervención ya finalizada: el motivo, que queda en el historial. */
    motivo?: string | null;
  }
): Promise<number> {
  const { usuario, maquina } = d;
  const { pedidoIds, previstos, servicios, observacion } = d.cuerpo;
  const id = Number(d.intervencion.id);
  const hoy = String((await client.query(`SELECT TO_CHAR(hoy_instalacion(), 'YYYY-MM-DD') AS hoy`)).rows[0].hoy);

  // 1. Los pedidos, bloqueados: de la intervención, PENDIENTE y sin solicitud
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

  // 2. Los pedidos de los previstos
  const porConseguir = [...pedidoIds];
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
    porConseguir.push(Number(ins.rows[0].id));
  }

  // 3. Los trabajos ya hechos (D-051), después de lo que hay que conseguir
  const realizados = await crearServiciosRealizados(client, {
    intervencionId: id, usuarioId: usuario.id, servicios, hoy, motivo: d.motivo ?? null,
  });
  const ids = [...porConseguir, ...realizados];
  // CO6, 4.2 (D-053): un trabajo de afuera olvidado, con la intervención ya finalizada
  if (d.motivo && realizados.length > 0) {
    await sumarEjecucion(client, { intervencionId: id, trabajo: 'DE_AFUERA', motivo: d.motivo, usuarioId: usuario.id });
  }

  // 4. La solicitud, con el texto y el CSV ya armados
  const resUsr = await client.query('SELECT nombre, apellido, email FROM usuarios WHERE id = $1', [usuario.id]);
  const u = resUsr.rows[0];
  const solicitante = [u.nombre, u.apellido].filter(Boolean).join(' ');
  const responderA = (u.email as string | null)?.trim() || null;

  const resSol = await client.query(
    `INSERT INTO solicitudes_compra (intervencion_id, destino, responder_a, asunto, texto, html, csv, observacion, creado_por_usuario_id)
     VALUES ($1, $2, $3, '', '', '', '', $4, $5) RETURNING id`,
    [id, d.destino, responderA, observacion, usuario.id]
  );
  const sid = Number(resSol.rows[0].id);

  const resRen = await client.query(
    `SELECT pr.id, pr.tipo, pr.descripcion, pr.cantidad, pr.observacion, pr.estado,
            TO_CHAR(pr.esperado_para, 'YYYY-MM-DD') AS esperado,
            TO_CHAR(pr.recibido_en AT TIME ZONE ${SQL_ZONA}, 'YYYY-MM-DD') AS realizado,
            r.nombre AS repuesto_nombre, r.unidad AS repuesto_unidad, r.codigo_externo AS repuesto_codigo_externo,
            COALESCE(pr.realizado_por_texto, p.nombre) AS proveedor_nombre, p.codigo_externo AS proveedor_codigo_externo,
            h.horas
     FROM pedidos_repuesto pr
     LEFT JOIN repuestos r ON r.id = pr.repuesto_id
     LEFT JOIN proveedores p ON p.id = COALESCE(pr.realizado_por_id, pr.proveedor_id)
     LEFT JOIN intervencion_costos h ON h.pedido_id = pr.id AND h.anulado_en IS NULL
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
      ...(r.estado === 'RECIBIDO'
        ? { realizado: { por: r.proveedor_nombre, fecha: r.realizado, horas: r.horas === null ? null : Number(r.horas) } }
        : {}),
    };
  });

  const resSector = await client.query('SELECT nombre FROM sectores WHERE id = $1', [maquina.sector_id]);
  const trabajo = (
    await client.query(
      `SELECT i.descripcion, ti.codigo AS tipo FROM intervenciones i
       JOIN tipos_intervencion ti ON ti.id = i.tipo_intervencion_id WHERE i.id = $1`,
      [id]
    )
  ).rows[0];
  const mail = armarMailSolicitud({
    solicitud: sid,
    intervencion: id,
    maquinaCodigo: maquina.codigo,
    maquinaNombre: maquina.nombre,
    trabajo: { preventivo: trabajo.tipo === 'PREVENTIVO', descripcion: trabajo.descripcion },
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

  // 5. Los pedidos pasan a PEDIDO, con la fecha de hoy y la solicitud (1.6); los trabajos ya hechos siguen realizados
  await client.query(
    `UPDATE pedidos_repuesto
     SET estado = 'PEDIDO', pedido_en = $1::date, solicitud_id = $2,
         actualizado_por_usuario_id = $3, actualizado_en = NOW()
     WHERE id = ANY($4::bigint[])`,
    [hoy, sid, usuario.id, porConseguir]
  );
  await client.query('UPDATE pedidos_repuesto SET solicitud_id = $1 WHERE id = ANY($2::bigint[])', [sid, realizados]);
  return sid;
}

/**
 * CO5, 3: el requerimiento de lo que hizo alguien de afuera, al finalizar o al resolver ahora. Va en la
 * misma transacción: si no se puede crear, tampoco se finaliza. Sin trabajos, null.
 */
export async function solicitudAlFinalizar(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  serviciosRealizados: unknown
): Promise<number | null> {
  if (serviciosRealizados === undefined || serviciosRealizados === null) return null;
  if (Array.isArray(serviciosRealizados) && serviciosRealizados.length === 0) return null;
  // Ya está bloqueada en esta transacción: se vuelve a leer, porque finalizar puede haber cambiado al responsable
  const { intervencion, maquina } = await bloquearIntervencion(client, intervencionId, usuario);
  validarAutorizacionPedidos(usuario, intervencion);
  const compras = await estadoCompras(client);
  if (!compras.habilitado || !compras.email) throw noConfigurado();
  const cuerpo = validarCuerpo({ servicios_realizados: serviciosRealizados });
  // Las horas son parte del cierre: valen los permisos de una intervención en proceso
  if (cuerpo.servicios.some((s) => s.horas !== null)) autorizarHoras(usuario, { estado: 'EN_PROCESO' });
  return crearSolicitud(client, { intervencion, maquina, usuario, destino: compras.email, cuerpo });
}

/** El envío: después del COMMIT y antes de responder (3.7). Si falla, la solicitud queda PENDIENTE y sale con los avisos. */
export async function mandarSolicitud(sid: number): Promise<boolean> {
  try {
    const r = await enviarSolicitud(sid, { modo: 'pendiente', tiempos: TIEMPOS_SMTP_PEDIDO });
    return r.resultado === 'ENVIADO';
  } catch (err) {
    console.error(`No se pudo mandar la solicitud de compra ${sid}: ${sanitizarError(err)}`);
    return false;
  }
}
