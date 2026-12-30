import pg from 'pg';
import { ErrorNegocio } from './errores.ts';
import { validarMotivo, controlarTopeMotivo } from '../validations.ts';
import { resolverPermisosEfectivos } from './permisos.ts';
import { UsuarioVisibilidad } from './visibilidad.ts';
import { bloquearIntervencion } from './bloqueos.ts';
import { recalcularEstadoMaquina } from './recalculoMaquina.ts';
import { registrarCambioEstado } from './cambioEstado.ts';
import { registrarAuditoria, registrarNotificaciones } from './auditoria.ts';
import { avisaDetencionPosterior } from './notificaciones.ts';
import { AccionTransicion, buscarTransicion, transicionesDeAccion, TransicionDef } from './transiciones.ts';
import { ahoraNoAntesDe, validarFechaISO, validarFechaFalla } from './fechas.ts';
import { validarDecisionRecuperacion, aplicarDecisionRecuperacion } from './recuperacion.ts';
import { verificarRegistrarDetencion } from './detenciones.ts';
import { soltarDeEliminada } from '../compras/asignacion.ts';
import { estadoCompras } from '../compras/comun.ts';
export { verificarRegistrarDetencion };

/**
 * Verifica si un usuario es "responsable habilitado" para una intervención concreta:
 * - Usuario activo.
 * - Con permiso INTERVENCIONES_RECIBIR_ASIGNACION efectivo (incluidas excepciones).
 * - Con visibilidad sobre la intervención (si su alcance es PROPIAS, la asignación la vuelve propia y cuenta como visible;
 *   si es SECTORES, el sector de la máquina debe estar entre sus sectores).
 */
export async function validarResponsableHabilitado(
  db: pg.Pool | pg.PoolClient,
  usuarioId: number,
  maquinaSectorId: number
): Promise<{ id: number; legajo: string; nombre: string }> {
  const resUser = await db.query(
    'SELECT id, legajo, nombre, activo FROM usuarios WHERE id = $1',
    [usuarioId]
  );

  if (resUser.rows.length === 0 || !resUser.rows[0].activo) {
    throw new ErrorNegocio(
      422,
      'RESPONSABLE_NO_HABILITADO',
      'El usuario no existe o se encuentra inactivo'
    );
  }

  const perms = await resolverPermisosEfectivos(db, usuarioId);
  if (!('INTERVENCIONES_RECIBIR_ASIGNACION' in perms.permisos)) {
    throw new ErrorNegocio(
      422,
      'RESPONSABLE_NO_HABILITADO',
      'El usuario no tiene permiso para ser designado responsable de intervenciones'
    );
  }

  // Verificar visibilidad del destinatario
  if (!('INTERVENCIONES_VER' in perms.permisos)) {
    throw new ErrorNegocio(
      422,
      'RESPONSABLE_SIN_VISIBILIDAD',
      'El usuario no tiene permiso de visualización para acceder a esta intervención'
    );
  }

  const alcanceVer = perms.permisos['INTERVENCIONES_VER'];
  if (alcanceVer === 'SECTORES' && !perms.sectores.includes(Number(maquinaSectorId))) {
    throw new ErrorNegocio(
      422,
      'RESPONSABLE_SIN_VISIBILIDAD',
      'El usuario no tiene alcance sobre el sector de la máquina asignada'
    );
  }

  return {
    id: Number(resUser.rows[0].id),
    legajo: resUser.rows[0].legajo,
    nombre: resUser.rows[0].nombre,
  };
}

/**
 * Verificación sin efectos para TOMAR (API-01 / Etapa API.1).
 * Comprueba: permiso INTERVENCIONES_ASIGNARSE, estado PENDIENTE, sin responsable, habilitación.
 */
export async function verificarTomar(
  db: pg.Pool | pg.PoolClient,
  intervencion: any,
  maquina: any,
  usuario: UsuarioVisibilidad
): Promise<void> {
  if (!('INTERVENCIONES_ASIGNARSE' in usuario.permisos)) {
    throw new ErrorNegocio(
      403,
      'PERMISO_INSUFICIENTE',
      'No tienes permiso para asignarte intervenciones'
    );
  }

  if (intervencion.estado !== 'PENDIENTE') {
    throw new ErrorNegocio(
      409,
      'TRANSICION_NO_PERMITIDA',
      `Solo se pueden tomar intervenciones en estado PENDIENTE (estado actual: ${intervencion.estado})`
    );
  }

  if (intervencion.responsable_usuario_id !== null) {
    if (Number(intervencion.responsable_usuario_id) === usuario.id) {
      throw new ErrorNegocio(
        422,
        'RESPONSABLE_SIN_CAMBIOS',
        'Ya eres el responsable asignado de esta intervención'
      );
    }
    throw new ErrorNegocio(
      409,
      'INTERVENCION_YA_ASIGNADA',
      'La intervención ya fue asignada a otro responsable'
    );
  }

  await validarResponsableHabilitado(db, usuario.id, maquina.sector_id);
}

/**
 * 5.1 POST /:id/tomar
 */
export async function tomarIntervencionServicio(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  estadoEsperado: string
) {
  if (!('INTERVENCIONES_ASIGNARSE' in usuario.permisos)) {
    throw new ErrorNegocio(
      403,
      'PERMISO_INSUFICIENTE',
      'No tienes permiso para asignarte intervenciones'
    );
  }

  const { intervencion, maquina } = await bloquearIntervencion(
    client,
    intervencionId,
    usuario
  );

  if (estadoEsperado !== intervencion.estado) {
    throw new ErrorNegocio(
      409,
      'ESTADO_DESACTUALIZADO',
      'El estado de la intervención ha cambiado por otra operación'
    );
  }

  await verificarTomar(client, intervencion, maquina, usuario);

  // Asignar responsable (sin cambiar estado ni historial_estados_intervencion)
  await client.query(
    'UPDATE intervenciones SET responsable_usuario_id = $1, actualizado_en = NOW() WHERE id = $2',
    [usuario.id, intervencionId]
  );

  await registrarAuditoria(client, {
    intervencionId,
    tipoEvento: 'ASIGNACION',
    campo: 'responsable_usuario_id',
    valorAnterior: null,
    valorNuevo: String(usuario.id),
    motivo: 'Intervención tomada por el responsable',
    usuarioId: usuario.id,
  });

  await registrarNotificaciones(client, [
    { tipo: 'INTERVENCION_ASIGNADA', payload: { intervencionId, responsableId: usuario.id } },
  ], { actorId: usuario.id });

  return { ok: true, responsable_id: usuario.id };
}

/**
 * Verificación sin efectos para ASIGNAR (API-01 / Etapa API.1).
 * Comprueba: permiso INTERVENCIONES_ASIGNAR, estado permitido. No el usuario destino.
 */
export async function verificarAsignar(
  _db: pg.Pool | pg.PoolClient,
  intervencion: any,
  _maquina: any,
  usuario: UsuarioVisibilidad
): Promise<void> {
  if (!('INTERVENCIONES_ASIGNAR' in usuario.permisos)) {
    throw new ErrorNegocio(
      403,
      'PERMISO_INSUFICIENTE',
      'No tienes permiso para asignar responsables a intervenciones'
    );
  }

  const estadosPermitidos = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA_REPUESTOS'];
  if (!estadosPermitidos.includes(intervencion.estado)) {
    throw new ErrorNegocio(
      409,
      'TRANSICION_NO_PERMITIDA',
      `No se puede asignar responsable en estado ${intervencion.estado}`
    );
  }
}

/**
 * 5.2 PUT /:id/responsable
 */
export async function asignarResponsableServicio(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  destinatarioId: number,
  motivo: string | null,
  estadoEsperado: string
) {
  const { intervencion, maquina } = await bloquearIntervencion(
    client,
    intervencionId,
    usuario
  );

  if (estadoEsperado !== intervencion.estado) {
    throw new ErrorNegocio(
      409,
      'ESTADO_DESACTUALIZADO',
      'El estado de la intervención ha cambiado por otra operación'
    );
  }

  await verificarAsignar(client, intervencion, maquina, usuario);

  const responsableAnteriorId = intervencion.responsable_usuario_id
    ? Number(intervencion.responsable_usuario_id)
    : null;

  if (responsableAnteriorId === destinatarioId) {
    throw new ErrorNegocio(
      422,
      'RESPONSABLE_SIN_CAMBIOS',
      'El usuario indicado ya es el responsable de esta intervención'
    );
  }

  // Reasignación exige motivo obligatorio
  const esReasignacion = responsableAnteriorId !== null;
  const motivoLimpio = motivo ? motivo.trim() : '';

  if (esReasignacion && motivoLimpio.length === 0) {
    throw new ErrorNegocio(
      422,
      'MOTIVO_REQUERIDO',
      'El motivo de reasignación es obligatorio'
    );
  }
  controlarTopeMotivo(motivoLimpio);

  // Validar destinatario
  const datosDestinatario = await validarResponsableHabilitado(
    client,
    destinatarioId,
    maquina.sector_id
  );

  await client.query(
    'UPDATE intervenciones SET responsable_usuario_id = $1, actualizado_en = NOW() WHERE id = $2',
    [destinatarioId, intervencionId]
  );

  await registrarAuditoria(client, {
    intervencionId,
    tipoEvento: 'ASIGNACION',
    campo: 'responsable_usuario_id',
    valorAnterior: responsableAnteriorId !== null ? String(responsableAnteriorId) : null,
    valorNuevo: String(destinatarioId),
    motivo: motivoLimpio || (esReasignacion ? null : 'Asignación de responsable'),
    usuarioId: usuario.id,
  });

  await registrarNotificaciones(client, [
    {
      tipo: esReasignacion ? 'INTERVENCION_REASIGNADA' : 'INTERVENCION_ASIGNADA',
      payload: {
        intervencionId,
        responsableId: destinatarioId,
        responsableAnteriorId: esReasignacion ? responsableAnteriorId : null,
        motivo: motivoLimpio || null,
      },
    },
  ], { actorId: usuario.id });

  return { ok: true, responsable: datosDestinatario };
}

