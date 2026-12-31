/**
 * Tipos de datos para la API del frontend
 */

export interface SectorUsuario {
  id: number;
  nombre: string;
}

export interface PerfilUsuario {
  id: number;
  nombre: string;
}

export type AlcancePermiso = 'PROPIAS' | 'SECTORES' | 'TODAS';

export interface Persona {
  id: number;
  legajo: string;
  nombre: string;
  apellido: string | null;
}

export interface SectorSimple {
  id: number;
  nombre: string;
}

export interface Usuario {
  id: number;
  legajo: string;
  nombre: string;
  apellido: string | null;
  email?: string | null;
  telefono_whatsapp?: string | null;
  perfil: PerfilUsuario;
  sectores: SectorUsuario[];
  permisos: Record<string, AlcancePermiso | string>;
  debe_cambiar_password: boolean;
  /** D1, 2.2 */
  preferencias: PreferenciasUsuario;
}

/** D1, 2: SISTEMA sigue lo que tenga elegido el dispositivo. */
export type TemaUsuario = 'CLARO' | 'OSCURO' | 'SISTEMA';

/** `preferencias` de `GET /api/auth/me`, y la respuesta de `PATCH /api/auth/preferencias`. */
export interface PreferenciasUsuario {
  modo_simple_celular: boolean;
  tema: TemaUsuario;
}

/** Respuesta de `PATCH /api/auth/email`. */
export interface EmailPropio {
  email: string | null;
}

export interface LoginResponse {
  token: string;
  debe_cambiar_password: boolean;
  usuario?: Usuario;
}

export interface CambiarPasswordResponse {
  mensaje: string;
  token?: string;
}

export interface ConfiguracionPublica {
  nombre_sistema: string;
  nombre_empresa: string | null;
  tiene_logo: boolean;
  actualizado_en?: string;
  /** MQ2: si se pueden subir archivos (si no, el front no muestra "Subir archivo"). */
  archivos_habilitados: boolean;
  /** CO1: hay email de compras y el correo está configurado (al recibir no se muestran el costo ni el comprobante). */
  compras_habilitado: boolean;
}

export type PrioridadNotificacion = 'ALTA' | 'NORMAL' | 'BAJA' | string;

export interface Notificacion {
  id: number;
  tipo_evento?: string;
  prioridad: PrioridadNotificacion;
  titulo: string;
  mensaje: string;
  intervencion_id: number | null;
  maquina_id?: number | null;
  /** AV1: el repuesto del aviso de stock bajo. */
  repuesto_id?: number | null;
  creada_en: string;
  leida: boolean;
  leida_en: string | null;
}

export interface ContadorNotificaciones {
  no_leidas: number;
  no_leidas_alta?: number;
}

export interface ListaResultado<T> {
  items: T[];
  total: number;
}

export interface Criticidad {
  id: number;
  codigo: string;
  nombre: string;
  orden: number;
  prioridad_alta: boolean;
  por_omision?: boolean;
  activo?: boolean;
  maquinas_activas?: number;
}

export interface TipoEquipo {
  id: number;
  codigo: string;
  nombre: string;
  orden?: number;
  por_omision?: boolean;
  activo?: boolean;
  maquinas_activas?: number;
}

export interface Planta {
  id: number;
  nombre: string;
  descripcion?: string | null;
  activo?: boolean;
  creado_en?: string;
  sectores_activos?: number;
}

export interface MaquinaLista {
  id: number;
  codigo: string | null;
  nombre: string;
  modelo: string | null;
  estado: string;
  estado_desde: string;
  ubicacion: string | null;
  observaciones: string | null;
  activo: boolean;
  creado_en: string;
  criticidad: Criticidad;
  tipo_equipo: TipoEquipo;
  sector: {
    id: number;
    nombre: string;
    planta: { id: number; nombre: string } | null;
  };
  intervenciones_abiertas: number;
}

export interface TiemposIntervencion {
  espera_minutos: number | null;
  espera_en_curso: boolean;
  duracion_bruta_minutos: number | null;
  duracion_neta_minutos: number | null;
  tiempo_total_minutos: number | null;
  trabajo_en_curso: boolean;
  inactividad_minutos: number;
  inactividad_en_curso: boolean;
}

export interface IntervencionLista {
  id: number;
  descripcion: string;
  estado: string;
  tipo: TipoIntervencion;
  plan: PlanResumen | null;
  ejecucion: string | null;
  fecha_creacion: string;
  fecha_inicio: string | null;
  fecha_finalizacion: string | null;
  tiempo_inactividad_minutos: number | null;
  detiene_maquina_actualmente: boolean;
  eliminada: boolean;
  eliminado_en: string | null;
  eliminado_por: Persona | null;
  motivo_eliminacion: string | null;
  maquina: {
    id: number;
    nombre: string;
    codigo: string | null;
    estado: string;
    sector: SectorSimple;
  };
  creado_por: Persona;
  responsable: Persona | null;
  tiempos: TiemposIntervencion;
}

export interface HistorialEstado {
  id: number;
  estado_anterior: string | null;
  estado_nuevo: string;
  observacion: string | null;
  /** CO6, 4.1: al empezar una espera, si lo único que faltaba era un servicio. */
  espera?: 'SERVICIO';
  cambiado_en: string;
  fecha_efectiva: string | null;
  cambiado_por: Persona;
}

export interface PeriodoDetencion {
  id: number;
  desde: string;
  hasta: string | null;
  esta_abierto: boolean;
  observacion: string | null;
  observacion_confirmacion: string | null;
  abierto_por: { id: number; nombre: string; apellido: string | null };
  confirmado_por: { id: number; nombre: string; apellido: string | null } | null;
}

export interface AuditoriaItem {
  id: number;
  tipo_evento: string;
  campo_modificado: string | null;
  valor_anterior: string | null;
  valor_nuevo: string | null;
  motivo: string | null;
  creado_en: string;
  realizado_por: Persona;
  responsable_anterior: Persona | null;
  responsable_nuevo: Persona | null;
}

export interface SectorLista {
  id: number;
  nombre: string;
  descripcion: string | null;
  activo: boolean;
  creado_en: string;
  planta: { id: number; nombre: string } | null;
  maquinas_activas?: number;
  usuarios_activos?: number;
}

export interface IntervencionDetalle {
  id: number;
  descripcion: string;
  estado: string;
  tipo: TipoIntervencion;
  plan: PlanResumen | null;
  ejecucion: string | null;
  observaciones: string | null;
  trabajo_realizado: string | null;
  fecha_creacion: string;
  /** D-043: la hora de la falla; null en las preventivas. */
  fecha_falla: string | null;
  fecha_inicio: string | null;
  fecha_finalizacion: string | null;
  tiempo_inactividad_minutos: number | null;
  acciones_disponibles: string[];
  tiempos: TiemposIntervencion;
  maquina: {
    id: number;
    nombre: string;
    codigo: string | null;
    estado: string;
    sector: SectorSimple;
  };
  creado_por: Persona;
  responsable: Persona | null;
  /** MQ1, 2.1: quién participó, sin montos ni horas. */
  participantes: ParticipantesIntervencion;
  historial_estados: HistorialEstado[];
  periodos_detencion: PeriodoDetencion[];
  auditoria: AuditoriaItem[];
}

/** MQ1, 2.1: el responsable y la mano de obra vigente; los externos, proveedores. */
export interface ParticipantesIntervencion {
  internos: Array<{ id: number; legajo: string; nombre: string; apellido: string | null }>;
  externos: Array<{ id: number; nombre: string }>;
}

/** MQ1, 1: `GET /api/maquinas/:id/documentos`, `POST` y `PATCH /api/documentos/:id`. */
export type TipoDocumento = 'MANUAL' | 'FOTO' | 'VIDEO' | 'INSTRUCTIVO' | 'PLANO' | 'OTRO';

export type OrigenDocumento = 'ENLACE' | 'ARCHIVO';

export interface DocumentoMaquina {
  id: number;
  maquina_id: number;
  titulo: string;
  tipo: TipoDocumento;
  /** Solo los ENLACE; un ARCHIVO se abre con GET /api/documentos/:id/descarga (MQ2). */
  url: string | null;
  notas: string | null;
  origen: OrigenDocumento;
  nombre_archivo: string | null;
  tipo_mime: string | null;
  tamano_bytes: number | null;
  creado_por: { id: number; nombre: string; apellido: string | null };
  creado_en: string;
  actualizado_en: string;
}

export interface CuerpoDocumento {
  titulo?: string;
  tipo?: TipoDocumento;
  url?: string;
  notas?: string | null;
}

/** MQ2: POST /api/maquinas/:id/documentos/subida */
export interface CuerpoSubidaDocumento {
  titulo: string;
  tipo: TipoDocumento;
  nombre_archivo: string;
  tipo_mime: string;
  tamano_bytes: number;
}

export interface SubidaDocumento {
  id: number;
  url_subida: string;
  expira_en: string;
}

/** MQ2: GET /api/documentos/:id/descarga */
export interface DescargaDocumento {
  url: string;
  expira_en: string;
}

/** MQ2: GET /api/configuracion/almacenamiento */
export interface UsoAlmacenamiento {
  habilitado: boolean;
  transporte: 'r2' | 'simulado' | null;
  archivos: number;
  bytes: number;
  limite_gratis_bytes: number;
}

/** FT1: una foto confirmada de GET /api/intervenciones/:id/fotos */
export interface FotoIntervencion {
  id: number;
  intervencion_id: number;
  nombre_archivo: string;
  tipo_mime: string;
  tamano_bytes: number;
  creado_por: { id: number; nombre: string; apellido: string | null };
  creado_en: string;
  puede_borrar: boolean;
  /** Firmada por 5 minutos */
  url: string;
  url_expira_en: string;
}

