/**
 * Etapa CO6 (D-052): la pantalla de Requerimientos. Un pedido es un renglón de un requerimiento.
 * Lógica pura, sin React ni Mantine.
 */
import type { FiltroRequerimientos, RequerimientoItem } from '../api/tipos';
import { formatCantidad, formatMoneda, parsearId } from './formato';

// ---------------------------------------------------------------------------
// 1.2 Los filtros, en la dirección
// ---------------------------------------------------------------------------

export const FILTROS_REQUERIMIENTOS: ReadonlyArray<{ value: FiltroRequerimientos; label: string }> = [
  { value: 'FALTA_LLEGAR', label: 'Falta que llegue' },
  { value: 'FALTA_FACTURA', label: 'Falta la factura' },
  { value: 'ATRASADOS', label: 'Atrasados' },
  { value: 'TODOS', label: 'Todos' },
];

export interface FiltrosRequerimientos {
  filtro: FiltroRequerimientos;
  buscar: string;
  /** Desde 1. */
  pagina: number;
  /** CO7, 2.4: solo los que son para reponer stock. */
  paraStock?: true;
  /** El requerimiento abierto, o null en el listado. */
  abierto: number | null;
}

/** La dirección de siempre de "Pedidos" (`vista=pedidos`) es la de Requerimientos con el circuito. */
export function leerFiltrosRequerimientos(params: URLSearchParams): FiltrosRequerimientos {
  const filtro = FILTROS_REQUERIMIENTOS.find((f) => f.value === params.get('filtro'))?.value ?? 'FALTA_LLEGAR';
  return {
    filtro,
    buscar: (params.get('buscar') ?? '').trim().slice(0, 100),
    pagina: parsearId(params.get('pagina')) ?? 1,
    ...(params.get('stock') === '1' ? { paraStock: true as const } : {}),
    abierto: parsearId(params.get('req')),
  };
}

export function escribirFiltrosRequerimientos(f: FiltrosRequerimientos): URLSearchParams {
  const params = new URLSearchParams({ vista: 'pedidos' });
  if (f.filtro !== 'FALTA_LLEGAR') params.set('filtro', f.filtro);
  if (f.buscar.trim() !== '') params.set('buscar', f.buscar.trim());
  if (f.paraStock) params.set('stock', '1');
  if (f.pagina > 1) params.set('pagina', String(f.pagina));
  if (f.abierto !== null) params.set('req', String(f.abierto));
  return params;
}

/** La dirección de un requerimiento. */
export function rutaRequerimiento(numero: number): string {
  return `/repuestos?vista=pedidos&req=${numero}`;
}

export function paramsRequerimientos(f: FiltrosRequerimientos, tamano: number): Record<string, string | number> {
  const params: Record<string, string | number> = { filtro: f.filtro, limit: tamano, offset: (f.pagina - 1) * tamano };
  if (f.buscar.trim() !== '') params.q = f.buscar.trim();
  if (f.paraStock) params.para_stock = 'true';
  return params;
}

/** El listado vacío, según lo que se esté mirando. */
export function textoSinRequerimientos(f: Pick<FiltrosRequerimientos, 'filtro' | 'buscar' | 'paraStock'>): string {
  if (f.buscar.trim() !== '') return 'No hay requerimientos con esa búsqueda.';
  if (f.paraStock) return f.filtro === 'TODOS' ? 'Todavía no hay requerimientos para stock.' : 'No hay requerimientos para stock con ese filtro.';
  if (f.filtro === 'FALTA_LLEGAR') return 'No falta que llegue nada.';
  if (f.filtro === 'FALTA_FACTURA') return 'No falta ninguna factura.';
  return f.filtro === 'ATRASADOS' ? 'No hay requerimientos atrasados.' : 'Todavía no hay requerimientos.';
}

// ---------------------------------------------------------------------------
// 1.1 La fila
// ---------------------------------------------------------------------------

export interface EstadoFila {
  texto: string;
  /** Color de Mantine. */
  color: string;
}

/** Lo que se pidió: "Esperando", "Llegó una parte (2 de 5)", "Completo" o "Cancelado". */
export function estadoMaterial(m: RequerimientoItem['material']): EstadoFila {
  switch (m.estado) {
    case 'ESPERANDO':
      return { texto: 'Esperando', color: 'blue' };
    case 'PARTE':
      // CO7: para stock puede haber llegado una parte de un solo renglón
      return { texto: m.recibidos === 0 ? 'Llegó una parte' : `Llegó una parte (${m.recibidos} de ${m.total})`, color: 'yellow' };
    case 'COMPLETO':
      return { texto: 'Completo', color: 'green' };
    default:
      return { texto: 'Cancelado', color: 'gray' };
  }
}

export interface EstadoFactura extends EstadoFila {
  /** "$ 12.500,00"; null sin permiso para ver costos, o si no llegó. */
  importe: string | null;
  /** "1 por revisar", además de lo que llegó. */
  porRevisar: string | null;
}

/**
 * La factura, aparte del material (D-050). Null si no se espera ninguna: un pedido de antes del circuito,
 * un mail que no salió o un requerimiento cancelado.
 */
export function estadoFactura(r: Pick<RequerimientoItem, 'solicitud'>): EstadoFactura | null {
  const s = r.solicitud;
  if (!s) return null;
  const n = s.costo.por_revisar;
  if (s.costo.comprobantes.length > 0) {
    return {
      texto: 'Llegó',
      color: 'green',
      importe: s.costo.total === null ? null : formatMoneda(s.costo.total),
      porRevisar: n > 0 ? `${n} por revisar` : null,
    };
  }
  if (n > 0) return { texto: 'Por revisar', color: 'orange', importe: null, porRevisar: null };
  if (s.cancelada || s.estado_envio !== 'ENVIADO') return null;
  return { texto: 'Todavía no llegó', color: 'gray', importe: null, porRevisar: null };
}

/** Un renglón: "Rulemán 6204 × 4 unidad"; un servicio de a uno, solo su nombre. */
export function textoRenglon(p: RequerimientoItem['primeros'][number]): string {
  if (p.tipo === 'SERVICIO' && p.cantidad === 1) return p.descripcion;
  return `${p.descripcion} × ${formatCantidad(p.cantidad)}${p.unidad ? ` ${p.unidad}` : ''}`;
}

/** "y 3 más"; null si ya están todos. */
export function textoMasRenglones(r: Pick<RequerimientoItem, 'renglones' | 'primeros'>): string | null {
  const n = r.renglones - r.primeros.length;
  return n > 0 ? `y ${n} más` : null;
}

/** "PIN-01 · Pintadora 1". */
export function textoMaquina(m: { codigo: string | null; nombre: string }): string {
  return m.codigo ? `${m.codigo} · ${m.nombre}` : m.nombre;
}

/** 1.4: "3 pedidos sin enviar". */
export function textoSinEnviar(grupos: ReadonlyArray<{ pedidos: number }>): string | null {
  const n = grupos.reduce((suma, g) => suma + g.pedidos, 0);
  if (n === 0) return null;
  return n === 1 ? '1 pedido sin enviar' : `${n} pedidos sin enviar`;
}