/**
 * Verificación sin efectos para DESASIGNAR (API-01 / Etapa API.1).
 * Comprueba: permiso INTERVENCIONES_ASIGNAR o propio con ASIGNARSE, estado PENDIENTE, que tenga responsable.
 */
export async function verificarDesasignar(
  _db: pg.Pool | pg.PoolClient,
  intervencion: any,
  _maquina: any,
  usuario: UsuarioVisibilidad
): Promise<void> {
  const responsableActual = intervencion.responsable_usuario_id
    ? Number(intervencion.responsable_usuario_id)
    : null;

  const tieneAsignar = 'INTERVENCIONES_ASIGNAR' in usuario.permisos;
  const esPropioResponsableConAsignarse =
    responsableActual === usuario.id && 'INTERVENCIONES_ASIGNARSE' in usuario.permisos;

  if (!tieneAsignar && !esPropioResponsableConAsignarse) {
    throw new ErrorNegocio(
      403,
      'PERMISO_INSUFICIENTE',
      'No tienes permiso para quitar el responsable de esta intervención'
    );
  }

  if (intervencion.estado !== 'PENDIENTE') {
    throw new ErrorNegocio(
      409,
      'DESASIGNACION_NO_PERMITIDA',
      `No se puede quitar el responsable en estado ${intervencion.estado}. En este estado solo se permite reasignar.`
    );
  }

  if (responsableActual === null) {
    throw new ErrorNegocio(
      422,
      'RESPONSABLE_SIN_CAMBIOS',
      'La intervención no tiene ningún responsable asignado'
    );
  }
}

/**
 * 5.3 DELETE /:id/responsable
 */
export async function desasignarResponsableServicio(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  motivo: string | null,
  estadoEsperado: string
) {
  const { intervencion } = await bloquearIntervencion(
    client,
    intervencionId,
    usuario
  );

  if (estadoEsperado !== intervencion.estado) {
    throw new ErrorNegocio(
      409,
      'ESTADO_DESACTUALIZADO',
      'El estado de la intervención ha cambiado por otra operación'
    );
  }

  await verificarDesasignar(client, intervencion, null, usuario);

  const motivoLimpio = motivo ? motivo.trim() : '';
  if (motivoLimpio.length === 0) {
    throw new ErrorNegocio(
      422,
      'MOTIVO_REQUERIDO',
      'El motivo para quitar el responsable es obligatorio'
    );
  }
  controlarTopeMotivo(motivoLimpio);

  const responsableActual = Number(intervencion.responsable_usuario_id);

  await client.query(
    'UPDATE intervenciones SET responsable_usuario_id = NULL, actualizado_en = NOW() WHERE id = $1',
    [intervencionId]
  );

  await registrarAuditoria(client, {
    intervencionId,
    tipoEvento: 'DESASIGNACION',
    campo: 'responsable_usuario_id',
    valorAnterior: String(responsableActual),
    valorNuevo: null,
    motivo: motivoLimpio,
    usuarioId: usuario.id,
  });

  await registrarNotificaciones(client, [
    { tipo: 'INTERVENCION_DESASIGNADA', payload: { intervencionId, responsableAnteriorId: responsableActual, motivo: motivoLimpio } },
  ], { actorId: usuario.id });

  return { ok: true };
}

/**
 * Verificación sin efectos de la Regla de Actor (D-23, D-28).
 * Valida los permisos, autorizaciones y habilitaciones sin modificar la base de datos ni emitir eventos.
 */
export async function verificarReglaActor(
  db: pg.Pool | pg.PoolClient,
  opts: {
    intervencion: any;
    maquina: any;
    usuario: UsuarioVisibilidad;
    validaHabilitacion?: boolean;
  }
): Promise<{ responsableId: number; requiereAutoAsignacion: boolean }> {
  const { intervencion, maquina, usuario, validaHabilitacion } = opts;
  const responsableId = intervencion.responsable_usuario_id
    ? Number(intervencion.responsable_usuario_id)
    : null;

  if (responsableId === null) {
    const tieneAsignarse = 'INTERVENCIONES_ASIGNARSE' in usuario.permisos;
    if (!tieneAsignarse) {
      throw new ErrorNegocio(
        422,
        'RESPONSABLE_REQUERIDO',
        'La intervención no tiene responsable asignado y no posees permiso para asignártela'
      );
    }

    await validarResponsableHabilitado(db, usuario.id, maquina.sector_id);
    return { responsableId: usuario.id, requiereAutoAsignacion: true };
  } else {
    const esResponsable = responsableId === usuario.id;
    const tieneAsignar = 'INTERVENCIONES_ASIGNAR' in usuario.permisos;

    if (!esResponsable && !tieneAsignar) {
      throw new ErrorNegocio(
        403,
        'NO_ES_RESPONSABLE',
        'Solo el responsable asignado o un usuario con permiso de asignación puede realizar esta acción'
      );
    }

    if (validaHabilitacion) {
      await validarResponsableHabilitado(db, responsableId, maquina.sector_id);
    }

    return { responsableId, requiereAutoAsignacion: false };
  }
}

/**
 * Implementación unificada de la Regla de Actor (D-23, D-28).
 * Se aplica cuando la transición tiene `requiereActor: true`.
 *
 * - Si no hay responsable asignado (en PENDIENTE para INICIAR o RESOLVER_AHORA):
 *   El usuario debe poseer INTERVENCIONES_ASIGNARSE para auto-asignarse (y estar habilitado).
 *   Si no lo posee, lanza 422 RESPONSABLE_REQUERIDO.
 * - Si ya hay responsable asignado:
 *   El usuario debe ser el responsable asignado O poseer INTERVENCIONES_ASIGNAR.
 *   Si no, lanza 403 NO_ES_RESPONSABLE.
 *   El responsable asignado debe seguir habilitado (422 RESPONSABLE_NO_HABILITADO).
 */
export async function aplicarReglaActor(
  client: pg.PoolClient,
  opts: {
    intervencionId: number;
    intervencion: any;
    maquina: any;
    usuario: UsuarioVisibilidad;
    validaHabilitacion?: boolean;
    camposExtra?: Record<string, any>;
    eventos?: Array<{ tipo: string; payload: any }>;
    motivoAutoAsignacion?: string;
    actorInfo?: { responsableId: number; requiereAutoAsignacion: boolean };
  }
): Promise<{ responsableId: number; autoAsignado: boolean }> {
  const { intervencionId, intervencion, maquina, usuario, validaHabilitacion, camposExtra, eventos, motivoAutoAsignacion, actorInfo } = opts;

  const { responsableId, requiereAutoAsignacion } = actorInfo || await verificarReglaActor(client, {
    intervencion,
    maquina,
    usuario,
    validaHabilitacion,
  });

  if (requiereAutoAsignacion) {
    if (camposExtra) {
      camposExtra.responsable_usuario_id = usuario.id;
    } else {
      await client.query('UPDATE intervenciones SET responsable_usuario_id = $1 WHERE id = $2', [
        usuario.id,
        intervencionId,
      ]);
    }

    await registrarAuditoria(client, {
      intervencionId,
      tipoEvento: 'ASIGNACION',
      campo: 'responsable_usuario_id',
      valorAnterior: null,
      valorNuevo: String(usuario.id),
      motivo: motivoAutoAsignacion || 'Asignación automática al iniciar trabajo',
      usuarioId: usuario.id,
    });

    if (eventos) {
      eventos.push({
        tipo: 'INTERVENCION_ASIGNADA',
        payload: { intervencionId, responsableId: usuario.id },
      });
    }

    return { responsableId: usuario.id, autoAsignado: true };
  } else {
    return { responsableId, autoAsignado: false };
  }
}

/**
 * Verificación sin efectos de transiciones de estado (API-01 / Etapa API.1).
 * 1. buscarTransicion(accion, estado); si no hay transición -> 409 TRANSICION_NO_PERMITIDA.
 * 2. Controla el permiso de esa transición.
 * 3. Si requiereActor, llama a verificarReglaActor con el validaHabilitacion de la tabla.
 */
export async function verificarTransicion(
  db: pg.Pool | pg.PoolClient,
  accion: AccionTransicion,
  intervencion: any,
  maquina: any,
  usuario: UsuarioVisibilidad
): Promise<TransicionDef & { actorInfo?: { responsableId: number; requiereAutoAsignacion: boolean } }> {
  const transiciones = transicionesDeAccion(accion);
  if (transiciones.length === 0) {
    throw new ErrorNegocio(
      409,
      'TRANSICION_NO_PERMITIDA',
      `Acción de transición desconocida: ${accion}`
    );
  }

  const permisoRequerido = transiciones[0].permiso;
  if (!(permisoRequerido in usuario.permisos)) {
    throw new ErrorNegocio(
      403,
      'PERMISO_INSUFICIENTE',
      'No posees permiso para ejecutar este cambio de estado'
    );
  }

  const transicion = buscarTransicion(accion, intervencion.estado);
  if (!transicion) {
    throw new ErrorNegocio(
      409,
      'TRANSICION_NO_PERMITIDA',
      `La acción ${accion} no está permitida desde el estado ${intervencion.estado}`
    );
  }

  let actorInfo: { responsableId: number; requiereAutoAsignacion: boolean } | undefined;
  if (transicion.requiereActor) {
    actorInfo = await verificarReglaActor(db, {
      intervencion,
      maquina,
      usuario,
      validaHabilitacion: transicion.validaHabilitacion,
    });
  }

  return { ...transicion, actorInfo };
}

/**
 * 6. Transición de estado (T1, T4, T5)
 */