/** FT1: GET /api/intervenciones/:id/fotos */
export interface FotosIntervencion {
  fotos: FotoIntervencion[];
  puede_agregar: boolean;
  /** Cuántas más entran: las confirmadas y las que están subiendo cuentan. */
  restantes: number;
  maximo: number;
}

/** FT1: POST /api/intervenciones/:id/fotos/subida */
export interface CuerpoSubidaFoto {
  nombre_archivo: string;
  tipo_mime: string;
  tamano_bytes: number;
}

/** FT1: la respuesta del POST …/fotos/subida */
export interface SubidaFoto {
  id: number;
  url_subida: string;
  expira_en: string;
}

/** FT1: POST /api/intervenciones/:id/fotos/:fotoId/confirmar */
export type FotoConfirmada = Omit<FotoIntervencion, 'puede_borrar' | 'url' | 'url_expira_en'>;

export interface IntervencionCreada {
  id: number;
  estado: string;
  descripcion: string;
  observaciones: string | null;
  fecha_creacion: string;
  fecha_falla: string;
  detiene_maquina: boolean;
  periodo_detencion_id: number | null;
  maquina: {
    id: number;
    nombre: string;
    estado_actual: string;
    sector: SectorSimple;
  };
}

export interface TableroDetenidaAhora {
  maquina: {
    id: number;
    nombre: string;
    codigo: string | null;
    criticidad: {
      id: number;
      codigo: string;
      nombre: string;
      orden: number;
      prioridad_alta?: boolean;
    };
    sector: {
      id: number;
      nombre: string;
      planta: { id: number; nombre: string } | null;
    };
  };
  estado: string;
  detenida_desde: string;
  inactividad_en_curso_minutos: number;
  intervenciones_abiertas: number;
}

export interface TableroResumen {
  maquinas: {
    OPERATIVA: number;
    DETENIDA: number;
    EN_MANTENIMIENTO: number;
    FUERA_DE_SERVICIO: number;
    [key: string]: number;
  };
  intervenciones: {
    PENDIENTE: number;
    EN_PROCESO: number;
    EN_ESPERA_REPUESTOS: number;
    sin_asignar: number;
    mias_abiertas: number;
  };
  detenidas_ahora: TableroDetenidaAhora[];
}

export interface DetencionAbiertaMaquina {
  periodo: {
    id: number;
    desde: string;
    observacion: string | null;
    abierto_por_usuario_id: number | null;
    abierto_por_nombre: string | null;
  };
  intervencion: {
    id: number;
    descripcion: string;
    estado: string;
    responsable_usuario_id: number | null;
    responsable_nombre: string | null;
  };
}

export interface InactividadMaquina {
  maquina: {
    id: number;
    nombre: string;
    codigo: string | null;
    sector: {
      id: number;
      nombre: string;
    };
  };
  intervalo: {
    desde: string;
    hasta: string;
  };
  inactividad_minutos: number;
  por_tipo: {
    CORRECTIVO: number;
    PREVENTIVO: number;
  };
  fuera_de_servicio_descontado_minutos: number;
  periodos: {
    id: number;
    intervencion_id: number;
    tipo: string;
    desde: string;
    hasta: string | null;
    abierto: boolean;
  }[];
}

/* =====================================================================
 * Tipos para la API de administración (sección 6 - Etapa F4a)
 * ===================================================================== */

export interface SectorAdmin extends SectorLista {
  maquinas_activas: number;
  usuarios_activos: number;
}

export interface PlantaAdmin extends Planta {
  activo: boolean;
  sectores_activos: number;
}

export interface CriticidadAdmin extends Criticidad {
  por_omision: boolean;
  activo: boolean;
  maquinas_activas: number;
}

export interface TipoEquipoAdmin extends TipoEquipo {
  orden: number;
  por_omision: boolean;
  activo: boolean;
  maquinas_activas: number;
}

export interface PerfilDetalle {
  id: number;
  nombre: string;
  descripcion: string | null;
  activo: boolean;
  usuarios_activos: number;
  permisos: {
    codigo: string;
    nombre: string;
    alcance: AlcancePermiso | null;
  }[];
}

export interface PermisoCatalogo {
  id: number;
  codigo: string;
  nombre: string;
  descripcion: string | null;
  usa_alcance: boolean;
}

export interface UsuarioListaItem {
  id: number;
  legajo: string;
  nombre: string;
  apellido: string | null;
  email?: string | null;
  telefono_whatsapp?: string | null;
  activo: boolean;
  ultimo_acceso_en: string | null;
  debe_cambiar_password: boolean;
  perfil: PerfilUsuario;
  sectores: SectorUsuario[];
}

export interface ExcepcionPermisoDetalle {
  id: number;
  codigo: string;
  nombre: string;
  efecto: 'CONCEDER' | 'DENEGAR';
  alcance: AlcancePermiso | null;
  motivo: string;
  creado_en: string;
  usa_alcance: boolean;
  otorgado_por: {
    id: number;
    nombre: string;
    apellido: string | null;
  } | null;
}

export interface UsuarioDetalleAdmin {
  id: number;
  legajo: string;
  nombre: string;
  apellido: string | null;
  email?: string | null;
  telefono_whatsapp?: string | null;
  activo: boolean;
  ultimo_acceso_en: string | null;
  debe_cambiar_password: boolean;
  creado_en: string;
  actualizado_en: string | null;
  perfil: PerfilUsuario;
  sectores: SectorUsuario[];
  permisos: Record<string, AlcancePermiso | string>;
  excepciones: ExcepcionPermisoDetalle[];
  intervenciones_abiertas_como_responsable: number;
}

export interface UsuarioAuditoriaRegistro {
  id: number;
  accion: string;
  creado_en: string;
  realizado_por: {
    id: number;
    nombre: string;
    apellido: string | null;
  } | null;
  detalle: any;
}

export interface UsuarioAuditoriaResponse {
  total: number;
  registros: UsuarioAuditoriaRegistro[];
  referencias: {
    perfiles: Record<string, string>;
    sectores: Record<string, string>;
  };
}

// =============================================================================
// Avisos por email y WhatsApp (Etapa N1b)
// =============================================================================

export type ModoAviso = 'NUNCA' | 'SOLO_ALTA' | 'SIEMPRE';

export interface CanalAviso {
  canal: 'EMAIL' | 'WHATSAPP';
  activo: boolean;
  disponible: boolean;
  configurado: boolean;
  transporte: string | null;
  remitente: string | null;
  actualizado_en: string | null;
  actualizado_por: {
    id: number;
    nombre: string;
    apellido: string | null;
  } | null;
}

export interface ReglaAviso {
  tipo_evento: string;
  EMAIL: ModoAviso;
  WHATSAPP: ModoAviso;
}

export interface ConfiguracionAvisos {
  canales: CanalAviso[];
  reglas: ReglaAviso[];
  pendientes: number;
  /** AV1, 2: si la detención registrada después de reportar la falla también avisa la parada crítica. */
  critico_por_detencion_posterior: boolean;
}

export interface EnvioAviso {
  id: number;
  canal: string;
  estado: 'PENDIENTE' | 'ENVIADO' | 'ERROR' | 'DESCARTADO';
  intentos: number;
  ultimo_error: string | null;
  destino: string | null;
  creado_en: string;
  enviado_en: string | null;
  proximo_intento_en: string | null;
  notificacion: {
    id: number;
    tipo_evento: string;
    prioridad: 'ALTA' | 'NORMAL';
    titulo: string;
    intervencion_id: number | null;
  };
  usuario: {
    id: number;
    nombre: string;
    apellido: string | null;
  };
}

export interface EnviosAvisos {
  total: number;
  envios: EnvioAviso[];
}

// =============================================================================
// Reportes e Indicadores (Etapa F5)
// =============================================================================

export interface IndicadoresReporte {
  desde: string;
  hasta: string;
  maquinas: number;
  minutos_periodo: number;
  inactividad_minutos: number;
  inactividad_correctiva_minutos: number;
  inactividad_preventiva_minutos: number;
  disponibilidad: number | null;
  fallas: number;
  correctivas_finalizadas: number;
  preventivas_finalizadas: number;
  mttr_minutos: number | null;
  respuesta_promedio_minutos: number | null;
  mtbf_horas: number | null;
}

export interface InactividadMaquinaFila {
  maquina: {
    id: number;
    nombre: string;
    codigo: string;
    sector: {
      id: number;
      nombre: string;
    };
  };
  inactividad_minutos: number;
  por_tipo: {
    CORRECTIVO: number;
    PREVENTIVO: number;
  };
  intervenciones_con_detencion: number;
}

/** GR1, 1: el costo de un período de la evolución, con los mismos tipos que `/reportes/costos`. */
export interface CostoPeriodoEvolucion {
  repuestos: number;
  mano_obra: number;
  servicio_externo: number;
  transporte: number;
  otro: number;
  ajuste: number;
  total: number;
}

/** GR1, 1: un período de `GET /api/reportes/evolucion`. */
export interface PeriodoEvolucion {
  /** YYYY-MM-DD; el primero y el último, recortados a desde y hasta. */
  inicio: string;
  fin: string;
  fallas: number;
  correctivas_finalizadas: number;
  preventivas_finalizadas: number;
  inactividad_minutos: number;
  /** Fracción de 0 a 1, como en /indicadores; null sin máquinas. */
  disponibilidad: number | null;
  /** null sin COSTOS_VER. */
  costo: CostoPeriodoEvolucion | null;
}

