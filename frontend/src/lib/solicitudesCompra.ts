/**
 * Etapa CO1: la solicitud de compra por mail (D-046).
 * Lógica pura, sin React ni Mantine.
 */
import type {
  BorradorSolicitud,
  CuerpoSolicitud,
  EstadoEnvioSolicitud,
  MotivoSinPedido,
  PedidoBase,
  SolicitudCompraItem,
  TipoPedido,
} from '../api/tipos';
import { formatFechaHora } from './formato';

// ---------------------------------------------------------------------------
// 4.3 Los pedidos en la intervención
// ---------------------------------------------------------------------------

export interface MarcaSolicitud {
  texto: string;
  /** Color de Mantine. */
  color: string;
}

/** Lo que se avisa del mail en el renglón del pedido: solo si no salió (CO4, 1.1). */
const AVISO_ENVIO: Record<EstadoEnvioSolicitud, { texto: string; color: string }> = {
  ENVIADO: { texto: '', color: 'dimmed' },
  PENDIENTE: { texto: ': el mail todavía no salió', color: 'yellow' },
  ERROR: { texto: ': no se pudo mandar el mail', color: 'red' },
};

/**
 * Lo que acompaña al estado de un pedido: "Req. 12" si ya se mandó. Con la función habilitada, uno
 * pendiente dice "Sin enviar", que va en lugar de su estado. Null en lo demás.
 */
export function marcaSolicitudPedido(
  pedido: Pick<PedidoBase, 'estado' | 'solicitud'>,
  habilitado: boolean
): MarcaSolicitud | null {
  if (pedido.solicitud) {
    const aviso = AVISO_ENVIO[pedido.solicitud.estado_envio];
    return { texto: `Req. ${pedido.solicitud.id}${aviso.texto}`, color: aviso.color };
  }
  if (habilitado && pedido.estado === 'PENDIENTE') {
    return { texto: 'Sin enviar', color: 'gray' };
  }
  return null;
}

/** El título de un pedido: con unidad si es del catálogo; un servicio lo dice. */
export function tituloPedido(
  p: Pick<PedidoBase, 'tipo' | 'repuesto' | 'descripcion' | 'cantidad'>,
  formatCantidad: (n: number) => string
): string {
  if (p.repuesto) {
    const texto = p.descripcion ? `${p.repuesto.nombre} - ${p.descripcion}` : p.repuesto.nombre;
    return `${texto} × ${formatCantidad(p.cantidad)} ${p.repuesto.unidad}`;
  }
  // CO6, 4.1: un servicio se pide casi siempre de a uno, y no hace falta decirlo
  if (p.tipo === 'SERVICIO') return `${p.descripcion ?? ''}${p.cantidad === 1 ? '' : ` × ${formatCantidad(p.cantidad)}`} (servicio)`;
  return `${p.descripcion ?? ''} × ${formatCantidad(p.cantidad)}`;
}

// ---------------------------------------------------------------------------
// 4.3 Las solicitudes de la intervención
// ---------------------------------------------------------------------------

export interface EstadoSolicitudTexto {
  texto: string;
  color: string;
  /** Si el texto va resaltado (en rojo, el error). */
  resaltado: boolean;
}

/** Cómo se muestra el envío de una solicitud. */
export function textoEnvioSolicitud(
  s: Pick<SolicitudCompraItem, 'estado_envio' | 'enviado_en' | 'cancelada'>
): EstadoSolicitudTexto {
  if (s.estado_envio === 'ENVIADO') {
    return { texto: s.enviado_en ? `Enviado el ${formatFechaHora(s.enviado_en)}` : 'Enviado', color: 'dimmed', resaltado: false };
  }
  // Cancelada antes de salir: el disparador ya no la manda, y no se ofrece reenviarla
  if (s.cancelada) {
    return { texto: 'No se mandó: se canceló antes de salir', color: 'dimmed', resaltado: false };
  }
  if (s.estado_envio === 'ERROR') {
    return { texto: 'No se pudo mandar', color: 'red', resaltado: true };
  }
  return { texto: 'Todavía no salió; se reintenta solo', color: 'dimmed', resaltado: false };
}