export async function ejecutarTransicionServicio(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  accion: AccionTransicion,
  params: {
    estadoEsperado: string;
    observacion?: string | null;
    fechaInicio?: string | null;
  }
) {
  const transiciones = transicionesDeAccion(accion);
  if (transiciones.length === 0) {
    throw new ErrorNegocio(
      409,
      'TRANSICION_NO_PERMITIDA',
      `Acción de transición desconocida: ${accion}`
    );
  }

  const permisoRequerido = transiciones[0].permiso;
  if (!(permisoRequerido in usuario.permisos)) {
    throw new ErrorNegocio(
      403,
      'PERMISO_INSUFICIENTE',
      'No posees permiso para ejecutar este cambio de estado'
    );
  }

  const { intervencion, maquina } = await bloquearIntervencion(
    client,
    intervencionId,
    usuario
  );

  // Validar estado esperado coincidente
  if (params.estadoEsperado !== intervencion.estado) {
    throw new ErrorNegocio(
      409,
      'ESTADO_DESACTUALIZADO',
      'El estado de la intervención ha cambiado concurrentemente'
    );
  }

  const transicion = await verificarTransicion(client, accion, intervencion, maquina, usuario);

  const camposExtra: Record<string, any> = {};
  const eventos: Array<{ tipo: string; payload: any }> = [];

  // =========================================================
  // REGLAS ESPECÍFICAS SEGÚN LA TRANSICIÓN
  // =========================================================

  let nuevoResponsableId: number | null = intervencion.responsable_usuario_id
    ? Number(intervencion.responsable_usuario_id)
    : null;

  if (transicion.requiereActor) {
    const resActor = await aplicarReglaActor(client, {
      intervencionId,
      intervencion,
      maquina,
      usuario,
      validaHabilitacion: transicion.validaHabilitacion,
      camposExtra,
      eventos,
      motivoAutoAsignacion: 'Asignación automática al iniciar trabajo',
      actorInfo: transicion.actorInfo,
    });
    nuevoResponsableId = resActor.responsableId;
  }

  if (accion === 'INICIAR') {
    // fecha_inicio: validar formato y coherencia si viene en el body
    if (params.fechaInicio !== undefined && params.fechaInicio !== null) {
      await validarFechaISO(client, params.fechaInicio, 'fecha_inicio');

      const resValida = await client.query(
        `SELECT (
           $1::timestamptz >= COALESCE(fecha_falla, fecha_creacion)
           AND $1::timestamptz <= NOW() + INTERVAL '10 seconds'
         ) AS fecha_valida
         FROM intervenciones
         WHERE id = $2`,
        [params.fechaInicio, intervencionId]
      );

      if (!resValida.rows[0] || !resValida.rows[0].fecha_valida) {
        throw new ErrorNegocio(
          422,
          'FECHA_INCOHERENTE',
          'La fecha de inicio no puede ser anterior a la hora de la falla ni posterior a la fecha actual'
        );
      }

      // Solo si es nula se graba
      if (intervencion.fecha_inicio === null) {
        camposExtra.fecha_inicio = params.fechaInicio;
      }
    } else {
      if (intervencion.fecha_inicio === null) {
        // Por defecto NOW()
        const resNow = await client.query('SELECT NOW()::text AS ahora');
        camposExtra.fecha_inicio = resNow.rows[0].ahora;
      }
    }

    eventos.push({ tipo: 'INTERVENCION_INICIADA', payload: { intervencionId, responsableId: nuevoResponsableId } });

  } else if (accion === 'ESPERAR_REPUESTOS') {
    const obs = params.observacion ? params.observacion.trim() : '';
    if (obs.length < 5) {
      throw new ErrorNegocio(
        422,
        'OBSERVACION_REQUERIDA',
        'Debe indicar detalladamente qué repuesto o insumo falta (mínimo 5 caracteres)'
      );
    }

    eventos.push({ tipo: 'INTERVENCION_EN_ESPERA', payload: { intervencionId } });

  } else if (accion === 'REANUDAR') {
    // No modifica fecha_inicio
    eventos.push({ tipo: 'INTERVENCION_REANUDADA', payload: { intervencionId } });
  }

  // 4. Registrar cambio de estado e historial
  await registrarCambioEstado(client, {
    intervencionId,
    estadoActual: transicion.desde,
    estadoNuevo: transicion.hacia,
    usuarioId: usuario.id,
    observacion: params.observacion ? params.observacion.trim() : null,
    camposExtra,
    fechaEfectiva: accion === 'INICIAR' ? (camposExtra.fecha_inicio || intervencion.fecha_inicio) : null,
  });

  // 5. Recalcular estado de la máquina
  const recalculo = await recalcularEstadoMaquina(client, maquina.id, {
    usuarioId: usuario.id,
    intervencionId,
    motivo: `Transición ${transicion.codigo} (${accion}): ${transicion.desde} ➔ ${transicion.hacia}`,
  });

  if (recalculo.cambio) {
    eventos.push({
      tipo: 'MAQUINA_CAMBIO_ESTADO',
      payload: {
        maquinaId: maquina.id,
        estadoAnterior: recalculo.estadoAnterior,
        estadoNuevo: recalculo.estadoNuevo,
      },
    });
  }

  // 6. Enganche de notificaciones
  await registrarNotificaciones(client, eventos, { actorId: usuario.id });

  // 7. Consultar datos actualizados de la intervención para la respuesta
  const resActualizado = await client.query(
    `SELECT i.id, i.estado, i.fecha_inicio,
            u.id AS resp_id, u.legajo AS resp_legajo, u.nombre AS resp_nombre
     FROM intervenciones i
     LEFT JOIN usuarios u ON i.responsable_usuario_id = u.id
     WHERE i.id = $1`,
    [intervencionId]
  );
  const row = resActualizado.rows[0];

  return {
    intervencion: {
      id: Number(row.id),
      estado: row.estado,
      fecha_inicio: row.fecha_inicio,
      responsable: row.resp_id
        ? {
            id: Number(row.resp_id),
            legajo: row.resp_legajo,
            nombre: row.resp_nombre,
          }
        : null,
    },
    maquina: {
      id: Number(maquina.id),
      estado_anterior: recalculo.estadoAnterior,
      estadoNuevo: recalculo.estadoNuevo,
      cambio: recalculo.cambio,
    },
  };
}

/**
 * D1, 1: una intervención no se finaliza con pedidos pendientes o pedidos. Se llama con la
 * intervención bloqueada: crear un pedido también la bloquea, así que no aparece uno nuevo en el medio.
 * D-051: con el circuito de compras, un servicio ya mandado a administración no frena: se puede marcar
 * como realizado después.
 */
async function verificarSinPedidosAbiertos(client: pg.PoolClient, intervencionId: number): Promise<void> {
  const { habilitado } = await estadoCompras(client);
  const res = await client.query(
    `SELECT count(*)::int AS n FROM pedidos_repuesto
     WHERE intervencion_id = $1 AND estado IN ('PENDIENTE', 'PEDIDO')
       AND NOT ($2::boolean AND tipo = 'SERVICIO' AND estado = 'PEDIDO' AND solicitud_id IS NOT NULL)`,
    [intervencionId, habilitado]
  );
  const n = Number(res.rows[0].n);
  if (n > 0) {
    throw new ErrorNegocio(
      409,
      'PEDIDOS_ABIERTOS',
      `La intervención tiene ${n} ${n === 1 ? 'pedido' : 'pedidos'} sin recibir: recibilos o cancelalos antes de finalizar`,
      { pedidos_abiertos: n }
    );
  }
}

/**
 * 6.1 POST /api/intervenciones/:id/finalizar (T6)
 */