/** GR1, 1: `GET /api/reportes/evolucion`. */
export interface EvolucionReporte {
  desde: string;
  hasta: string;
  agrupar: 'mes' | 'semana';
  periodos: PeriodoEvolucion[];
}

export interface TiemposAgrupadosFila {
  grupo: string;
  cantidad: number;
  espera_promedio_minutos: number | null;
  duracion_neta_promedio_minutos: number | null;
  duracion_bruta_promedio_minutos: number | null;
  duracion_neta_total_minutos: number | null;
  duracion_bruta_total_minutos?: number | null;
  ejecucion?: string | null;
  tipo?: { id: number; codigo: string; nombre: string } | null;
  sector?: { id: number; nombre: string } | null;
}

// =============================================================================
// Repuestos, Proveedores y Pedidos (Etapa R1)
// =============================================================================

export interface ProveedorOpcion {
  id: number;
  nombre: string;
}
export type ProveedorSimple = ProveedorOpcion;

export interface ProveedorRepuesto {
  id: number;
  nombre: string;
  activo: boolean;
}

export interface ProveedorItem {
  id: number;
  nombre: string;
  /** MQ1, 3: el código del proveedor en el sistema contable. */
  codigo_externo: string | null;
  contacto: string | null;
  telefono: string | null;
  email: string | null;
  notas: string | null;
  activo: boolean;
  repuestos_activos: number;
}
export type ProveedorFila = ProveedorItem;

/** MQ1, 3: `GET /api/proveedores/:id/ficha`. */
export interface FichaProveedorDatos {
  id: number;
  nombre: string;
  codigo_externo: string | null;
  contacto: string | null;
  telefono: string | null;
  email: string | null;
  notas: string | null;
  activo: boolean;
}

export type EstadoStockRepuesto = 'OK' | 'BAJO' | 'SIN_STOCK' | 'SIN_CONTROL';

export interface RepuestoListaItem {
  id: number;
  codigo: string | null;
  /** CO1, 3.2: el código del artículo en el sistema contable. */
  codigo_externo: string | null;
  nombre: string;
  unidad: string;
  lleva_stock: boolean;
  cantidad_disponible: number;
  stock_minimo: number | null;
  estado_stock: EstadoStockRepuesto;
  costo_unitario: number | null;
  proveedor: ProveedorRepuesto | null;
  ubicacion: string | null;
  activo: boolean;
}
export type RepuestoFila = RepuestoListaItem;

export interface RepuestoOpcion {
  id: number;
  codigo: string | null;
  nombre: string;
  unidad: string;
  lleva_stock: boolean;
  cantidad_disponible: number;
  costo_unitario: number | null;
}

export interface RepuestoDetalle {
  id: number;
  codigo: string | null;
  /** CO1, 3.2: el código del artículo en el sistema contable. */
  codigo_externo: string | null;
  nombre: string;
  unidad: string;
  lleva_stock: boolean;
  cantidad_disponible: number;
  stock_minimo: number | null;
  estado_stock: EstadoStockRepuesto;
  costo_unitario: number | null;
  proveedor: ProveedorRepuesto | null;
  ubicacion: string | null;
  activo: boolean;
  descripcion: string | null;
  creado_en: string;
  actualizado_en: string;
  pedidos_abiertos: number;
  consumos_vigentes: number;
}

export type TipoMovimientoStock = 'INGRESO' | 'EGRESO' | 'AJUSTE' | 'DEVOLUCION';

export interface MovimientoStockItem {
  id: number;
  tipo: TipoMovimientoStock;
  cantidad: number;
  delta: number | null;
  stock_resultante: number | null;
  costo_unitario: number | null;
  proveedor: ProveedorOpcion | null;
  comprobante: string | null;
  observacion: string | null;
  intervencion_id: number | null;
  realizado_por: { id: number; nombre: string; apellido: string | null } | null;
  realizado_en: string;
}

export interface RespuestaMovimientoManual {
  movimiento: MovimientoStockItem;
  repuesto: RepuestoDetalle;
}

export interface UsoRepuestoItem {
  consumo_id: number;
  intervencion: {
    id: number;
    estado: string;
  };
  maquina: {
    id: number;
    codigo: string | null;
    nombre: string;
  };
  cantidad: number;
  costo_unitario_aplicado: number | null;
  importe: number | null;
  registrado_en: string;
  anulado: boolean;
}

export interface CostoHistorialItem {
  id: number;
  costo_unitario: number;
  origen: string;
  registrado_por: { id: number; nombre: string; apellido: string | null } | null;
  registrado_en: string;
}

export interface ConsumoIntervencionItem {
  id: number;
  repuesto: {
    id: number;
    codigo: string | null;
    nombre: string;
    unidad: string;
  };
  cantidad: number;
  costo_unitario_aplicado: number | null;
  importe: number | null;
  observacion: string | null;
  registrado_por: { id: number; nombre: string; apellido: string | null } | null;
  registrado_en: string;
  movimiento_id: number | null;
  movio_stock: boolean;
  anulado: boolean;
  anulado_por: { id: number; nombre: string; apellido: string | null } | null;
  anulado_en: string | null;
  motivo_anulacion: string | null;
  /** CO1, 8.3: por qué se cargó sin requerimiento, o null. */
  motivo_sin_pedido: MotivoSinPedido | null;
  /** CO3 (D-048): su costo llega del sistema contable; costo_recibido, si ya llegó. */
  costo_por_recibir: boolean;
  costo_recibido: boolean;
  /** CO4 (D-050): sin su costo por repuesto, lo que se sabe por su requerimiento; o null. */
  costo_requerimiento: { id: number; estado: 'INCLUIDO' | 'SIN_IDENTIFICAR' } | null;
}

/** CO1, 8.3: por qué un uso se cargó a mano, sin requerimiento. */
export type MotivoSinPedido = 'YA_DISPONIBLE' | 'COMPRA_URGENTE' | 'OTRO';

export interface IntervencionRepuestosRespuesta {
  consumos: ConsumoIntervencionItem[];
  total_repuestos: number | null;
  recibidos: CostoRecibidoItem[];
  /** Los usos que esperan su costo del sistema contable. */
  costos_pendientes: number;
  ve_costos: boolean;
  puede_registrar: boolean;
  puede_anular: boolean;
}

export type EstadoPedidoRepuesto = 'PENDIENTE' | 'PEDIDO' | 'RECIBIDO' | 'CANCELADO';

/** CO1: un material (del catálogo o texto libre) o un servicio de un tercero. */
export type TipoPedido = 'MATERIAL' | 'SERVICIO';

export type EstadoEnvioSolicitud = 'PENDIENTE' | 'ENVIADO' | 'ERROR';

/** CO1, 3.3: la solicitud de compra en que se mandó un pedido. */
export interface SolicitudDePedido {
  id: number;
  estado_envio: EstadoEnvioSolicitud;
  enviado_en: string | null;
}

/** CO5 (D-051): quién hizo un servicio y sus horas. Cuándo es `recibido_en`. */
export interface Realizacion {
  /** `id` null: un nombre libre. Null si no se dijo (los realizados antes de la CO5). */
  por: ProveedorCompra | null;
  horas: number | null;
}

/** CO5: quién hizo un trabajo, del catálogo o con un nombre libre; nunca los dos. */
export interface QuienHizoCuerpo {
  realizado_por_id?: number;
  realizado_por_nombre?: string;
}

/** CO5: un trabajo ya hecho, de `servicios_realizados` (al pedir, al finalizar y al resolver ahora). */
export interface ServicioRealizadoCuerpo extends QuienHizoCuerpo {
  descripcion: string;
  /** YYYY-MM-DD; sin fecha, hoy. */
  fecha?: string;
  horas?: number;
  observacion?: string;
}

/** CO5 y CO6, 4: `POST /api/intervenciones/:id/pedidos/:pedidoId/horas`. Solo lo que cambia; con `horas` null, se quitan. */
export interface CuerpoHorasServicio extends QuienHizoCuerpo {
  horas?: number | null;
  /** YYYY-MM-DD. */
  fecha?: string;
  /** Con la intervención finalizada. */
  motivo?: string;
}

/** CO6 (D-053): quién hizo el trabajo de una intervención finalizada. */
export type Ejecucion = 'INTERNA' | 'EXTERNA' | 'MIXTA';

/** CO5: lo que suma la respuesta de finalizar y de resolver ahora si nació un requerimiento. */
export interface CierreIntervencionRespuesta {
  requerimiento?: { id: number; enviado_ahora: boolean };
}

/** Lo común a un pedido de la intervención y a uno de la lista general. */
export interface PedidoBase {
  id: number;
  /** CO7 (D-054): null si es para reponer stock. */
  intervencion_id: number | null;
  tipo: TipoPedido;
  repuesto: {
    id: number;
    codigo: string | null;
    nombre: string;
    unidad: string;
    lleva_stock: boolean;
  } | null;
  descripcion: string | null;
  cantidad: number;
  proveedor: ProveedorOpcion | null;
  estado: EstadoPedidoRepuesto;
  pedido_en: string | null;
  esperado_para: string | null;
  recibido_en: string | null;
  observacion: string | null;
  motivo_cancelacion: string | null;
  ingreso_stock: boolean;
  /** CO1: null si todavía no se mandó a compras. */
  solicitud: SolicitudDePedido | null;
  /** CO5: de un servicio realizado; null en lo demás. */
  realizacion: Realizacion | null;
  /** CO7 (D-054): solo en un pedido para stock, lo que ya llegó. */
  recepcion?: { recibida: number; resto_no_viene: boolean };
  creado_por: { id: number; nombre: string; apellido: string | null } | null;
  creado_en: string;
  actualizado_en: string;
}

