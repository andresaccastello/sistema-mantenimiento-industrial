/**
 * Etapa CO1: la solicitud de compra por mail (D-046).
 * Lógica pura, sin React ni Mantine.
 */
import type {
  BorradorSolicitud,
  CuerpoSolicitud,
  EstadoEnvioSolicitud,
  PedidoBase,
  SolicitudCompraItem,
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

/** El estado del envío, corto, para la marca del pedido. */
const ENVIO_CORTO: Record<EstadoEnvioSolicitud, { texto: string; color: string }> = {
  ENVIADO: { texto: 'enviada', color: 'teal' },
  PENDIENTE: { texto: 'sin salir', color: 'yellow' },
  ERROR: { texto: 'no se pudo mandar', color: 'red' },
};

/**
 * La marca de un pedido con compras habilitado: "Sin enviar" si está pendiente y no se mandó,
 * "Solicitud N.º 12 · enviada" si ya se mandó. Null en lo demás, y con compras apagado.
 */
export function marcaSolicitudPedido(
  pedido: Pick<PedidoBase, 'estado' | 'solicitud'>,
  habilitado: boolean
): MarcaSolicitud | null {
  if (pedido.solicitud) {
    const envio = ENVIO_CORTO[pedido.solicitud.estado_envio];
    return { texto: `Solicitud N.º ${pedido.solicitud.id} · ${envio.texto}`, color: envio.color };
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
  const texto = `${p.descripcion ?? ''} × ${formatCantidad(p.cantidad)}`;
  return p.tipo === 'SERVICIO' ? `${texto} (servicio)` : texto;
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
    return { texto: s.enviado_en ? `Enviada el ${formatFechaHora(s.enviado_en)}` : 'Enviada', color: 'dimmed', resaltado: false };
  }
  // Cancelada antes de salir: el disparador ya no la manda, y no se ofrece reenviarla
  if (s.cancelada) {
    return { texto: 'No se mandó: se canceló antes de salir', color: 'dimmed', resaltado: false };
  }
  if (s.estado_envio === 'ERROR') {
    return { texto: 'No se pudo mandar', color: 'red', resaltado: true };
  }
  return { texto: 'Todavía no salió; se reintenta sola', color: 'dimmed', resaltado: false };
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
  if (n === 1) return '1 renglón no tiene código del sistema contable: compras lo va a tener que elegir a mano';
  return `${n} renglones no tienen código del sistema contable: compras los va a tener que elegir a mano`;
}

/** "Enviar a compras (3)". */
export function textoBotonEnviar(n: number): string {
  return `Enviar a compras (${n})`;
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

/** "Esperando: solicitud de compra N.º 12 (3 renglones)". */
export function observacionEsperaSolicitud(s: Pick<SolicitudCompraItem, 'id' | 'renglones'>): string {
  return `Esperando: solicitud de compra N.º ${s.id} (${textoRenglones(s.renglones)})`;
}

/** El aviso de la recepción enviada: si el mail salió o quedó para después. */
export function textoSolicitudEnviada(s: { id: number; enviado_ahora: boolean }): { texto: string; color: string } {
  return s.enviado_ahora
    ? { texto: `Solicitud N.º ${s.id} enviada a compras.`, color: 'green' }
    : { texto: `La solicitud N.º ${s.id} quedó guardada, pero el mail todavía no salió: se reintenta sola.`, color: 'yellow' };
}

/** El aviso de un reenvío. */
export function textoReenvio(s: { id: number; enviado_ahora: boolean; estado_envio: EstadoEnvioSolicitud }): {
  texto: string;
  color: string;
} {
  if (s.enviado_ahora) return { texto: `Solicitud N.º ${s.id} reenviada.`, color: 'green' };
  return { texto: `No se pudo reenviar la solicitud N.º ${s.id}. Probá de nuevo más tarde.`, color: 'red' };
}

// ---------------------------------------------------------------------------
// 1.7 y 1.8 Lo ya enviado
// ---------------------------------------------------------------------------

/** Un pedido ya mandado a compras: solo se editan la fecha esperada y la observación. */
export function pedidoYaSolicitado(p: Pick<PedidoBase, 'solicitud'> | null | undefined): boolean {
  return Boolean(p?.solicitud);
}

/** El aviso del diálogo de cancelar un pedido que compras ya recibió. */
export const AVISO_CANCELAR_SOLICITADO = 'Compras ya recibió este pedido. Avisales que no lo compren.';