export async function finalizarIntervencionServicio(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  body: {
    estado_esperado: string;
    fecha_finalizacion?: unknown;
    trabajo_realizado?: unknown;
    ejecucion?: unknown;
    observacion?: unknown;
    maquina_recuperada?: unknown;
    fecha_recuperacion?: unknown;
    observacion_recuperacion?: unknown;
  }
) {
  const transiciones = transicionesDeAccion('FINALIZAR');
  if (transiciones.length === 0) {
    throw new ErrorNegocio(409, 'TRANSICION_NO_PERMITIDA', 'Acción no permitida: FINALIZAR');
  }

  const permisoRequerido = transiciones[0].permiso;
  if (!(permisoRequerido in usuario.permisos)) {
    throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No posees permiso para finalizar intervenciones');
  }

  const { intervencion, maquina } = await bloquearIntervencion(client, intervencionId, usuario);

  if (body.estado_esperado !== intervencion.estado) {
    throw new ErrorNegocio(409, 'ESTADO_DESACTUALIZADO', 'El estado de la intervención ha cambiado concurrentemente');
  }

  const transicion = await verificarTransicion(client, 'FINALIZAR', intervencion, maquina, usuario);
  // D1, 1: no se finaliza con pedidos sin recibir (la intervención ya está bloqueada)
  await verificarSinPedidosAbiertos(client, intervencionId);

  // Validaciones de datos
  const trabajoRealizado = typeof body.trabajo_realizado === 'string' ? body.trabajo_realizado.trim() : '';
  if (trabajoRealizado.length < 5) {
    throw new ErrorNegocio(
      422,
      'TRABAJO_REALIZADO_REQUERIDO',
      'El trabajo realizado es obligatorio y debe tener al menos 5 caracteres'
    );
  }

  if (body.ejecucion !== 'INTERNA' && body.ejecucion !== 'EXTERNA') {
    throw new ErrorNegocio(
      422,
      'EJECUCION_REQUERIDA',
      'Debe indicar si la ejecución fue INTERNA o EXTERNA'
    );
  }

  let fechaFinalizacion: string;
  const finalizacionDelServidor = !(body.fecha_finalizacion !== undefined && body.fecha_finalizacion !== null && String(body.fecha_finalizacion).trim() !== '');
  if (!finalizacionDelServidor) {
    fechaFinalizacion = await validarFechaISO(client, body.fecha_finalizacion, 'fecha_finalizacion');
  } else {
    // La hora del servidor, sin quedar antes de una fecha_inicio del cliente apenas adelantada
    fechaFinalizacion = await ahoraNoAntesDe(client, intervencion.fecha_inicio);
  }

  // Coherencia: fecha_inicio <= fecha_finalizacion <= NOW()
  const resCoherente = await client.query(
    `SELECT (
       $1::timestamptz >= $2::timestamptz
       AND $1::timestamptz <= NOW() + INTERVAL '10 seconds'
     ) AS coherente`,
    [fechaFinalizacion, intervencion.fecha_inicio]
  );
  if (!resCoherente.rows[0] || !resCoherente.rows[0].coherente) {
    throw new ErrorNegocio(
      422,
      'FECHA_INCOHERENTE',
      'La fecha de finalización debe ser mayor o igual a la de inicio y menor o igual al instante actual'
    );
  }

  // Decisión de recuperación (validación antes de mutar)
  const validacionRecup = await validarDecisionRecuperacion(client, {
    intervencionId,
    maquinaId: maquina.id,
    usuario,
    maquinaRecuperada: body.maquina_recuperada,
    fechaRecuperacion: body.fecha_recuperacion,
    fechaPorDefecto: fechaFinalizacion,
    porDefectoEsAhora: finalizacionDelServidor,
    observacionRecuperacion: body.observacion_recuperacion,
  });

  if (transicion.requiereActor) {
    await aplicarReglaActor(client, {
      intervencionId,
      intervencion,
      maquina,
      usuario,
      validaHabilitacion: transicion.validaHabilitacion,
      actorInfo: transicion.actorInfo,
    });
  }

  // Mutaciones:
  await registrarCambioEstado(client, {
    intervencionId,
    estadoActual: transicion.desde,
    estadoNuevo: transicion.hacia,
    usuarioId: usuario.id,
    observacion: typeof body.observacion === 'string' ? body.observacion.trim() : null,
    camposExtra: {
      fecha_finalizacion: fechaFinalizacion,
      trabajo_realizado: trabajoRealizado,
      ejecucion: body.ejecucion,
    },
    fechaEfectiva: fechaFinalizacion,
  });

  // 5.4 Auditoría de trabajo_realizado / ejecucion al volver a finalizar (tras reapertura)
  if (
    intervencion.trabajo_realizado !== null &&
    intervencion.trabajo_realizado !== undefined &&
    intervencion.trabajo_realizado !== trabajoRealizado
  ) {
    await registrarAuditoria(client, {
      intervencionId,
      tipoEvento: 'OTRO',
      campo: 'trabajo_realizado',
      valorAnterior: intervencion.trabajo_realizado,
      valorNuevo: trabajoRealizado,
      motivo: 'Nueva finalización tras reapertura',
      usuarioId: usuario.id,
    });
  }

  if (
    intervencion.ejecucion !== null &&
    intervencion.ejecucion !== undefined &&
    intervencion.ejecucion !== body.ejecucion
  ) {
    await registrarAuditoria(client, {
      intervencionId,
      tipoEvento: 'OTRO',
      campo: 'ejecucion',
      valorAnterior: intervencion.ejecucion,
      valorNuevo: String(body.ejecucion),
      motivo: 'Nueva finalización tras reapertura',
      usuarioId: usuario.id,
    });
  }

  const eventos: Array<{ tipo: string; payload: any }> = [
    { tipo: 'INTERVENCION_FINALIZADA', payload: { intervencionId } },
  ];

  const periodo = await aplicarDecisionRecuperacion(client, {
    intervencionId,
    maquinaId: maquina.id,
    usuarioId: usuario.id,
    validacion: validacionRecup,
    eventos,
  });

  const recalculo = await recalcularEstadoMaquina(client, maquina.id, {
    usuarioId: usuario.id,
    intervencionId,
    motivo: 'Intervención finalizada',
    confirmacion: validacionRecup.maquinaRecuperada === true,
  });

  if (recalculo.cambio) {
    eventos.push({
      tipo: 'MAQUINA_CAMBIO_ESTADO',
      payload: {
        maquinaId: maquina.id,
        estadoAnterior: recalculo.estadoAnterior,
        estadoNuevo: recalculo.estadoNuevo,
      },
    });
  }

  await registrarNotificaciones(client, eventos, { actorId: usuario.id });

  // Consultar intervención actualizada
  const resAct = await client.query(
    `SELECT i.id, i.estado, i.fecha_inicio, i.fecha_finalizacion, i.trabajo_realizado, i.ejecucion, i.tiempo_inactividad_minutos,
            u.id AS resp_id, u.legajo AS resp_legajo, u.nombre AS resp_nombre
     FROM intervenciones i
     LEFT JOIN usuarios u ON i.responsable_usuario_id = u.id
     WHERE i.id = $1`,
    [intervencionId]
  );
  const row = resAct.rows[0];

  return {
    intervencion: {
      id: Number(row.id),
      estado: row.estado,
      fecha_inicio: row.fecha_inicio,
      fecha_finalizacion: row.fecha_finalizacion,
      trabajo_realizado: row.trabajo_realizado,
      ejecucion: row.ejecucion,
      tiempo_inactividad_minutos: row.tiempo_inactividad_minutos != null ? Number(row.tiempo_inactividad_minutos) : null,
      responsable: row.resp_id
        ? { id: Number(row.resp_id), legajo: row.resp_legajo, nombre: row.resp_nombre }
        : null,
    },
    maquina: {
      id: Number(maquina.id),
      estado_anterior: recalculo.estadoAnterior,
      estado_nuevo: recalculo.estadoNuevo,
      cambio: recalculo.cambio,
    },
    periodo,
  };
}

/**
 * 6.2 POST /api/intervenciones/:id/resolver-ahora (T2)
 */
export async function resolverAhoraIntervencionServicio(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  body: {
    estado_esperado: string;
    fecha_inicio?: unknown;
    fecha_finalizacion?: unknown;
    trabajo_realizado?: unknown;
    ejecucion?: unknown;
    observacion?: unknown;
    maquina_recuperada?: unknown;
    fecha_recuperacion?: unknown;
    observacion_recuperacion?: unknown;
  }
) {
  const transiciones = transicionesDeAccion('RESOLVER_AHORA');
  if (transiciones.length === 0) {
    throw new ErrorNegocio(409, 'TRANSICION_NO_PERMITIDA', 'Acción no permitida: RESOLVER_AHORA');
  }

  const permisoRequerido = transiciones[0].permiso;
  if (!(permisoRequerido in usuario.permisos)) {
    throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No posees permiso para finalizar intervenciones');
  }

  const { intervencion, maquina } = await bloquearIntervencion(client, intervencionId, usuario);

  if (body.estado_esperado !== intervencion.estado) {
    throw new ErrorNegocio(409, 'ESTADO_DESACTUALIZADO', 'El estado de la intervención ha cambiado concurrentemente');
  }

  const transicion = await verificarTransicion(client, 'RESOLVER_AHORA', intervencion, maquina, usuario);
  // D1, 1: también al resolver ahora (una intervención reabierta puede traer pedidos de antes)
  await verificarSinPedidosAbiertos(client, intervencionId);

  // fecha_inicio es obligatoria
  if (body.fecha_inicio === undefined || body.fecha_inicio === null || String(body.fecha_inicio).trim() === '') {
    throw new ErrorNegocio(
      422,
      'DATOS_INVALIDOS',
      'La fecha_inicio es obligatoria para resolver inmediatamente'
    );
  }
  const fechaInicio = await validarFechaISO(client, body.fecha_inicio, 'fecha_inicio');

  let fechaFinalizacion: string;
  const finalizacionDelServidor = !(body.fecha_finalizacion !== undefined && body.fecha_finalizacion !== null && String(body.fecha_finalizacion).trim() !== '');
  if (!finalizacionDelServidor) {
    fechaFinalizacion = await validarFechaISO(client, body.fecha_finalizacion, 'fecha_finalizacion');
  } else {
    // El mayor entre NOW() y la fecha_inicio del cliente, si no pasa de NOW() + 10 segundos
    fechaFinalizacion = await ahoraNoAntesDe(client, fechaInicio);
  }

  // Coherencia: hora de la falla (D-043; en las preventivas, la creación) <= fecha_inicio <= fecha_finalizacion <= NOW()
  const resCoherente = await client.query(
    `SELECT (
       $1::timestamptz >= COALESCE(fecha_falla, fecha_creacion)
       AND $2::timestamptz >= $1::timestamptz
       AND $2::timestamptz <= NOW() + INTERVAL '10 seconds'
     ) AS coherente
     FROM intervenciones WHERE id = $3`,
    [fechaInicio, fechaFinalizacion, intervencionId]
  );
  if (!resCoherente.rows[0] || !resCoherente.rows[0].coherente) {
    throw new ErrorNegocio(
      422,
      'FECHA_INCOHERENTE',
      'Las fechas deben cumplir: hora de la falla <= fecha_inicio <= fecha_finalizacion <= fecha actual'
    );
  }

  // Validaciones de datos
  const trabajoRealizado = typeof body.trabajo_realizado === 'string' ? body.trabajo_realizado.trim() : '';
  if (trabajoRealizado.length < 5) {
    throw new ErrorNegocio(
      422,
      'TRABAJO_REALIZADO_REQUERIDO',
      'El trabajo realizado es obligatorio y debe tener al menos 5 caracteres'
    );
  }

  if (body.ejecucion !== 'INTERNA' && body.ejecucion !== 'EXTERNA') {
    throw new ErrorNegocio(
      422,
      'EJECUCION_REQUERIDA',
      'Debe indicar si la ejecución fue INTERNA o EXTERNA'
    );
  }

  // Decisión de recuperación (validación antes de mutar)
  const validacionRecup = await validarDecisionRecuperacion(client, {
    intervencionId,
    maquinaId: maquina.id,
    usuario,
    maquinaRecuperada: body.maquina_recuperada,
    fechaRecuperacion: body.fecha_recuperacion,
    fechaPorDefecto: fechaFinalizacion,
    porDefectoEsAhora: finalizacionDelServidor,
    observacionRecuperacion: body.observacion_recuperacion,
  });

  let responsableId = intervencion.responsable_usuario_id ? Number(intervencion.responsable_usuario_id) : null;
  if (transicion.requiereActor) {
    const resActor = await aplicarReglaActor(client, {
      intervencionId,
      intervencion,
      maquina,
      usuario,
      validaHabilitacion: transicion.validaHabilitacion,
      motivoAutoAsignacion: 'Asignación automática por resolución inmediata',
      actorInfo: transicion.actorInfo,
    });
    responsableId = resActor.responsableId;
  }

  // EXACTAMENTE DOS FILAS EN HISTORIAL (D-30):
  // 1. PENDIENTE -> EN_PROCESO
  await registrarCambioEstado(client, {
    intervencionId,
    estadoActual: 'PENDIENTE',
    estadoNuevo: 'EN_PROCESO',
    usuarioId: usuario.id,
    observacion: 'Resolución inmediata',
    camposExtra: {
      fecha_inicio: fechaInicio,
    },
    fechaEfectiva: fechaInicio,
  });

  // 2. EN_PROCESO -> FINALIZADA (transicion.hacia)
  await registrarCambioEstado(client, {
    intervencionId,
    estadoActual: 'EN_PROCESO',
    estadoNuevo: transicion.hacia,
    usuarioId: usuario.id,
    observacion: typeof body.observacion === 'string' ? body.observacion.trim() : null,
    camposExtra: {
      fecha_finalizacion: fechaFinalizacion,
      trabajo_realizado: trabajoRealizado,
      ejecucion: body.ejecucion,
    },
    fechaEfectiva: fechaFinalizacion,
  });

  const eventos: Array<{ tipo: string; payload: any }> = [
    { tipo: 'INTERVENCION_INICIADA', payload: { intervencionId, responsableId } },
    { tipo: 'INTERVENCION_FINALIZADA', payload: { intervencionId } },
  ];

  const periodo = await aplicarDecisionRecuperacion(client, {
    intervencionId,
    maquinaId: maquina.id,
    usuarioId: usuario.id,
    validacion: validacionRecup,
    eventos,
  });

  // Recálculo de máquina UNA SOLA VEZ AL FINAL
  const recalculo = await recalcularEstadoMaquina(client, maquina.id, {
    usuarioId: usuario.id,
    intervencionId,
    motivo: 'Resolución inmediata',
    confirmacion: validacionRecup.maquinaRecuperada === true,
  });

  if (recalculo.cambio) {
    eventos.push({
      tipo: 'MAQUINA_CAMBIO_ESTADO',
      payload: {
        maquinaId: maquina.id,
        estadoAnterior: recalculo.estadoAnterior,
        estadoNuevo: recalculo.estadoNuevo,
      },
    });
  }

  await registrarNotificaciones(client, eventos, { actorId: usuario.id });

  // Consultar intervención actualizada
  const resAct = await client.query(
    `SELECT i.id, i.estado, i.fecha_inicio, i.fecha_finalizacion, i.trabajo_realizado, i.ejecucion, i.tiempo_inactividad_minutos,
            u.id AS resp_id, u.legajo AS resp_legajo, u.nombre AS resp_nombre
     FROM intervenciones i
     LEFT JOIN usuarios u ON i.responsable_usuario_id = u.id
     WHERE i.id = $1`,
    [intervencionId]
  );
  const row = resAct.rows[0];

  return {
    intervencion: {
      id: Number(row.id),
      estado: row.estado,
      fecha_inicio: row.fecha_inicio,
      fecha_finalizacion: row.fecha_finalizacion,
      trabajo_realizado: row.trabajo_realizado,
      ejecucion: row.ejecucion,
      tiempo_inactividad_minutos: row.tiempo_inactividad_minutos != null ? Number(row.tiempo_inactividad_minutos) : null,
      responsable: row.resp_id
        ? { id: Number(row.resp_id), legajo: row.resp_legajo, nombre: row.resp_nombre }
        : null,
    },
    maquina: {
      id: Number(maquina.id),
      estado_anterior: recalculo.estadoAnterior,
      estado_nuevo: recalculo.estadoNuevo,
      cambio: recalculo.cambio,
    },
    periodo,
  };
}