/** Un pedido de `GET /api/intervenciones/:id/pedidos` y de sus acciones (PC1, 4). */
export interface PedidoIntervencionItem extends PedidoBase {
  /** El precio de la compra; null sin permiso de costos o si no se cargó. */
  costo_unitario: number | null;
  comprobante: string | null;
  /** El uso que se creó al recibirlo, si se usó. */
  consumo_id: number | null;
}

/** `POST /api/intervenciones/:id/pedidos/:pedidoId/recibir` (PC1, 4). */
export interface RecepcionPedidoRespuesta extends PedidoIntervencionItem {
  intervencion_estado: string;
  /** Cuántos pedidos de la intervención quedan pendientes o pedidos. */
  pedidos_abiertos: number;
}

export interface IntervencionPedidosRespuesta {
  pedidos: PedidoIntervencionItem[];
  puede_crear: boolean;
  puede_gestionar: boolean;
}

/** Un pedido de `GET /api/pedidos-repuesto`: no trae costo, comprobante ni uso. */
export interface PedidoRepuestoItem extends PedidoBase {
  /** Con la máquina y el sector, null si es para reponer stock (D-054). */
  intervencion: {
    id: number;
    estado: string;
    descripcion: string;
  } | null;
  maquina: {
    id: number;
    codigo: string | null;
    nombre: string;
  } | null;
  sector: {
    id: number;
    nombre: string;
  } | null;
}

// Cuerpos que manda el frontend (secciones 4 y 5 de la R1)

/** `POST /api/repuestos` y `PUT /api/repuestos/:id` (4.3). */
export interface CuerpoRepuesto {
  codigo?: string | null;
  /** CO1, 3.2. */
  codigo_externo?: string | null;
  nombre: string;
  unidad?: string;
  lleva_stock?: boolean;
  /** Solo en el alta. */
  stock_inicial?: number;
  stock_minimo?: number | null;
  costo_unitario?: number | null;
  proveedor_id?: number | null;
  ubicacion?: string | null;
  descripcion?: string | null;
  activo?: boolean;
}

/** `POST /api/repuestos/:id/movimientos` (4.4). */
export type CuerpoMovimiento =
  | {
      tipo: 'INGRESO';
      cantidad: number;
      costo_unitario?: number;
      proveedor_id?: number;
      comprobante?: string;
      observacion?: string;
    }
  | { tipo: 'EGRESO'; cantidad: number; observacion: string }
  | { tipo: 'AJUSTE'; cantidad_contada: number; observacion: string };

/** `POST /api/intervenciones/:id/repuestos` (5.1). */
export interface CuerpoConsumo {
  repuesto_id: number;
  cantidad: number;
  observacion?: string | null;
  /** Solo para un repuesto sin control de stock. */
  costo_unitario?: number;
  /** Obligatorio en una intervención finalizada. */
  motivo?: string;
  /** CO1, 8.3: obligatorio con la función habilitada y la intervención abierta. */
  motivo_sin_pedido?: MotivoSinPedido;
}

/** `POST /api/intervenciones/:id/pedidos` y `PATCH …/pedidos/:pedidoId` (5.2). */
export interface CuerpoPedido {
  /** CO1: solo en el alta; no se cambia. */
  tipo?: TipoPedido;
  repuesto_id?: number | null;
  descripcion?: string | null;
  cantidad: number;
  proveedor_id?: number | null;
  /** `YYYY-MM-DD`. */
  pedido_en?: string | null;
  /** `YYYY-MM-DD`. */
  esperado_para?: string | null;
  observacion?: string | null;
}

/** `POST /api/intervenciones/:id/pedidos/:pedidoId/recibir` (5.2). */
export interface CuerpoRecepcion extends QuienHizoCuerpo {
  recibido_en?: string;
  ingresar_stock?: boolean;
  costo_unitario?: number;
  comprobante?: string | null;
  /** PC1: solo en un pedido de texto libre, para usarlo. */
  repuesto_id?: number;
  /** PC1: usar lo recibido en esta intervención. */
  usar?: { cantidad: number };
  /** CO5: solo en un servicio, y su motivo si la intervención está finalizada. */
  horas?: number;
  motivo?: string;
}

/** Una compra de `GET /api/reportes/compras` (PC1, 5). */
export interface CompraFila {
  /** El día local del ingreso o de la recepción. */
  fecha: string;
  /** Con id nulo, uno del sistema contable que no está en Proveedores (CO3). */
  proveedor: ProveedorCompra | null;
  comprobante: string | null;
  repuesto: { id: number; codigo: string | null; nombre: string } | null;
  /** La de un pedido de texto libre. */
  descripcion: string | null;
  cantidad: number;
  unidad: string;
  /** null en una compra sin costo. */
  costo_unitario: number | null;
  importe: number | null;
  origen: {
    tipo: 'STOCK' | 'INTERVENCION';
    /** La intervención del pedido; null en un ingreso manual. */
    intervencion: { id: number; maquina: { id: number; codigo: string | null } } | null;
  };
}

export interface ProveedorCompra {
  id: number | null;
  nombre: string;
}

/** `GET /api/reportes/compras?desde=&hasta=&proveedor_id=` (PC1, 5). */
export interface ReporteComprasRespuesta {
  desde: string;
  hasta: string;
  total: number;
  compras: number;
  sin_costo: number;
  ingresos_sin_proveedor: number;
  /** De mayor a menor importe; proveedor null es "Sin proveedor". */
  por_proveedor: Array<{ proveedor: ProveedorCompra | null; compras: number; importe: number }>;
  filas: CompraFila[];
}

export interface ReporteRepuestosRespuesta {
  desde: string;
  hasta: string;
  ve_costos: boolean;
  consumos: number;
  intervenciones: number;
  importe_total: number | null;
  /** CO3 (D-048): los usos de la selección que esperan su costo del sistema contable. */
  costos_pendientes: number;
  por_repuesto: Array<{
    /** null: lo recibido del sistema contable que no está en Repuestos. */
    repuesto: {
      id: number;
      codigo: string | null;
      nombre: string;
      unidad: string;
    } | null;
    cantidad: number;
    consumos: number;
    intervenciones: number;
    importe: number | null;
  }>;
  por_maquina: Array<{
    maquina: {
      id: number;
      codigo: string | null;
      nombre: string;
    };
    sector: {
      id: number;
      nombre: string;
    };
    consumos: number;
    importe: number | null;
  }>;
}

// =============================================================================
// Costos de la intervención (Etapa C1)
// =============================================================================

export type TipoCosto = 'MANO_OBRA' | 'SERVICIO_EXTERNO' | 'TRANSPORTE' | 'OTRO' | 'AJUSTE';

/** Una persona dentro de una respuesta: sin legajo. */
export interface PersonaResumen {
  id: number;
  nombre: string;
  apellido: string | null;
}

/** Un renglón de `GET /api/intervenciones/:id/costos`, y la respuesta del `POST` y de la anulación. */
export interface RenglonCosto {
  id: number;
  tipo: TipoCosto;
  descripcion: string;
  /** `null` sin `COSTOS_VER`. */
  importe: number | null;
  /** `null` sin `COSTOS_VER`, o si no se cargó. */
  valor_hora: number | null;
  /** `null` si no es `MANO_OBRA`. */
  horas: number | null;
  persona: PersonaResumen | null;
  /** CO5: `id` null si es un nombre libre. */
  proveedor: ProveedorCompra | null;
  motivo: string | null;
  registrado_por: PersonaResumen | null;
  registrado_en: string;
  anulado: boolean;
  anulado_por: PersonaResumen | null;
  anulado_en: string | null;
  motivo_anulacion: string | null;
}

export interface ResumenCostos {
  repuestos: number;
  mano_obra: number;
  servicio_externo: number;
  transporte: number;
  otro: number;
  ajuste: number;
  total: number;
}

/** `GET /api/intervenciones/:id/costos`. */
export interface IntervencionCostosRespuesta {
  renglones: RenglonCosto[];
  /** `null` sin `COSTOS_VER`. */
  resumen: ResumenCostos | null;
  horas_mano_obra: number;
  /** CO3 (D-048): lo que llegó del sistema contable para esta intervención. */
  recibidos: CostoRecibidoItem[];
  /** Los usos que esperan su costo del sistema contable. */
  costos_pendientes: number;
  ve_costos: boolean;
  puede_registrar: boolean;
  puede_anular: boolean;
}

/** `GET /api/costos/personas`. */
export type PersonaCostoOpcion = Persona;

/** `GET /api/reportes/costos`. */
export interface ReporteCostosRespuesta {
  desde: string;
  hasta: string;
  total: number;
  intervenciones: number;
  /** CO3 (D-048): los usos de la selección que esperan su costo del sistema contable. */
  costos_pendientes: number;
  por_tipo: {
    repuestos: number;
    mano_obra: number;
    servicio_externo: number;
    transporte: number;
    otro: number;
    ajuste: number;
  };
  por_maquina: Array<{
    maquina: {
      id: number;
      codigo: string | null;
      nombre: string;
    };
    sector: {
      id: number;
      nombre: string;
    };
    repuestos: number;
    mano_obra: number;
    otros: number;
    total: number;
  }>;
  horas_por_persona: Array<{
    persona: PersonaResumen | null;
    /** CO5: `id` null si es un nombre libre. */
    proveedor: ProveedorCompra | null;
    horas: number;
    importe: number;
  }>;
}