/**
 * CO4, 1.2: cuándo, a quién y por quién, una sola vez: "Enviado el 29/12/2026 10:00 a … por …".
 * Si todavía no salió, quién lo pidió y para quién es; que no salió se dice aparte.
 */
export function textoDatosEnvio(
  s: Pick<SolicitudCompraItem, 'estado_envio' | 'enviado_en' | 'cancelada' | 'destino' | 'creado_en'>,
  quien: string
): string {
  if (s.estado_envio === 'ENVIADO') return `${textoEnvioSolicitud(s).texto} a ${s.destino} por ${quien}`;
  return `${quien} · ${formatFechaHora(s.creado_en)} · a ${s.destino}`;
}

// ---------------------------------------------------------------------------
// 8.2 Reenviar sin duplicar
// ---------------------------------------------------------------------------

/** Lo que tiene que pasar desde el último envío para poder reenviarlo. Igual que en la API. */
export const ESPERA_REENVIO_MINUTOS = 15;

export type AccionReenvio =
  /** Nunca salió: "Intentar ahora", sin esperar ni confirmar. */
  | { tipo: 'INTENTAR' }
  /** Salió hace menos de 15 minutos: en lugar del botón, el texto, hasta `hasta` (ms). */
  | { tipo: 'ESPERAR'; texto: string; hasta: number }
  /** Salió hace 15 minutos o más: "Reenviar", con la confirmación. */
  | { tipo: 'REENVIAR'; confirmacion: string };