/**
 * 6.3 POST /api/intervenciones/:id/cancelar (T3, T7, T8)
 */
export async function cancelarIntervencionServicio(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  body: {
    estado_esperado: string;
    motivo?: unknown;
    maquina_recuperada?: unknown;
    fecha_recuperacion?: unknown;
    observacion_recuperacion?: unknown;
  }
) {
  const transiciones = transicionesDeAccion('CANCELAR');
  if (transiciones.length === 0) {
    throw new ErrorNegocio(409, 'TRANSICION_NO_PERMITIDA', 'Acción no permitida: CANCELAR');
  }

  const permisoRequerido = transiciones[0].permiso;
  if (!(permisoRequerido in usuario.permisos)) {
    throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No posees permiso para cancelar intervenciones');
  }

  const { intervencion, maquina } = await bloquearIntervencion(client, intervencionId, usuario);

  if (body.estado_esperado !== intervencion.estado) {
    throw new ErrorNegocio(409, 'ESTADO_DESACTUALIZADO', 'El estado de la intervención ha cambiado concurrentemente');
  }

  const transicion = await verificarTransicion(client, 'CANCELAR', intervencion, maquina, usuario);

  // Motivo de cancelación obligatorio (min 5 caracteres)
  const motivo = validarMotivo(body.motivo, 'Debe indicar un motivo de cancelación de al menos 5 caracteres');

  // Decisión de recuperación (validación antes de mutar)
  const resNow = await client.query('SELECT NOW() AS ahora');
  const nowISO = new Date(resNow.rows[0].ahora).toISOString();

  const validacionRecup = await validarDecisionRecuperacion(client, {
    intervencionId,
    maquinaId: maquina.id,
    usuario,
    maquinaRecuperada: body.maquina_recuperada,
    fechaRecuperacion: body.fecha_recuperacion,
    fechaPorDefecto: nowISO,
    porDefectoEsAhora: true,
    observacionRecuperacion: body.observacion_recuperacion,
  });

  // Mutaciones:
  await registrarCambioEstado(client, {
    intervencionId,
    estadoActual: transicion.desde,
    estadoNuevo: transicion.hacia,
    usuarioId: usuario.id,
    observacion: motivo,
  });

  const eventos: Array<{ tipo: string; payload: any }> = [
    { tipo: 'INTERVENCION_CANCELADA', payload: { intervencionId, motivo } },
  ];

  const periodo = await aplicarDecisionRecuperacion(client, {
    intervencionId,
    maquinaId: maquina.id,
    usuarioId: usuario.id,
    validacion: validacionRecup,
    eventos,
  });

  const recalculo = await recalcularEstadoMaquina(client, maquina.id, {
    usuarioId: usuario.id,
    intervencionId,
    motivo: `Intervención cancelada: ${motivo}`,
    confirmacion: validacionRecup.maquinaRecuperada === true,
  });

  if (recalculo.cambio) {
    eventos.push({
      tipo: 'MAQUINA_CAMBIO_ESTADO',
      payload: {
        maquinaId: maquina.id,
        estadoAnterior: recalculo.estadoAnterior,
        estadoNuevo: recalculo.estadoNuevo,
      },
    });
  }

  await registrarNotificaciones(client, eventos, { actorId: usuario.id });

  // Consultar intervención actualizada
  const resAct = await client.query(
    `SELECT i.id, i.estado, i.fecha_inicio, i.fecha_finalizacion, i.trabajo_realizado, i.ejecucion, i.tiempo_inactividad_minutos,
            u.id AS resp_id, u.legajo AS resp_legajo, u.nombre AS resp_nombre
     FROM intervenciones i
     LEFT JOIN usuarios u ON i.responsable_usuario_id = u.id
     WHERE i.id = $1`,
    [intervencionId]
  );
  const row = resAct.rows[0];

  return {
    intervencion: {
      id: Number(row.id),
      estado: row.estado,
      fecha_inicio: row.fecha_inicio,
      fecha_finalizacion: row.fecha_finalizacion,
      trabajo_realizado: row.trabajo_realizado,
      ejecucion: row.ejecucion,
      tiempo_inactividad_minutos: row.tiempo_inactividad_minutos != null ? Number(row.tiempo_inactividad_minutos) : null,
      responsable: row.resp_id
        ? { id: Number(row.resp_id), legajo: row.resp_legajo, nombre: row.resp_nombre }
        : null,
    },
    maquina: {
      id: Number(maquina.id),
      estado_anterior: recalculo.estadoAnterior,
      estado_nuevo: recalculo.estadoNuevo,
      cambio: recalculo.cambio,
    },
    periodo,
  };
}

/**
 * 5. POST /api/intervenciones/:id/reabrir (T9)
 */