/** `POST /api/intervenciones/:id/costos` (sección 4.3 de la C1). */
export type CuerpoCosto =
  | {
      tipo: 'MANO_OBRA';
      descripcion?: string;
      /** Interna: va `usuario_id`. Externa: va `proveedor_id`. Nunca los dos. */
      usuario_id?: number;
      proveedor_id?: number;
      horas: number;
      /** Con valor hora, la API calcula el importe: no va `importe`. */
      valor_hora?: number;
      importe?: number;
      /** Con la intervención finalizada. */
      motivo?: string;
    }
  | {
      tipo: 'SERVICIO_EXTERNO' | 'TRANSPORTE' | 'OTRO';
      descripcion: string;
      proveedor_id?: number;
      importe: number;
      motivo?: string;
    }
  | {
      tipo: 'AJUSTE';
      descripcion: string;
      importe: number;
      motivo: string;
    };

/** `POST /api/intervenciones/:id/costos/lote` (Etapa C1.2): de 1 a 5 renglones. */
export interface CuerpoLoteCostos {
  renglones: CuerpoCosto[];
}

/** Respuesta 201 del lote: cada renglón como el `POST` de uno, en el orden del pedido. */
export interface LoteCostosRespuesta {
  renglones: RenglonCosto[];
}

// ---------------------------------------------------------------------------
// Preventivos por calendario (Etapa PV1, D-021)
// ---------------------------------------------------------------------------

/** El tipo de una intervención, de `tipos_intervencion`. */
export type TipoIntervencion = 'CORRECTIVO' | 'PREVENTIVO';

/** El plan de una intervención preventiva, en la lista y el detalle. */
export interface PlanResumen {
  id: number;
  nombre: string;
}

export type FrecuenciaUnidad = 'DIAS' | 'SEMANAS' | 'MESES' | 'ANIOS';

/** El estado por fecha de una tarea; null si no vence por fecha (PV3). */
export type EstadoFechaTarea = 'VENCIDA' | 'PROXIMA' | 'AL_DIA';

/** `uso` de una tarea del plan y de un vencimiento: null si no vence por uso (PV3, 4.2). */
export interface UsoTareaPlan {
  medidor: { id: number; nombre: string; unidad: string; activo: boolean };
  cada: number;
  primera: number;
  anticipacion: number;
  lectura_actual: { valor: number; registrada_en: string } | null;
  /** El mayor valor registrado al hacer la tarea, o null. */
  ultimo: number | null;
  proximo: number;
  /** Negativo si está vencida; null sin lectura. */
  faltan: number | null;
  estado: 'VENCIDA' | 'PROXIMA' | 'AL_DIA' | 'SIN_LECTURA';
  /** HE1, 3: la fecha estimada, solo informativa; null en los casos de 1.2. */
  estimacion: EstimacionTarea | null;
}

/** HE1, 3: la fecha estimada de una tarea por uso, según el ritmo. */
export interface EstimacionTarea {
  fecha: string;
  fecha_aviso: string | null;
  /** Según el ritmo ya tendría que haber llegado, pero ninguna lectura lo confirma. */
  pasada: boolean;
  ritmo_por_dia: number;
  fuente: FuenteRitmo;
}

/** `uso` de una tarea en la intervención: null si la fila no tiene medidor (PV3, 4.4). */
export interface UsoTareaIntervencion {
  medidor: {
    id: number;
    nombre: string;
    unidad: string;
    activo: boolean;
    ultima_lectura: { valor: number; registrada_en: string } | null;
  };
  programado: number;
  /** El valor al hacer la tarea: null mientras no está hecha. */
  valor: number | null;
}

/** El estado de una tarea, calculado por la vista `v_plan_tareas_estado`. */
export type EstadoTareaPlan = 'INACTIVA' | 'EN_CURSO' | 'VENCIDA' | 'PROXIMA' | 'SIN_LECTURA' | 'AL_DIA';

/** Los estados que se piden en `GET /api/planes/vencimientos`. */
export type EstadoVencimiento = Exclude<EstadoTareaPlan, 'INACTIVA'>;

export interface RepuestoSugerido {
  id: number;
  codigo: string | null;
  nombre: string;
  unidad: string;
}

/** Un repuesto previsto de una tarea del plan. */
export interface RepuestoPrevistoPlan {
  repuesto: RepuestoSugerido;
  cantidad: number;
}

export type EstadoPrevisto = 'PREVISTO' | 'USADO' | 'NO_USADO';

/** Un repuesto previsto de una tarea en la intervención. */
export interface RepuestoPrevistoIntervencion {
  id: number;
  repuesto: RepuestoSugerido & {
    lleva_stock: boolean;
    /** null si el usuario no puede ver el stock. */
    cantidad_disponible: number | null;
  };
  cantidad_prevista: number;
  estado: EstadoPrevisto;
  /** El consumo que se registró al confirmar, o null. */
  consumo: { id: number; cantidad: number; anulado: boolean } | null;
}

export interface ProveedorSugerido {
  id: number;
  nombre: string;
}

export interface IntervencionEnCurso {
  id: number;
  estado: string;
}

export interface PlanMaquina {
  id: number;
  codigo: string | null;
  nombre: string;
  activo: boolean;
  sector: SectorSimple;
}

/** Una tarea del plan con su estado (sección 4.3). Las fechas, `YYYY-MM-DD`. */
export interface TareaPlan {
  id: number;
  orden: number;
  accion: string;
  detalle: string | null;
  /** Sin fecha (solo por uso), la frecuencia y las fechas van en null (PV3). */
  frecuencia_valor: number | null;
  frecuencia_unidad: FrecuenciaUnidad | null;
  primera_fecha: string | null;
  /** Los repuestos previstos, hasta 10 (D-022). */
  repuestos: RepuestoPrevistoPlan[];
  proveedor: ProveedorSugerido | null;
  activo: boolean;
  ultima_ejecucion: string | null;
  proxima_fecha: string | null;
  /** Negativo si está vencida. */
  dias: number | null;
  estado_fecha: EstadoFechaTarea | null;
  uso: UsoTareaPlan | null;
  estado: EstadoTareaPlan;
  intervencion_en_curso: IntervencionEnCurso | null;
}

/** Las últimas 20 intervenciones del plan, no eliminadas. */
export interface PlanIntervencion {
  id: number;
  estado: string;
  fecha_creacion: string;
  fecha_finalizacion: string | null;
  responsable: Persona | null;
}

/** `GET /api/planes/:id`, y la respuesta de los cambios del plan y de sus tareas. */
export interface PlanDetalle {
  id: number;
  nombre: string;
  descripcion: string | null;
  activo: boolean;
  anticipacion_dias: number;
  /** PV5: genera la intervención sola cuando una tarea vence o está por vencer. */
  generacion_automatica: boolean;
  hoy: string;
  maquina: PlanMaquina;
  responsable: Persona | null;
  creado_por: Persona;
  creado_en: string;
  actualizado_en: string;
  tareas: TareaPlan[];
  intervenciones: PlanIntervencion[];
}

/** Un elemento de `GET /api/planes`. */
export interface PlanLista {
  id: number;
  nombre: string;
  activo: boolean;
  anticipacion_dias: number;
  /** PV5: genera la intervención sola cuando una tarea vence o está por vencer. */
  generacion_automatica: boolean;
  maquina: PlanMaquina;
  responsable: Persona | null;
  tareas_activas: number;
  vencidas: number;
  proximas: number;
  en_curso: number;
  sin_lectura: number;
  /** La menor de sus tareas activas que no están en curso. */
  proxima_fecha: string | null;
}

/** Una tarea de `GET /api/planes/vencimientos`. */
export interface VencimientoTarea {
  tarea_id: number;
  accion: string;
  /** Sin fecha (solo por uso), la frecuencia y las fechas van en null (PV3). */
  frecuencia_valor: number | null;
  frecuencia_unidad: FrecuenciaUnidad | null;
  ultima_ejecucion: string | null;
  proxima_fecha: string | null;
  dias: number | null;
  estado_fecha: EstadoFechaTarea | null;
  uso: UsoTareaPlan | null;
  estado: EstadoVencimiento;
  intervencion_en_curso: IntervencionEnCurso | null;
  plan: PlanResumen;
  maquina: {
    id: number;
    codigo: string | null;
    nombre: string;
    criticidad: { nombre: string; prioridad_alta: boolean };
  };
  sector: SectorSimple;
  /** El responsable del plan. */
  responsable: Persona | null;
}

/** `GET /api/planes/vencimientos`, con `X-Total-Count`. */
export interface VencimientosRespuesta {
  hoy: string;
  /** Con los mismos filtros, salvo `estado`. */
  resumen: { vencidas: number; proximas: number; en_curso: number; sin_lectura: number; al_dia: number };
  tareas: VencimientoTarea[];
}

/** CAL1: hecha, pendiente o prevista (D-028); HE1, 5: estimada por uso. */
export type TipoEventoCalendario = 'HECHA' | 'PENDIENTE' | 'ESTIMADA' | 'PREVISTA';

/** Un evento de `GET /api/planes/calendario`. */
export interface EventoCalendario {
  fecha: string;
  tipo: TipoEventoCalendario;
  /** En las pendientes y las estimadas; en hechas y previstas, null. */
  estado: EstadoVencimiento | null;
  /** La pendiente venció por uso antes de su fecha: va en hoy. */
  vencida_por_uso: boolean;
  /** La tarea vence por fecha y por uso: puede tocar antes. */
  tambien_por_uso: boolean;
  tarea_id: number;
  accion: string;
  plan: PlanResumen;
  maquina: VencimientoTarea['maquina'];
  sector: SectorSimple;
  /** El responsable del plan. */
  responsable: Persona | null;
  /** En una hecha, la que la finalizó; en una pendiente EN_CURSO, la que está en curso. */
  intervencion: IntervencionEnCurso | null;
  /** HE1, 5: en las ESTIMADA; en los demás tipos, null. */
  estimacion: EstimacionTarea | null;
  /** HE1, 6: el uso de la tarea, como en el plan; null si no vence por uso. */
  uso: UsoTareaPlan | null;
}