function hora(d: Date): string {
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function diaMes(d: Date): string {
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Qué se ofrece para volver a mandar un requerimiento. Null si no se puede (cancelado, sin permiso). */
export function accionReenvio(
  s: Pick<SolicitudCompraItem, 'estado_envio' | 'enviado_en' | 'destino' | 'puede_reenviar'>,
  ahora: number
): AccionReenvio | null {
  if (!s.puede_reenviar) return null;
  if (s.estado_envio !== 'ENVIADO' || !s.enviado_en) return { tipo: 'INTENTAR' };
  const enviado = new Date(s.enviado_en);
  const hasta = enviado.getTime() + ESPERA_REENVIO_MINUTOS * 60_000;
  if (ahora < hasta) return { tipo: 'ESPERAR', texto: `Podés reenviarlo desde las ${hora(new Date(hasta))}`, hasta };
  return {
    tipo: 'REENVIAR',
    confirmacion: `Ya se envió el ${diaMes(enviado)} a las ${hora(enviado)}. Antes de repetirlo, preguntales si les llegó o si está en el correo no deseado.`,
  };
}

/** Cuándo cambia la primera de las acciones que esperan (ms), para volver a dibujar la lista; o null. */
export function proximoCambioReenvio(acciones: Array<AccionReenvio | null>): number | null {
  const tiempos = acciones.flatMap((a) => (a?.tipo === 'ESPERAR' ? [a.hasta] : []));
  return tiempos.length > 0 ? Math.min(...tiempos) : null;
}

/** "3 renglones", "1 renglón". */
export function textoRenglones(n: number): string {
  return n === 1 ? '1 renglón' : `${n} renglones`;
}

/** El nombre del CSV que se baja, igual que el del adjunto. */
export function nombreArchivoSolicitud(id: number): string {
  return `requerimiento-${id}.csv`;
}

// ---------------------------------------------------------------------------
// 4.4 El diálogo "Pedir a compras"
// ---------------------------------------------------------------------------

/** Un previsto del borrador, con lo que el usuario cambió. */
export interface PrevistoEditado {
  cantidad: number | string;
  proveedorId: number | null;
}

/** La clave de un renglón del diálogo. */
export function claveRenglon(tipo: 'pedido' | 'previsto', id: number): string {
  return `${tipo}-${id}`;
}

/**
 * Los renglones marcados: todos, salvo los que el usuario desmarcó. Así un pedido que se
 * agrega con "Agregar renglón" aparece marcado.
 */
export function renglonesMarcados(
  borrador: BorradorSolicitud | null | undefined,
  desmarcados: ReadonlySet<string>
): { pedidos: BorradorSolicitud['pedidos']; previstos: BorradorSolicitud['previstos'] } {
  if (!borrador) return { pedidos: [], previstos: [] };
  return {
    pedidos: borrador.pedidos.filter((p) => !desmarcados.has(claveRenglon('pedido', p.id))),
    previstos: borrador.previstos.filter((p) => !desmarcados.has(claveRenglon('previsto', p.repuesto.id))),
  };
}

/** Cuántos renglones marcados no tienen código del sistema contable. */
export function renglonesSinCodigo(marcados: ReturnType<typeof renglonesMarcados>): number {
  return (
    marcados.pedidos.filter((p) => !p.codigo_externo).length +
    marcados.previstos.filter((p) => !p.repuesto.codigo_externo).length
  );
}

/** El aviso, que no frena el envío. Null si todos tienen código. */
export function textoSinCodigo(n: number): string | null {
  if (n <= 0) return null;
  if (n === 1) return '1 renglón no tiene código del sistema contable: administración lo va a tener que elegir a mano';
  return `${n} renglones no tienen código del sistema contable: administración los va a tener que elegir a mano`;
}

/** "Enviar requerimiento (3)" (8.1). */
export function textoBotonEnviar(n: number): string {
  return `Enviar requerimiento (${n})`;
}

/** La cantidad de un previsto: la editada o la del borrador. */
function cantidadPrevisto(original: number, editado: PrevistoEditado | undefined): number {
  if (!editado) return original;
  return Number(editado.cantidad);
}

/** Un previsto editado con una cantidad que no sirve: el id del repuesto. Null si están bien. */
export function previstoInvalido(
  marcados: ReturnType<typeof renglonesMarcados>,
  editados: ReadonlyMap<number, PrevistoEditado>
): number | null {
  for (const p of marcados.previstos) {
    const cantidad = cantidadPrevisto(p.cantidad, editados.get(p.repuesto.id));
    if (!Number.isFinite(cantidad) || cantidad <= 0) return p.repuesto.id;
  }
  return null;
}

/** El cuerpo de `POST /api/intervenciones/:id/solicitudes`. */
export function cuerpoSolicitud(
  marcados: ReturnType<typeof renglonesMarcados>,
  editados: ReadonlyMap<number, PrevistoEditado>,
  observacion: string
): CuerpoSolicitud {
  const obs = observacion.trim();
  return {
    pedido_ids: marcados.pedidos.map((p) => p.id),
    previstos: marcados.previstos.map((p) => {
      const editado = editados.get(p.repuesto.id);
      return {
        repuesto_id: p.repuesto.id,
        cantidad: cantidadPrevisto(p.cantidad, editado),
        proveedor_id: editado ? editado.proveedorId : p.proveedor?.id ?? null,
      };
    }),
    observacion: obs ? obs : null,
  };
}

// ---------------------------------------------------------------------------
// 4.5 La espera, una vez después de enviar
// ---------------------------------------------------------------------------

/** CO6, 4.1: "requerimiento de materiales", "de servicio" o "de materiales y servicios", por lo que tiene. */
export function nombreRequerimiento(tipos: readonly TipoPedido[]): string {
  const servicio = tipos.includes('SERVICIO');
  if (servicio && tipos.includes('MATERIAL')) return 'requerimiento de materiales y servicios';
  return servicio ? 'requerimiento de servicio' : 'requerimiento de materiales';
}

/** "Esperando: requerimiento de materiales N.º 12 (3 renglones)". `tipos`: los de sus renglones. */
export function observacionEsperaSolicitud(s: Pick<SolicitudCompraItem, 'id' | 'renglones'>, tipos: readonly TipoPedido[] = []): string {
  return `Esperando: ${nombreRequerimiento(tipos)} N.º ${s.id} (${textoRenglones(s.renglones)})`;
}

/** El aviso del requerimiento enviado: si el mail salió o quedó para después. */
export function textoSolicitudEnviada(s: { id: number; enviado_ahora: boolean }): { texto: string; color: string } {
  return s.enviado_ahora
    ? { texto: `Requerimiento N.º ${s.id} enviado a administración.`, color: 'green' }
    : { texto: `El requerimiento N.º ${s.id} quedó guardado, pero el mail todavía no salió: se reintenta solo.`, color: 'yellow' };
}

/**
 * El aviso de "Reenviar" o de "Intentar ahora" (8.2). `reenvio`: si ya había salido antes.
 */
export function textoReenvio(
  s: { id: number; enviado_ahora: boolean; estado_envio: EstadoEnvioSolicitud },
  reenvio = true
): { texto: string; color: string } {
  if (s.enviado_ahora) return { texto: `Requerimiento N.º ${s.id} ${reenvio ? 'reenviado' : 'enviado'}.`, color: 'green' };
  return {
    texto: `No se pudo ${reenvio ? 'reenviar' : 'enviar'} el requerimiento N.º ${s.id}. Probá de nuevo más tarde.`,
    color: 'red',
  };
}

// ---------------------------------------------------------------------------
// 1.7 y 1.8 Lo ya enviado
// ---------------------------------------------------------------------------

/** CO7 (D-054): la ruta de un requerimiento; el que es para stock no tiene intervención. */
export function rutaApiSolicitud(s: Pick<SolicitudCompraItem, 'id' | 'intervencion_id'>): string {
  return s.intervencion_id === null ? `/api/requerimientos/${s.id}` : `/api/intervenciones/${s.intervencion_id}/solicitudes/${s.id}`;
}

/** Lo mismo, de un pedido. Uno para stock siempre es de un requerimiento. */
export function rutaApiPedido(p: Pick<PedidoBase, 'id' | 'intervencion_id' | 'solicitud'>): string {
  return p.intervencion_id === null
    ? `/api/requerimientos/${p.solicitud?.id}/pedidos/${p.id}`
    : `/api/intervenciones/${p.intervencion_id}/pedidos/${p.id}`;
}

/** Un pedido ya mandado a compras: solo se editan la fecha esperada y la observación. */
export function pedidoYaSolicitado(p: Pick<PedidoBase, 'solicitud'> | null | undefined): boolean {
  return Boolean(p?.solicitud);
}

/** El aviso del diálogo de cancelar un pedido que administración ya recibió (8.1). */
export const AVISO_CANCELAR_SOLICITADO = 'Administración ya recibió este pedido. Avisales que no lo compren.';
export const AVISO_CANCELAR_SERVICIO = 'Administración ya recibió este pedido. Avisales que no contraten el servicio.';

// ---------------------------------------------------------------------------
// 8.3 Usos sin requerimiento
// ---------------------------------------------------------------------------

export const MOTIVOS_SIN_PEDIDO: Array<{ value: MotivoSinPedido; label: string }> = [
  { value: 'YA_DISPONIBLE', label: 'Mantenimiento ya lo tenía' },
  { value: 'COMPRA_URGENTE', label: 'Se compró de urgencia' },
  { value: 'OTRO', label: 'Otro' },
];

/** El texto del motivo, para la marca "Sin requerimiento". */
export function textoMotivoSinPedido(m: MotivoSinPedido): string {
  return MOTIVOS_SIN_PEDIDO.find((x) => x.value === m)?.label ?? m;
}

/**
 * Si el uso que se carga a mano tiene que decir por qué no tuvo requerimiento: con la función
 * habilitada y la intervención abierta. En una FINALIZADA, la corrección ya lleva su motivo.
 */
export function pideMotivoSinPedido(habilitado: boolean, estadoIntervencion: string): boolean {
  return habilitado && (estadoIntervencion === 'EN_PROCESO' || estadoIntervencion === 'EN_ESPERA_REPUESTOS');
}

/** CO7 (D-054): lo que lleva stock sale del depósito, y no se pregunta. Hasta elegir el repuesto, tampoco. */
export function pideMotivoDelRepuesto(pide: boolean, repuesto: { lleva_stock: boolean } | undefined): boolean {
  return pide && repuesto !== undefined && !repuesto.lleva_stock;
}

/** El error del motivo, o null: sin motivo, o con "Otro" sin observación. */
export function errorMotivoSinPedido(motivo: MotivoSinPedido | null, observacion: string): string | null {
  if (!motivo) return 'Elegí por qué se carga sin requerimiento.';
  if (motivo === 'OTRO' && !observacion.trim()) return 'Con "Otro", contá en la observación por qué.';
  return null;
}