export async function reabrirIntervencionServicio(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  body: {
    estado_esperado: string;
    motivo?: unknown;
    maquina_detenida?: unknown;
    desde?: unknown;
    observacion_detencion?: unknown;
  }
) {
  const transiciones = transicionesDeAccion('REABRIR');
  if (transiciones.length === 0) {
    throw new ErrorNegocio(409, 'TRANSICION_NO_PERMITIDA', 'Acción no permitida: REABRIR');
  }

  const permisoRequerido = transiciones[0].permiso;
  if (!(permisoRequerido in usuario.permisos)) {
    throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No posees permiso para reabrir intervenciones');
  }

  const { intervencion, maquina } = await bloquearIntervencion(client, intervencionId, usuario);

  if (body.estado_esperado !== intervencion.estado) {
    throw new ErrorNegocio(409, 'ESTADO_DESACTUALIZADO', 'El estado de la intervención ha cambiado concurrentemente');
  }

  const transicion = await verificarTransicion(client, 'REABRIR', intervencion, maquina, usuario);

  const motivo = validarMotivo(body.motivo, 'El motivo de la reapertura es obligatorio y debe tener al menos 5 caracteres');

  // 3. Período de detención (E9, ejemplo 4):
  const resPeriodoAbierto = await client.query(
    'SELECT id, desde FROM intervencion_periodos_detencion WHERE intervencion_id = $1 AND hasta IS NULL FOR UPDATE',
    [intervencionId]
  );

  let periodoVigente: any = null;
  let seAbrioPeriodo = false;

  if (resPeriodoAbierto.rows.length > 0) {
    // Si tiene período abierto (ej. E7): continúa sin cambios. maquina_detenida y desde se ignoran.
    const pRow = resPeriodoAbierto.rows[0];
    periodoVigente = {
      id: Number(pRow.id),
      cerrado: false,
      hasta: null,
    };
  } else {
    // Si no tiene período abierto: maquina_detenida es obligatorio (boolean)
    if (body.maquina_detenida === undefined || body.maquina_detenida === null || typeof body.maquina_detenida !== 'boolean') {
      throw new ErrorNegocio(422, 'DECISION_DETENCION_REQUERIDA', 'Debe indicar si la máquina volvió a detenerse (maquina_detenida)');
    }

    if (body.maquina_detenida === true) {
      let desdeISO: string;
      if (body.desde !== undefined && body.desde !== null && String(body.desde).trim() !== '') {
        desdeISO = await validarFechaISO(client, body.desde, 'desde');
      } else {
        // La hora del servidor, sin quedar antes del cierre del último período (que pudo venir del cliente)
        const resUltimoHasta = await client.query(
          'SELECT MAX(hasta) AS hasta FROM intervencion_periodos_detencion WHERE intervencion_id = $1',
          [intervencionId]
        );
        desdeISO = await ahoraNoAntesDe(client, resUltimoHasta.rows[0].hasta);
      }

      // Validar: desde >= hora de la falla (D-043; en las preventivas, la creación) y desde <= NOW()
      const resCheckCreacion = await client.query(
        `SELECT (
           $1::timestamptz >= $2::timestamptz
           AND $1::timestamptz <= NOW() + INTERVAL '10 seconds'
         ) AS coherente`,
        [desdeISO, intervencion.fecha_falla ?? intervencion.fecha_creacion]
      );
      if (!resCheckCreacion.rows[0] || !resCheckCreacion.rows[0].coherente) {
        throw new ErrorNegocio(
          422,
          'FECHA_INCOHERENTE',
          'La fecha de la detención no puede ser anterior a la hora de la falla ni posterior al instante actual'
        );
      }

      // Validar: desde >= hasta del último período cerrado
      const resUltimo = await client.query(
        `SELECT hasta FROM intervencion_periodos_detencion
         WHERE intervencion_id = $1 AND hasta IS NOT NULL
         ORDER BY hasta DESC, id DESC LIMIT 1`,
        [intervencionId]
      );
      if (resUltimo.rows.length > 0) {
        const hastaUltimo = resUltimo.rows[0].hasta;
        const resCheckUltimo = await client.query(
          `SELECT ($1::timestamptz >= $2::timestamptz) AS coherente`,
          [desdeISO, hastaUltimo]
        );
        if (!resCheckUltimo.rows[0] || !resCheckUltimo.rows[0].coherente) {
          throw new ErrorNegocio(
            422,
            'FECHA_INCOHERENTE',
            'La fecha de la nueva detención debe ser mayor o igual a la finalización del último período cerrado'
          );
        }
      }

      const obsDetencion = typeof body.observacion_detencion === 'string' && body.observacion_detencion.trim() !== ''
        ? body.observacion_detencion.trim()
        : null;

      const resIns = await client.query(
        `INSERT INTO intervencion_periodos_detencion (
           intervencion_id, maquina_id, desde, abierto_por_usuario_id, observacion
         )
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [intervencionId, maquina.id, desdeISO, usuario.id, obsDetencion]
      );
      seAbrioPeriodo = true;
      periodoVigente = {
        id: Number(resIns.rows[0].id),
        cerrado: false,
        hasta: null,
      };
    } else {
      periodoVigente = null;
    }
  }

  // 4. Mutaciones:
  await registrarCambioEstado(client, {
    intervencionId,
    estadoActual: transicion.desde,
    estadoNuevo: transicion.hacia,
    usuarioId: usuario.id,
    observacion: motivo,
    camposExtra: {
      fecha_finalizacion: null,
    },
  });

  // Auditoría REAPERTURA con fecha previa y valor nuevo NULL
  const fechaAnterior = intervencion.fecha_finalizacion
    ? new Date(intervencion.fecha_finalizacion).toISOString()
    : null;

  await registrarAuditoria(client, {
    intervencionId,
    tipoEvento: 'REAPERTURA',
    campo: 'fecha_finalizacion',
    valorAnterior: fechaAnterior,
    valorNuevo: null,
    motivo,
    usuarioId: usuario.id,
  });

  // 5. Recalcular máquina
  const recalculo = await recalcularEstadoMaquina(client, maquina.id, {
    usuarioId: usuario.id,
    intervencionId,
    motivo: `Reapertura de intervención: ${motivo}`,
    confirmacion: false,
  });

  // 6. Eventos
  const eventos: Array<{ tipo: string; payload: any }> = [
    { tipo: 'INTERVENCION_REABIERTA', payload: { intervencionId, motivo } },
  ];

  if (seAbrioPeriodo) {
    eventos.push({
      tipo: 'DETENCION_REGISTRADA',
      payload: { intervencionId, maquinaId: maquina.id, periodoId: periodoVigente.id },
    });
    // AV1, 2: reabrir con la máquina detenida, como una detención registrada después
    if (await avisaDetencionPosterior(client)) {
      eventos.push({ tipo: 'PARADA_CRITICA', payload: { intervencionId } });
    }
  }

  if (recalculo.cambio) {
    eventos.push({
      tipo: 'MAQUINA_CAMBIO_ESTADO',
      payload: {
        maquinaId: maquina.id,
        estadoAnterior: recalculo.estadoAnterior,
        estadoNuevo: recalculo.estadoNuevo,
      },
    });
  }

  await registrarNotificaciones(client, eventos, { actorId: usuario.id });

  // Consultar intervención actualizada
  const resAct = await client.query(
    `SELECT i.id, i.estado, i.fecha_inicio, i.fecha_finalizacion, i.trabajo_realizado, i.ejecucion, i.tiempo_inactividad_minutos,
            u.id AS resp_id, u.legajo AS resp_legajo, u.nombre AS resp_nombre
     FROM intervenciones i
     LEFT JOIN usuarios u ON i.responsable_usuario_id = u.id
     WHERE i.id = $1`,
    [intervencionId]
  );
  const row = resAct.rows[0];

  return {
    intervencion: {
      id: Number(row.id),
      estado: row.estado,
      fecha_inicio: row.fecha_inicio,
      fecha_finalizacion: row.fecha_finalizacion,
      trabajo_realizado: row.trabajo_realizado,
      ejecucion: row.ejecucion,
      tiempo_inactividad_minutos: row.tiempo_inactividad_minutos != null ? Number(row.tiempo_inactividad_minutos) : null,
      responsable: row.resp_id
        ? { id: Number(row.resp_id), legajo: row.resp_legajo, nombre: row.resp_nombre }
        : null,
    },
    maquina: {
      id: Number(maquina.id),
      estado_anterior: recalculo.estadoAnterior,
      estado_nuevo: recalculo.estadoNuevo,
      cambio: recalculo.cambio,
    },
    periodo: periodoVigente,
  };
}

/**
 * Evalúa los motivos de bloqueo para la eliminación lógica de una intervención.
 * Función compartida sin efectos colaterales entre el endpoint de eliminación y acciones_disponibles.
 */
export async function obtenerMotivosBloqueoEliminacion(
  db: pg.Pool | pg.PoolClient,
  intervencionId: number,
  intervencion: { estado: string; fecha_inicio: any }
): Promise<string[]> {
  const motivosBloqueo: string[] = [];

  if (intervencion.estado !== 'PENDIENTE') {
    motivosBloqueo.push('ESTADO_NO_PENDIENTE');
  }

  if (intervencion.fecha_inicio !== null && intervencion.fecha_inicio !== undefined) {
    motivosBloqueo.push('TIENE_FECHA_INICIO');
  }

  const resCostos = await db.query('SELECT 1 FROM intervencion_costos WHERE intervencion_id = $1 LIMIT 1', [intervencionId]);
  if (resCostos.rows.length > 0) {
    motivosBloqueo.push('TIENE_COSTOS');
  }

  const resRepuestos = await db.query('SELECT 1 FROM intervencion_repuestos WHERE intervencion_id = $1 LIMIT 1', [intervencionId]);
  if (resRepuestos.rows.length > 0) {
    motivosBloqueo.push('TIENE_REPUESTOS');
  }

  const resMovStock = await db.query('SELECT 1 FROM movimientos_stock WHERE intervencion_id = $1 LIMIT 1', [intervencionId]);
  if (resMovStock.rows.length > 0) {
    motivosBloqueo.push('TIENE_MOVIMIENTOS_STOCK');
  }

  const resDocs = await db.query('SELECT 1 FROM documentos WHERE intervencion_id = $1 LIMIT 1', [intervencionId]);
  if (resDocs.rows.length > 0) {
    motivosBloqueo.push('TIENE_DOCUMENTOS');
  }

  const resHist = await db.query('SELECT COUNT(*) AS total FROM historial_estados_intervencion WHERE intervencion_id = $1', [intervencionId]);
  const totalHist = Number(resHist.rows[0]?.total || 0);
  if (totalHist > 1) {
    motivosBloqueo.push('TIENE_HISTORIAL');
  } else if (totalHist === 1) {
    const resSingleHist = await db.query(
      'SELECT estado_anterior, estado_nuevo FROM historial_estados_intervencion WHERE intervencion_id = $1',
      [intervencionId]
    );
    const single = resSingleHist.rows[0];
    if (single && (single.estado_anterior !== null || single.estado_nuevo !== 'PENDIENTE')) {
      motivosBloqueo.push('TIENE_HISTORIAL');
    }
  }

  return motivosBloqueo;
}

/**
 * Verificación sin efectos para ELIMINAR (API-01 / Etapa API.1).
 * Comprueba: permiso INTERVENCIONES_ELIMINAR y obtenerMotivosBloqueoEliminacion.
 * (INTERVENCIONES_ELIMINAR no tiene alcance según análisis 8.3).
 */
export async function verificarEliminar(
  db: pg.Pool | pg.PoolClient,
  intervencion: any,
  _maquina: any,
  usuario: UsuarioVisibilidad
): Promise<void> {
  if (!('INTERVENCIONES_ELIMINAR' in usuario.permisos)) {
    throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No posees permiso para eliminar intervenciones');
  }

  const motivosBloqueo = await obtenerMotivosBloqueoEliminacion(db, intervencion.id, intervencion);
  if (motivosBloqueo.length > 0) {
    throw new ErrorNegocio(
      409,
      'ELIMINACION_NO_PERMITIDA',
      'No se puede eliminar la intervención porque registra actividad previa',
      { motivos: motivosBloqueo }
    );
  }
}

/**
 * 6. POST /api/intervenciones/:id/eliminar (Eliminación lógica)
 */
export async function eliminarIntervencionServicio(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  body: {
    motivo?: unknown;
    maquina_recuperada?: unknown;
    observacion_recuperacion?: unknown;
  }
) {
  if (!('INTERVENCIONES_ELIMINAR' in usuario.permisos)) {
    throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No posees permiso para eliminar intervenciones');
  }

  const { intervencion, maquina } = await bloquearIntervencion(client, intervencionId, usuario);

  const motivo = validarMotivo(body.motivo, 'El motivo de la eliminación es obligatorio y debe tener al menos 5 caracteres');

  await verificarEliminar(client, intervencion, maquina, usuario);

  // 4. Período abierto (D-34)
  const resPeriodoAbierto = await client.query(
    'SELECT id FROM intervencion_periodos_detencion WHERE intervencion_id = $1 AND hasta IS NULL FOR UPDATE',
    [intervencionId]
  );

  let confirmacionRecalculo = false;
  const eventos: Array<{ tipo: string; payload: any }> = [];

  if (resPeriodoAbierto.rows.length > 0) {
    if (body.maquina_recuperada === undefined || body.maquina_recuperada === null || typeof body.maquina_recuperada !== 'boolean') {
      throw new ErrorNegocio(422, 'DECISION_RECUPERACION_REQUERIDA', 'Debe indicar la decisión sobre la recuperación de la máquina (maquina_recuperada)');
    }

    if (body.maquina_recuperada === true) {
      if (!('INTERVENCIONES_CONFIRMAR_RECUPERACION' in usuario.permisos)) {
        throw new ErrorNegocio(403, 'CONFIRMACION_NO_PERMITIDA', 'No posees permiso para confirmar la recuperación de la máquina');
      }
      confirmacionRecalculo = true;
    }

    const obsConf = typeof body.observacion_recuperacion === 'string' && body.observacion_recuperacion.trim() !== ''
      ? `Cerrado por eliminación lógica - ${body.observacion_recuperacion.trim()}`
      : 'Cerrado por eliminación lógica';

    const periodoId = resPeriodoAbierto.rows[0].id;

    await client.query(
      `UPDATE intervencion_periodos_detencion
       SET hasta = GREATEST(NOW(), desde), -- un desde del cliente apenas adelantado no rompe hasta >= desde
           confirmado_por_usuario_id = $1,
           observacion_confirmacion = $2
       WHERE id = $3`,
      [usuario.id, obsConf, periodoId]
    );

    // Recalcular tiempo_inactividad_minutos
    await client.query(
      `UPDATE intervenciones
       SET tiempo_inactividad_minutos = (
         SELECT ROUND(EXTRACT(EPOCH FROM SUM(hasta - desde)) / 60)
         FROM intervencion_periodos_detencion
         WHERE intervencion_id = $1 AND hasta IS NOT NULL
       )
       WHERE id = $1`,
      [intervencionId]
    );

    const recalculo = await recalcularEstadoMaquina(client, maquina.id, {
      usuarioId: usuario.id,
      intervencionId,
      motivo: 'Eliminación lógica de intervención',
      confirmacion: confirmacionRecalculo,
    });

    if (recalculo.cambio) {
      eventos.push({
        tipo: 'MAQUINA_CAMBIO_ESTADO',
        payload: {
          maquinaId: maquina.id,
          estadoAnterior: recalculo.estadoAnterior,
          estadoNuevo: recalculo.estadoNuevo,
        },
      });
    }
  }

  // 5. Mutaciones
  const resUpdate = await client.query(
    `UPDATE intervenciones
     SET eliminado_en = NOW(),
         eliminado_por_usuario_id = $1,
         motivo_eliminacion = $2,
         actualizado_en = NOW()
     WHERE id = $3
     RETURNING eliminado_en`,
    [usuario.id, motivo, intervencionId]
  );
  const eliminadoEn = resUpdate.rows[0]?.eliminado_en;

  // D-048: los costos recibidos que tenía quedan por revisar
  await soltarDeEliminada(client, intervencionId);

  // Auditoría ELIMINACION_LOGICA
  await registrarAuditoria(client, {
    intervencionId,
    tipoEvento: 'ELIMINACION_LOGICA',
    campo: 'eliminado_en',
    valorAnterior: null,
    valorNuevo: eliminadoEn instanceof Date ? eliminadoEn.toISOString() : String(eliminadoEn),
    motivo,
    usuarioId: usuario.id,
  });

  // 6. Eventos
  eventos.push({
    tipo: 'INTERVENCION_ELIMINADA',
    payload: { intervencionId, maquinaId: maquina.id },
  });

  await registrarNotificaciones(client, eventos, { actorId: usuario.id });

  return {
    ok: true,
    eliminada: true,
    intervencion_id: intervencionId,
  };
}

/**
 * Verificación sin efectos para EDITAR (API-01 / Etapa API.1).
 * Comprueba: permiso INTERVENCIONES_EDITAR, estado editable, reglas de alcance D-33.
 */
export async function verificarEditar(
  _db: pg.Pool | pg.PoolClient,
  intervencion: any,
  maquina: any,
  usuario: UsuarioVisibilidad
): Promise<void> {
  if (!('INTERVENCIONES_EDITAR' in usuario.permisos)) {
    throw new ErrorNegocio(403, 'PERMISO_INSUFICIENTE', 'No posees permiso para editar intervenciones');
  }

  const estadosEditables = ['PENDIENTE', 'EN_PROCESO', 'EN_ESPERA_REPUESTOS'];
  if (!estadosEditables.includes(intervencion.estado)) {
    throw new ErrorNegocio(409, 'EDICION_NO_PERMITIDA', `No se permite la edición de intervenciones en estado ${intervencion.estado}`);
  }

  const alcanceEditar = usuario.permisos['INTERVENCIONES_EDITAR'];
  if (alcanceEditar === 'PROPIAS') {
    const esPropia = Number(intervencion.creado_por_usuario_id) === usuario.id;
    const esPendiente = intervencion.estado === 'PENDIENTE';
    const sinResponsable = intervencion.responsable_usuario_id === null;

    if (!esPropia || !esPendiente || !sinResponsable) {
      throw new ErrorNegocio(
        403,
        'EDICION_NO_PERMITIDA',
        'Con alcance PROPIAS solo puedes editar intervenciones creadas por ti, en estado PENDIENTE y sin responsable asignado'
      );
    }
  } else if (alcanceEditar === 'SECTORES') {
    if (!usuario.sectores.includes(Number(maquina.sector_id))) {
      throw new ErrorNegocio(403, 'EDICION_NO_PERMITIDA', 'No tienes alcance sobre el sector de la máquina asociada');
    }
  }
}

/**
 * 7. PATCH /api/intervenciones/:id (Edición)
 */
export async function editarIntervencionServicio(
  client: pg.PoolClient,
  intervencionId: number,
  usuario: UsuarioVisibilidad,
  body: Record<string, any>
) {
  const { intervencion, maquina } = await bloquearIntervencion(client, intervencionId, usuario);

  if (!body.estado_esperado || typeof body.estado_esperado !== 'string') {
    throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'El campo estado_esperado es obligatorio');
  }

  if (body.estado_esperado !== intervencion.estado) {
    throw new ErrorNegocio(409, 'ESTADO_DESACTUALIZADO', 'El estado de la intervención ha cambiado concurrentemente');
  }

  await verificarEditar(client, intervencion, maquina, usuario);

  // 4. Campos aceptados: descripcion, observaciones y fecha_falla (HF1, 1.5), además de estado_esperado
  for (const key of Object.keys(body)) {
    if (!['estado_esperado', 'descripcion', 'observaciones', 'fecha_falla'].includes(key)) {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', `Campo no permitido para edición: ${key}`);
    }
  }

  if (body.descripcion === undefined && body.observaciones === undefined && body.fecha_falla === undefined) {
    throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Debe especificar al menos descripción, observaciones u hora de la falla');
  }

  let nuevaDescripcion = intervencion.descripcion;
  let nuevoObservaciones = intervencion.observaciones;
  let cambioDescripcion = false;
  let cambioObservaciones = false;

  // 5. Validaciones
  if (body.descripcion !== undefined) {
    if (typeof body.descripcion !== 'string') {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'La descripción debe ser una cadena de texto');
    }
    const descTrim = body.descripcion.trim();
    if (descTrim.length < 5 || descTrim.length > 2000) {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'La descripción debe tener entre 5 y 2000 caracteres');
    }
    if (descTrim !== intervencion.descripcion) {
      nuevaDescripcion = descTrim;
      cambioDescripcion = true;
    }
  }

  if (body.observaciones !== undefined) {
    let obsVal: string | null = null;
    if (body.observaciones !== null) {
      if (typeof body.observaciones !== 'string') {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Las observaciones deben ser una cadena de texto o null');
      }
      const obsTrim = body.observaciones.trim();
      if (obsTrim.length > 2000) {
        throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Las observaciones no pueden superar los 2000 caracteres');
      }
      obsVal = obsTrim.length > 0 ? obsTrim : null;
    }
    if (obsVal !== intervencion.observaciones) {
      nuevoObservaciones = obsVal;
      cambioObservaciones = true;
    }
  }

  // HF1, 1.5: corregir la hora de la falla (solo correctivas)
  const fechaFallaAnterior = intervencion.fecha_falla ? new Date(intervencion.fecha_falla).toISOString() : null;
  let nuevaFechaFalla = fechaFallaAnterior;
  let cambioFechaFalla = false;
  let periodosMovidos: Array<{ id: number; desde: string; cerrado: boolean }> = [];
  if (body.fecha_falla !== undefined) {
    const resTipo = await client.query('SELECT codigo FROM tipos_intervencion WHERE id = $1', [
      intervencion.tipo_intervencion_id,
    ]);
    if (resTipo.rows[0]?.codigo !== 'CORRECTIVO') {
      throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Solo las intervenciones correctivas tienen hora de la falla');
    }
    // Entre 7 días antes de la carga y la carga
    const fechaFalla = await validarFechaFalla(client, body.fecha_falla, intervencion.fecha_creacion);
    // D-043: la detención que empezó con la falla (desde = fecha_falla anterior) se mueve con ella
    const resPeriodos = await client.query(
      `SELECT p.id, p.desde, p.hasta, (p.desde = i.fecha_falla) AS sigue_a_la_falla
       FROM intervencion_periodos_detencion p
       JOIN intervenciones i ON i.id = p.intervencion_id
       WHERE p.intervencion_id = $1
       ORDER BY p.id
       FOR UPDATE OF p`,
      [intervencionId]
    );
    periodosMovidos = resPeriodos.rows
      .filter((p) => p.sigue_a_la_falla === true)
      .map((p) => ({ id: Number(p.id), desde: new Date(p.desde).toISOString(), cerrado: p.hasta !== null }));
    const idsMovidos = periodosMovidos.map((p) => p.id);
    // La detención que se mueve no puede quedar con la hora nueva después de su "hasta"
    // ni superpuesta con otra detención de la intervención
    if (idsMovidos.length > 0) {
      const resMovidos = await client.query(
        `SELECT
           BOOL_AND(m.hasta IS NULL OR $1::timestamptz <= m.hasta) AS antes_del_hasta,
           BOOL_OR(EXISTS (
             SELECT 1 FROM intervencion_periodos_detencion o
             WHERE o.intervencion_id = m.intervencion_id
               AND NOT (o.id = ANY($2::bigint[]))
               AND tstzrange($1::timestamptz, COALESCE(m.hasta, 'infinity'::timestamptz))
                   && tstzrange(o.desde, COALESCE(o.hasta, 'infinity'::timestamptz))
           )) AS superpuesta
         FROM intervencion_periodos_detencion m
         WHERE m.id = ANY($2::bigint[])`,
        [fechaFalla, idsMovidos]
      );
      if (!resMovidos.rows[0]?.antes_del_hasta) {
        throw new ErrorNegocio(
          422,
          'FECHA_INCOHERENTE',
          'La hora de la falla no puede quedar después del fin de la parada que empezó con ella'
        );
      }
      if (resMovidos.rows[0]?.superpuesta) {
        throw new ErrorNegocio(
          422,
          'FECHA_INCOHERENTE',
          'Con esa hora, la parada que empezó con la falla se superpone con otra detención'
        );
      }
    }
    // Nunca después del inicio del trabajo ni del comienzo de otra detención
    const resOrden = await client.query(
      `SELECT (
         $1::timestamptz <= COALESCE(i.fecha_inicio, 'infinity'::timestamptz)
         AND $1::timestamptz <= COALESCE(
           (SELECT MIN(p.desde) FROM intervencion_periodos_detencion p
            WHERE p.intervencion_id = i.id AND NOT (p.id = ANY($3::bigint[]))),
           'infinity'::timestamptz
         )
       ) AS coherente
       FROM intervenciones i WHERE i.id = $2`,
      [fechaFalla, intervencionId, idsMovidos]
    );
    if (!resOrden.rows[0]?.coherente) {
      throw new ErrorNegocio(
        422,
        'FECHA_INCOHERENTE',
        'La hora de la falla no puede quedar después del inicio del trabajo ni del comienzo de una detención'
      );
    }
    if (fechaFallaAnterior === null || new Date(fechaFalla).getTime() !== new Date(fechaFallaAnterior).getTime()) {
      nuevaFechaFalla = fechaFalla;
      cambioFechaFalla = true;
    }
  }

  // 6. Sin cambios
  if (!cambioDescripcion && !cambioObservaciones && !cambioFechaFalla) {
    throw new ErrorNegocio(422, 'SIN_CAMBIOS', 'Los valores enviados no presentan cambios respecto de los actuales');
  }

  // 8. Mutación en base de datos
  await client.query(
    `UPDATE intervenciones
     SET descripcion = $1,
         observaciones = $2,
         fecha_falla = $4,
         actualizado_en = NOW()
     WHERE id = $3`,
    [nuevaDescripcion, nuevoObservaciones, intervencionId, nuevaFechaFalla]
  );

  // D-043: la parada que empezó con la falla pasa a la hora nueva, abierta o cerrada
  const moverPeriodos = cambioFechaFalla && periodosMovidos.length > 0;
  if (moverPeriodos) {
    await client.query('UPDATE intervencion_periodos_detencion SET desde = $1 WHERE id = ANY($2::bigint[])', [
      nuevaFechaFalla,
      periodosMovidos.map((p) => p.id),
    ]);
    if (periodosMovidos.some((p) => p.cerrado)) {
      await client.query(
        `UPDATE intervenciones
         SET tiempo_inactividad_minutos = (
           SELECT ROUND(EXTRACT(EPOCH FROM SUM(hasta - desde)) / 60)
           FROM intervencion_periodos_detencion
           WHERE intervencion_id = $1 AND hasta IS NOT NULL
         )
         WHERE id = $1`,
        [intervencionId]
      );
    }
  }

  // 7. Auditoría EDICION por campo modificado
  if (cambioDescripcion) {
    await registrarAuditoria(client, {
      intervencionId,
      tipoEvento: 'EDICION',
      campo: 'descripcion',
      valorAnterior: intervencion.descripcion,
      valorNuevo: nuevaDescripcion,
      motivo: 'Edición de datos de intervención',
      usuarioId: usuario.id,
    });
  }

  if (cambioObservaciones) {
    await registrarAuditoria(client, {
      intervencionId,
      tipoEvento: 'EDICION',
      campo: 'observaciones',
      valorAnterior: intervencion.observaciones,
      valorNuevo: nuevoObservaciones,
      motivo: 'Edición de datos de intervención',
      usuarioId: usuario.id,
    });
  }

  if (cambioFechaFalla) {
    await registrarAuditoria(client, {
      intervencionId,
      tipoEvento: 'CORRECCION_FECHA',
      campo: 'fecha_falla',
      valorAnterior: fechaFallaAnterior,
      valorNuevo: nuevaFechaFalla,
      motivo: 'Corrección de la hora de la falla',
      usuarioId: usuario.id,
    });
  }

  if (moverPeriodos) {
    for (const p of periodosMovidos) {
      await registrarAuditoria(client, {
        intervencionId,
        tipoEvento: 'CORRECCION_FECHA',
        campo: 'desde_detencion',
        valorAnterior: p.desde,
        valorNuevo: nuevaFechaFalla,
        motivo: `Corrección de la hora de la falla: el inicio de la parada #${p.id} la sigue`,
        usuarioId: usuario.id,
      });
    }
  }

  const resAct = await client.query(
    `SELECT i.id, i.descripcion, i.observaciones, i.estado, i.fecha_falla, i.actualizado_en
     FROM intervenciones i
     WHERE i.id = $1`,
    [intervencionId]
  );
  const row = resAct.rows[0];

  return {
    id: Number(row.id),
    descripcion: row.descripcion,
    observaciones: row.observaciones,
    estado: row.estado,
    fecha_falla: row.fecha_falla,
    actualizado_en: row.actualizado_en,
  };
}