/** Una tarea que vence solo por uso, sin fecha: va aparte del calendario. */
export interface TareaPorUso {
  tarea_id: number;
  accion: string;
  estado: EstadoVencimiento;
  uso: UsoTareaPlan;
  plan: PlanResumen;
  maquina: VencimientoTarea['maquina'];
  intervencion: IntervencionEnCurso | null;
}

/** `GET /api/planes/calendario?desde=…&hasta=…` (CAL1, 2.2). */
export interface CalendarioPreventivos {
  hoy: string;
  desde: string;
  hasta: string;
  /** Las tareas VENCIDA con los filtros, sin mirar el rango. */
  vencidas: number;
  eventos: EventoCalendario[];
  por_uso: TareaPorUso[];
}

/** `POST /api/planes/:id/generar` (201). */
export interface GeneracionRespuesta {
  intervencion: { id: number; estado: string; responsable: Persona | null };
  /** El plan tenía un responsable que ya no está habilitado: quedó sin asignar. */
  responsable_omitido: boolean;
  tareas: Array<{
    id: number;
    plan_tarea_id: number;
    orden: number;
    accion: string;
    /** null en una tarea solo por uso. */
    fecha_programada: string | null;
  }>;
}

/**
 * Una tarea de una intervención preventiva. El proveedor es la sugerencia de la tarea del
 * plan de hoy; los repuestos previstos se copiaron al generarla.
 */
export interface TareaIntervencion {
  id: number;
  plan_tarea_id: number;
  orden: number;
  accion: string;
  detalle: string | null;
  /** null en una tarea solo por uso. */
  fecha_programada: string | null;
  repuestos_previstos: RepuestoPrevistoIntervencion[];
  uso: UsoTareaIntervencion | null;
  proveedor: ProveedorSugerido | null;
  hecha: boolean;
  hecha_por: Persona | null;
  hecha_en: string | null;
  observacion: string | null;
}

/** `GET /api/intervenciones/:id/tareas`. Sin plan: sin tareas y `puede_marcar` en false. */
export interface IntervencionTareasRespuesta {
  tareas: TareaIntervencion[];
  resumen: { total: number; hechas: number; previstos_sin_confirmar: number };
  puede_marcar: boolean;
}

/** `PATCH /api/intervenciones/:id/tareas/:tareaId`: la tarea, con la próxima fecha de la del plan. */
export interface TareaIntervencionMarcada extends TareaIntervencion {
  /** null si la tarea del plan no vence por fecha. */
  proxima_fecha: string | null;
  /** La próxima por uso de la tarea del plan, o null. */
  proximo_uso: number | null;
}

// ---------------------------------------------------------------------------
// Medidores y lecturas (Etapa PV3, D-023)
// ---------------------------------------------------------------------------

/** La última lectura vigente de un medidor: la de mayor valor. */
export interface UltimaLecturaMedidor {
  id: number;
  valor: number;
  registrada_en: string;
  registrada_por: Persona;
}

/** HE1, 2: el período del uso declarado. */
export type PeriodoUso = 'DIA' | 'SEMANA' | 'MES';

/** HE1, 2: el uso declarado del medidor. */
export interface UsoEstimado {
  valor: number;
  periodo: PeriodoUso;
}

/** HE1, 1.1: de dónde sale el ritmo. */
export type FuenteRitmo = 'DECLARADO' | 'LECTURAS';

/** HE1, 2: el ritmo de uso del medidor, por día. */
export interface RitmoMedidor {
  por_dia: number;
  fuente: FuenteRitmo;
  declarado_por_dia: number | null;
  /** Las lecturas que entraron en la cuenta; null si no alcanzan. */
  lecturas: { usadas: number; desde: string; hasta: string } | null;
  /** Con los dos ritmos, un entero; si no, null. */
  desvio_pct: number | null;
}

/** Un elemento de `GET /api/medidores`. */
export interface MedidorLista {
  id: number;
  nombre: string;
  unidad: string;
  activo: boolean;
  maquina: PlanMaquina;
  ultima_lectura: UltimaLecturaMedidor | null;
  /** Las tareas activas que lo usan, de cualquier plan. */
  tareas_activas: number;
  /** LE1, 3.5: cada cuántos días se lee; null, sin control de atraso. */
  lectura_cada_dias: number | null;
  /** Desde la última lectura o, sin lecturas, desde el alta. */
  dias_sin_lectura: number;
  /** HE1, 4: atraso_por_dias || atraso_por_uso. */
  atrasado: boolean;
  /** HE1, 2: lo que declaró el usuario, o null. */
  uso_estimado: UsoEstimado | null;
  /** HE1, 2: el ritmo de uso, o null sin ninguno. */
  ritmo: RitmoMedidor | null;
  /** HE1, 2: la última lectura más el ritmo; null sin lectura o sin ritmo. */
  valor_estimado_hoy: number | null;
  /** HE1, 4: más días sin lectura que lectura_cada_dias. */
  atraso_por_dias: boolean;
  /** HE1, 4: por el ritmo, una tarea ya estaría para avisar o vencida. */
  atraso_por_uso: boolean;
  creado_en: string;
  actualizado_en: string;
}

/** `GET /api/medidores/:id`, y la respuesta del alta, la edición, la baja y el alta de nuevo. */
export interface MedidorDetalle extends MedidorLista {
  tareas: Array<{ id: number; accion: string; plan: { id: number; nombre: string; activo: boolean } }>;
}

// LE1, 3.1 y 3.2: la ronda de lecturas

/** Una tarea que usa el medidor, con su estado y su uso de v_plan_tareas_estado. */
export interface TareaRonda {
  tarea_id: number;
  accion: string;
  plan: { id: number; nombre: string };
  estado: EstadoTareaPlan;
  proximo_uso: number | null;
  /** Negativo si se pasó; null sin lecturas. */
  faltan_uso: number | null;
}

/** Un medidor de `GET /api/medidores/ronda`, en el orden de una recorrida. */
export interface MedidorRonda {
  id: number;
  nombre: string;
  unidad: string;
  lectura_cada_dias: number | null;
  maquina: { id: number; codigo: string | null; nombre: string };
  sector: { id: number; nombre: string };
  ultima: { valor: number; registrada_en: string } | null;
  dias_sin_lectura: number;
  /** HE1, 4: atraso_por_dias || atraso_por_uso. */
  atrasado: boolean;
  /** HE1, 2: lo que declaró el usuario, o null. */
  uso_estimado: UsoEstimado | null;
  /** HE1, 2: el ritmo de uso, o null sin ninguno. */
  ritmo: RitmoMedidor | null;
  /** HE1, 2: la última lectura más el ritmo; null sin lectura o sin ritmo. */
  valor_estimado_hoy: number | null;
  /** HE1, 4: más días sin lectura que lectura_cada_dias. */
  atraso_por_dias: boolean;
  /** HE1, 4: por el ritmo, una tarea ya estaría para avisar o vencida. */
  atraso_por_uso: boolean;
  tareas: TareaRonda[];
}

/** El cuerpo de `POST /api/medidores/ronda`. */
export interface CuerpoRonda {
  lecturas: Array<{ medidor_id: number; valor: number; observacion: string | null }>;
}

/** El resultado de una lectura de la ronda, en el orden en que se mandó. */
export type ResultadoLecturaRonda =
  | { medidor_id: number; ok: true; lectura_id: number; tareas: TareaRonda[] }
  | { medidor_id: number; ok: false; codigo: string; error: string };

/** La respuesta de `POST /api/medidores/ronda`. */
export interface RespuestaRonda {
  resultados: ResultadoLecturaRonda[];
  generadas: Array<{ plan_id: number; intervencion_id: number }>;
  avisos: number;
}

export type OrigenLectura = 'MANUAL' | 'TAREA';

/** Una lectura de `GET /api/medidores/:id/lecturas`, también la respuesta de cargarla y de anularla. */
export interface LecturaMedidor {
  id: number;
  valor: number;
  registrada_en: string;
  registrada_por: Persona;
  origen: OrigenLectura;
  /** La intervención de la tarea, con origen `TAREA`. */
  intervencion_id: number | null;
  observacion: string | null;
  anulada: boolean;
  anulada_en: string | null;
  anulada_por: Persona | null;
  motivo_anulacion: string | null;
}

// ---------------------------------------------------------------------------
// Cumplimiento de los preventivos en los reportes (Etapa R1, D-026)
// ---------------------------------------------------------------------------

export type AgrupacionPreventivos = 'sector' | 'maquina' | 'plan';

export interface ResumenCumplimientoPreventivos {
  hechas: number;
  a_tiempo: number;
  tarde: number;
  vencidas_sin_hacer: number;
  cumplimiento: number | null;
  atraso_promedio_dias: number | null;
}

export interface GrupoCumplimientoBase {
  hechas: number;
  a_tiempo: number;
  tarde: number;
  vencidas_sin_hacer: number;
  cumplimiento: number | null;
  atraso_promedio_dias: number | null;
}

export interface GrupoCumplimientoSector extends GrupoCumplimientoBase {
  sector: { id: number; nombre: string };
}

export interface GrupoCumplimientoMaquina extends GrupoCumplimientoBase {
  maquina: { id: number; codigo: string | null; nombre: string };
}

export interface GrupoCumplimientoPlan extends GrupoCumplimientoBase {
  plan: { id: number; nombre: string };
  maquina: { id: number; codigo: string | null; nombre: string };
}

export type GrupoCumplimientoPreventivos =
  | GrupoCumplimientoSector
  | GrupoCumplimientoMaquina
  | GrupoCumplimientoPlan;

/** `GET /api/reportes/preventivos`. */
export interface ReportePreventivosRespuesta<G = GrupoCumplimientoPreventivos> {
  resumen: ResumenCumplimientoPreventivos;
  grupos: G[];
}

// =============================================================================
// Tareas de rutina (Etapa RT1, D-033)
// =============================================================================

export type FrecuenciaRutina = 'DIARIA' | 'SEMANAL';
export type EstadoPeriodoRutina = 'HECHA' | 'NO_HECHA' | 'PENDIENTE';

/** La forma de una rutina en las respuestas (RT1, 2). */
export interface Rutina {
  id: number;
  descripcion: string;
  frecuencia: FrecuenciaRutina;
  incluye_sabado: boolean;
  activa: boolean;
  vigente_desde: string;
  baja_en: string | null;
  maquina: {
    id: number;
    codigo: string | null;
    nombre: string;
    sector: { id: number; nombre: string };
    planta: { id: number; nombre: string } | null;
  };
}

/** La marca de una rutina en `GET /api/rutinas/hoy`. */
export interface RegistroRutina {
  id: number;
  usuario: Persona;
  hecha_en: string;
  nota: string | null;
}

export interface RutinaHoy extends Rutina {
  periodo: string;
  registro: RegistroRutina | null;
}

/** `GET /api/rutinas/hoy`. */
export interface RespuestaRutinasHoy {
  hoy: string;
  sin_sectores: boolean;
  rutinas: RutinaHoy[];
}

/** `POST /api/rutinas/:id/hecha`. */
export interface RegistroRutinaCreado extends RegistroRutina {
  rutina_id: number;
  periodo: string;
}

/** Un período reciente de `GET /api/maquinas/:id/rutinas`. */
export interface PeriodoRecienteRutina {
  periodo: string;
  estado: EstadoPeriodoRutina;
}

/** Una rutina de `GET /api/maquinas/:id/rutinas`. */
export interface RutinaMaquina extends Rutina {
  ultima: { periodo: string; hecha_en: string; usuario: Persona } | null;
  recientes: PeriodoRecienteRutina[];
}

export interface ResumenRutinas {
  esperadas: number;
  hechas: number;
  no_hechas: number;
  pendientes: number;
  porcentaje: number | null;
}

/** Un período del reporte de rutinas. */
export interface PeriodoReporteRutina {
  periodo: string;
  estado: EstadoPeriodoRutina;
  usuario: Persona | null;
  hecha_en: string | null;
  nota: string | null;
}

export interface RutinaReporte extends Rutina {
  resumen: ResumenRutinas;
  periodos: PeriodoReporteRutina[];
}

/** `GET /api/reportes/rutinas`. */
export interface ReporteRutinas {
  desde: string;
  hasta: string;
  hoy: string;
  resumen: ResumenRutinas;
  rutinas: RutinaReporte[];
}

// CO1 — Solicitud de compra por mail (D-046)

/** `GET` y `PUT /api/configuracion/compras` (3.1). */
export interface ConfiguracionCompras {
  email: string | null;
  /** Si el correo del sistema está configurado: sin eso, la función queda apagada. */
  correo_configurado: boolean;
  /** CO2b: los que también pueden mandar los costos por mail, además de `email`. */
  remitentes: string[];
  /** CO2b: a dónde se mandan los costos. Es de solo lectura; sin configurar, nulo. */
  direccion_costos: string | null;
}

/** CO4 (D-050): lo que se sabe del costo de un requerimiento. Los importes, null sin COSTOS_VER. */
export interface CostoSolicitud {
  comprobantes: Array<{
    id: number;
    tipo: TipoComprobanteCosto;
    letra: string | null;
    punto_venta: number;
    numero: number;
    /** Todo lo de este requerimiento fue al stock. */
    al_stock: boolean;
    importe: number | null;
  }>;
  total: number | null;
  /** Los renglones que espera decidir una persona. */
  por_revisar: number;
}

/** Una solicitud de `GET /api/intervenciones/:id/solicitudes`. */
export interface SolicitudCompraItem {
  id: number;
  /** CO7 (D-054): null si es para reponer stock. */
  intervencion_id: number | null;
  estado_envio: EstadoEnvioSolicitud;
  intentos: number;
  enviado_en: string | null;
  /** El email de compras del último envío. */
  destino: string;
  observacion: string | null;
  renglones: number;
  /** La intervención está cancelada o eliminada, o todos sus pedidos están cancelados. */
  cancelada: boolean;
  puede_reenviar: boolean;
  creado_por: { id: number; nombre: string; apellido: string | null };
  creado_en: string;
  costo: CostoSolicitud;
}

// CO6 — La pantalla de Requerimientos (D-052)

export type FiltroRequerimientos = 'FALTA_LLEGAR' | 'FALTA_FACTURA' | 'ATRASADOS' | 'TODOS';
export type EstadoMaterial = 'ESPERANDO' | 'PARTE' | 'COMPLETO' | 'CANCELADO';

/** Una fila de `GET /api/requerimientos`. */
export interface RequerimientoItem {
  /** Null en un pedido de antes de activar el circuito: entonces viene `pedido_id`. */
  numero: number | null;
  pedido_id: number | null;
  creado_en: string;
  creado_por: { id: number; nombre: string; apellido: string | null } | null;
  /** Null si es para reponer stock (CO7, D-054). */
  intervencion: { id: number; estado: string; descripcion: string } | null;
  maquina: { id: number; codigo: string | null; nombre: string } | null;
  renglones: number;
  /** Los dos primeros. `unidad` null: no es del catálogo. */
  primeros: Array<{ tipo: TipoPedido; descripcion: string; cantidad: number; unidad: string | null }>;
  /** Sin contar los renglones cancelados. */
  material: { estado: EstadoMaterial; recibidos: number; total: number };
  atrasado: boolean;
  solicitud: SolicitudCompraItem | null;
}

export interface RequerimientosRespuesta {
  total: number;
  requerimientos: RequerimientoItem[];
  /** Los pedidos que todavía no se mandaron, por intervención. */
  sin_enviar: Array<{ intervencion_id: number; maquina: { codigo: string | null; nombre: string }; pedidos: number }>;
}

/** `GET /api/requerimientos/:id`. */
export interface RequerimientoDetalle extends RequerimientoItem {
  pedidos: PedidoIntervencionItem[];
}

// CO7 — Reponer stock (D-054)

/** De dónde sale una parte de "Próximos preventivos". */
export interface PreventivoReposicion {
  /** `VENCIDA`: todavía sin su intervención. `PROYECTADA`: del plan, como en el calendario. */
  tipo: 'ABIERTA' | 'VENCIDA' | 'PROYECTADA';
  /** YYYY-MM-DD; null en una abierta y en una vencida por uso. */
  fecha: string | null;
  estimada: boolean;
  cantidad: number;
  /** Solo en una abierta: lo previsto, y lo que ya se pidió para esa intervención. */
  previsto: number | null;
  pedido: number | null;
  /** La intervención, el plan y la máquina, null si la persona no puede ver ese sector. */
  intervencion_id: number | null;
  plan: { id: number; nombre: string } | null;
  maquina: { id: number; codigo: string | null; nombre: string } | null;
}

export interface ReposicionItem {
  repuesto: { id: number; codigo: string | null; nombre: string; unidad: string };
  proveedor: { id: number; nombre: string } | null;
  hay: number;
  minimo: number | null;
  ya_pedido: number;
  preventivos: number;
  va_a_quedar: number;
  /** Lo que se sugiere pedir; 0 si no hace falta. */
  pedir: number;
  bajo_minimo: boolean;
  justo_en_minimo: boolean;
  /** Hoy alcanza, pero va a quedar bajo el mínimo. */
  quedan_justos: boolean;
  /** Los planes por uso que lo necesitan y no tienen fecha estimada: no están sumados. */
  planes_sin_fecha: number;
  detalle: {
    pedidos: Array<{ requerimiento: number; pedido_id: number; pedido_en: string; falta: number }>;
    preventivos: PreventivoReposicion[];
  };
}

/** `GET /api/repuestos/reposicion?dias=`. */
export interface ReposicionRespuesta {
  dias: number;
  desde: string;
  hasta: string;
  repuestos: ReposicionItem[];
}

/** `POST /api/requerimientos`: para stock. */
export interface CuerpoRequerimientoStock {
  renglones: Array<{ repuesto_id: number; cantidad: number; proveedor_id: number | null }>;
  observacion?: string;
}

/** `POST /api/requerimientos/:id/pedidos/:pedidoId/recibir`. */
export interface CuerpoRecepcionStock {
  cantidad: number;
  /** Si llegó menos. */
  resto?: 'PENDIENTE' | 'NO_VIENE';
  /** Si llegó más de lo que faltaba. */
  confirmar_de_mas?: boolean;
  recibido_en?: string;
}

export interface SolicitudesIntervencionRespuesta {
  /** Hay email de compras y el correo está configurado. */
  habilitado: boolean;
  puede_solicitar: boolean;
  /** Solo si está habilitado. */
  email_compras: string | null;
  solicitudes: SolicitudCompraItem[];
}

/** `POST /api/intervenciones/:id/solicitudes` y `…/:sid/reenviar`. */
export interface SolicitudEnviadaRespuesta extends SolicitudCompraItem {
  /** Si el mail salió en este pedido. */
  enviado_ahora: boolean;
}

/** Un pedido sin enviar del borrador, con el código del sistema contable de su repuesto. */
export interface PedidoBorrador extends PedidoIntervencionItem {
  codigo_externo: string | null;
}