const ACCIONES_ORDEN: Array<{
  accion: string;
  verificar: (db: pg.Pool | pg.PoolClient, intervencion: any, maquina: any, usuario: UsuarioVisibilidad) => Promise<any>;
}> = [
  { accion: 'TOMAR', verificar: (db, i, m, u) => verificarTomar(db, i, m, u) },
  { accion: 'ASIGNAR', verificar: (db, i, m, u) => verificarAsignar(db, i, m, u) },
  { accion: 'DESASIGNAR', verificar: (db, i, m, u) => verificarDesasignar(db, i, m, u) },
  { accion: 'INICIAR', verificar: (db, i, m, u) => verificarTransicion(db, 'INICIAR', i, m, u) },
  { accion: 'ESPERAR_REPUESTOS', verificar: (db, i, m, u) => verificarTransicion(db, 'ESPERAR_REPUESTOS', i, m, u) },
  { accion: 'REANUDAR', verificar: (db, i, m, u) => verificarTransicion(db, 'REANUDAR', i, m, u) },
  { accion: 'FINALIZAR', verificar: (db, i, m, u) => verificarTransicion(db, 'FINALIZAR', i, m, u) },
  { accion: 'RESOLVER_AHORA', verificar: (db, i, m, u) => verificarTransicion(db, 'RESOLVER_AHORA', i, m, u) },
  { accion: 'CANCELAR', verificar: (db, i, m, u) => verificarTransicion(db, 'CANCELAR', i, m, u) },
  { accion: 'REABRIR', verificar: (db, i, m, u) => verificarTransicion(db, 'REABRIR', i, m, u) },
  { accion: 'REGISTRAR_DETENCION', verificar: (db, i, m, u) => verificarRegistrarDetencion(db, i, m, u) },
  { accion: 'EDITAR', verificar: (db, i, m, u) => verificarEditar(db, i, m, u) },
  { accion: 'ELIMINAR', verificar: (db, i, m, u) => verificarEliminar(db, i, m, u) },
];