/** Lo que falta de los repuestos previstos de una preventiva. */
export interface PrevistoBorrador {
  repuesto: {
    id: number;
    codigo: string | null;
    codigo_externo: string | null;
    nombre: string;
    unidad: string;
    lleva_stock: boolean;
  };
  cantidad: number;
  proveedor: ProveedorOpcion | null;
}

/** `GET /api/intervenciones/:id/solicitudes/borrador` (3.5). */
export interface BorradorSolicitud {
  pedidos: PedidoBorrador[];
  previstos: PrevistoBorrador[];
}

/** `POST /api/intervenciones/:id/solicitudes` (3.6). */
export interface CuerpoSolicitud {
  pedido_ids: number[];
  previstos: Array<{ repuesto_id: number; cantidad: number; proveedor_id: number | null }>;
  observacion: string | null;
  /** CO5: los trabajos ya hechos, y el motivo si la intervención está finalizada. */
  servicios_realizados?: ServicioRealizadoCuerpo[];
  motivo?: string;
}

// ── Costos recibidos del sistema contable (CO2, D-047) ──────────────────────────────

export type TipoComprobanteCosto = 'FC' | 'ND' | 'NC' | 'RI';
export type EstadoImportacionCostos = 'IMPORTADA' | 'CON_ERRORES' | 'RECHAZADA';
export type OrigenImportacionCostos = 'ARCHIVO' | 'MAIL';

/** `POST /api/costos-recibidos/importaciones` (4.3); con `simular`, `id` es null y no se guardó nada. */
export interface ResultadoImportacionCostos {
  id: number | null;
  simulada: boolean;
  estado: EstadoImportacionCostos;
  nuevos: number;
  repetidos: number;
  distintos: number;
  con_error: number;
  /** Los renglones de los comprobantes nuevos. */
  renglones: number;
  /** De esos, los que no tienen una intervención válida. */
  sin_intervencion: number;
  /** CO3 (D-048): de los renglones nuevos, los que sumaron, los que quedaron por revisar y los del stock. */
  asignados: number;
  por_revisar: number;
  al_stock: number;
  /** La suma de costo_total de los nuevos, en pesos sin IVA. */
  total: number;
  /** CO4: lo nuevo que quedó asignado, por intervención; al final, con null, lo del stock. */
  por_intervencion: Array<{
    intervencion: { id: number; maquina: { codigo: string | null; nombre: string } } | null;
    importe: number;
  }>;
  /** CO4: los que ya estaban con otros datos: "la factura A 0003-00001542". */
  comprobantes_distintos: string[];
  errores: string[];
  advertencias: string[];
}

/** Un archivo de `GET /api/costos-recibidos/importaciones`. */
export interface ImportacionCostosItem {
  id: number;
  origen: OrigenImportacionCostos;
  nombre_archivo: string;
  remitente: string | null;
  estado: EstadoImportacionCostos;
  nuevos: number;
  repetidos: number;
  distintos: number;
  con_error: number;
  renglones: number;
  sin_intervencion: number;
  asignados: number;
  por_revisar: number;
  al_stock: number;
  total: number;
  creado_en: string;
  creado_por: { id: number; nombre: string; apellido: string } | null;
}

export interface ImportacionesCostosRespuesta {
  total: number;
  importaciones: ImportacionCostosItem[];
}

/** `GET /api/costos-recibidos/importaciones/:id`. */
export interface ImportacionCostosDetalle extends ImportacionCostosItem {
  huella: string;
  errores: string[];
  advertencias: string[];
}

export type EstadoIntervencionRenglon = 'VALIDA' | 'SIN_NUMERO' | 'NO_EXISTE' | 'ELIMINADA';

export interface RenglonComprobanteCosto {
  id: number;
  orden: number;
  /** El número como vino del sistema contable. */
  intervencion_numero: number | null;
  /** Solo si la intervención existe y no está eliminada. */
  intervencion_id: number | null;
  intervencion_estado: EstadoIntervencionRenglon;
  requerimiento: number | null;
  repuesto: { id: number; codigo: string | null; nombre: string } | null;
  articulo_codigo: string | null;
  descripcion: string;
  cantidad: number;
  costo_unitario: number;
  costo_total: number;
  /** CO3 (D-048): a dónde fue. */
  asignacion: AsignacionCosto;
}

export interface ComprobanteCostoItem {
  id: number;
  importacion_id: number;
  tipo: TipoComprobanteCosto;
  letra: string | null;
  punto_venta: number;
  numero: number;
  /** YYYY-MM-DD */
  fecha: string;
  proveedor: { id: number; nombre: string } | null;
  proveedor_codigo: string | null;
  proveedor_cuit: string | null;
  proveedor_nombre: string | null;
  total: number;
  /** Las intervenciones válidas de sus renglones. */
  intervenciones: number[];
  /** Si algún renglón no tiene una intervención válida. */
  sin_intervencion: boolean;
  renglones: RenglonComprobanteCosto[];
  creado_en: string;
}

/** `GET /api/costos-recibidos/comprobantes`. */
export interface ComprobantesCostoRespuesta {
  total: number;
  comprobantes: ComprobanteCostoItem[];
}

// ── Cada costo recibido, a su intervención (CO3, D-048) ─────────────────────────────

export type EstadoAsignacionCosto = 'ASIGNADO' | 'PENDIENTE' | 'STOCK' | 'DESCARTADO';
/** Por qué un renglón está por revisar. */
export type MotivoPendienteCosto =
  | 'SIN_PROCESAR'
  | 'SIN_INTERVENCION'
  | 'NO_COINCIDE'
  | 'FACTURA_Y_REMITO'
  | 'POSIBLE_REPETIDO'
  | 'ESPERA_FACTURA';
export type TipoGastoRecibido = 'REPUESTOS' | 'SERVICIO_EXTERNO' | 'TRANSPORTE' | 'OTRO';

/** Un renglón recibido, asignado a la intervención o por revisar para ella. Solo lo ASIGNADO suma. */
export interface CostoRecibidoItem {
  renglon_id: number;
  comprobante: {
    id: number;
    tipo: TipoComprobanteCosto;
    letra: string | null;
    punto_venta: number;
    numero: number;
    /** YYYY-MM-DD */
    fecha: string;
    proveedor: { id: number; nombre: string } | null;
    /** Como vino en el archivo. */
    proveedor_nombre: string | null;
  };
  descripcion: string;
  articulo_codigo: string | null;
  repuesto: { id: number; codigo: string | null; nombre: string } | null;
  cantidad: number;
  tipo_gasto: TipoGastoRecibido;
  estado: EstadoAsignacionCosto;
  motivo_pendiente: MotivoPendienteCosto | null;
  /** Lo decidió una persona. */
  manual: boolean;
  /** `null` sin `COSTOS_VER`. */
  importe: number | null;
}

/** A dónde fue un renglón recibido, en `GET /api/costos-recibidos/comprobantes`. */
export interface AsignacionCosto {
  estado: EstadoAsignacionCosto;
  motivo_pendiente: MotivoPendienteCosto | null;
  /** Solo con `NO_COINCIDE`: la que dice el renglón, y la de su requerimiento, null si es para stock. */
  no_coincide?: { intervencion: number; requerimiento: number; intervencion_requerimiento: number | null };
  /** CO7 (D-054): fue al stock y todavía no se sabe qué repuesto es. */
  falta_repuesto?: true;
  intervencion: { id: number; eliminada: boolean } | null;
  repuesto: { id: number; codigo: string | null; nombre: string; lleva_stock: boolean; codigo_externo: string | null } | null;
  tipo_gasto: TipoGastoRecibido;
  manual: boolean;
  /** El del descarte. */
  motivo: string | null;
  /** Quién lo decidió; null si es automático. */
  usuario: PersonaResumen | null;
  actualizado_en: string;
}

/** `GET /api/costos-recibidos/por-revisar`. */
export interface CostosPorRevisarRespuesta {
  cantidad: number;
  importe: number;
}

/** Por qué se sugiere una intervención. */
export type MotivoOpcionCosto = 'COMPROBANTE' | 'REQUERIMIENTO' | 'REPUESTO' | 'PROVEEDOR';

/** `GET /api/costos-recibidos/renglones/:id/opciones`. */
export interface OpcionesRenglonRespuesta {
  opciones: Array<{
    id: number;
    descripcion: string;
    estado: string;
    maquina: { id: number; codigo: string | null; nombre: string };
    motivos: MotivoOpcionCosto[];
    /** `null` sin `COSTOS_VER`. */
    total: number | null;
  }>;
  /** CO7 (D-054): solo si su requerimiento es para stock, con lo que pidió. */
  para_stock?: { requerimiento: number; repuestos: Array<{ id: number; codigo: string | null; nombre: string }> };
}

/** `PUT /api/costos-recibidos/renglones/:id/asignacion`. */
export type CuerpoDecisionCosto =
  | {
      decision: 'ASIGNAR';
      intervencion_id: number;
      tipo_gasto?: TipoGastoRecibido;
      repuesto_id?: number | null;
      guardar_codigo?: boolean;
    }
  /** CO7 (D-054): solo si su requerimiento es para stock. */
  | { decision: 'STOCK'; tipo_gasto: TipoGastoRecibido; repuesto_id: number | null; guardar_codigo?: boolean }
  | { decision: 'DESCARTAR'; motivo: string };

/** La del `PUT` y la del `DELETE`; con `simular`, no se guardó nada. */
export interface DecisionCostoRespuesta {
  renglon_id: number;
  simulada: boolean;
  asignacion: AsignacionCosto;
  /** Los totales, `null` sin `COSTOS_VER`. */
  intervenciones: Array<{ id: number; total_antes: number | null; total_despues: number | null }>;
}