/**
 * 8. API-01 — Calcula las acciones disponibles para un usuario sobre una intervención.
 * Siempre en el orden canónico y sin repetidos:
 * TOMAR, ASIGNAR, DESASIGNAR, INICIAR, ESPERAR_REPUESTOS, REANUDAR, FINALIZAR, RESOLVER_AHORA, CANCELAR, REABRIR, REGISTRAR_DETENCION, EDITAR, ELIMINAR.
 * Sin reglas propias: evalúa cada una de las 13 acciones llamando a su función de verificación.
 */
export async function obtenerAccionesDisponibles(
  db: pg.Pool | pg.PoolClient,
  intervencion: {
    id: number;
    estado: string;
    creado_por_usuario_id: number;
    responsable_usuario_id: number | null;
    fecha_inicio: any;
    eliminado_en: any;
  },
  maquina: { id: number; sector_id: number },
  usuario: UsuarioVisibilidad,
  _tieneDetencionAbierta?: boolean
): Promise<string[]> {
  if (intervencion.eliminado_en !== null && intervencion.eliminado_en !== undefined) {
    return [];
  }

  const acciones: string[] = [];

  for (const item of ACCIONES_ORDEN) {
    try {
      await item.verificar(db, intervencion, maquina, usuario);
      acciones.push(item.accion);
    } catch (err) {
      if (err instanceof ErrorNegocio) {
        continue;
      }
      throw err;
    }
  }

  return acciones;
}
