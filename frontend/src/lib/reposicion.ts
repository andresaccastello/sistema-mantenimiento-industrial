/**
 * Etapa CO7 (D-054): la pestaña "Reposición" y los pedidos para stock. Las cuentas las hace la API.
 * Lógica pura, sin React ni Mantine.
 */
import type {
  CuerpoRecepcionStock,
  CuerpoRequerimientoStock,
  PedidoBase,
  PreventivoReposicion,
  ReposicionItem,
} from '../api/tipos';
import { formatCantidad, parsearId } from './formato';
import { validarCantidad } from './repuestos';

// ---------------------------------------------------------------------------
// 1.3 Los filtros, en la dirección
// ---------------------------------------------------------------------------

export type FiltroReposicion = 'PEDIR' | 'BAJO' | 'JUSTOS' | 'TODOS';

export const FILTROS_REPOSICION: ReadonlyArray<{ value: FiltroReposicion; label: string }> = [
  { value: 'PEDIR', label: 'Hay que pedir' },
  { value: 'BAJO', label: 'Bajo el mínimo' },
  { value: 'JUSTOS', label: 'Quedan justos' },
  { value: 'TODOS', label: 'Todos' },
];

export const DIAS_REPOSICION = [30, 60, 90] as const;
export type DiasReposicion = (typeof DIAS_REPOSICION)[number];

export interface FiltrosReposicion {
  filtro: FiltroReposicion;
  dias: DiasReposicion;
  buscar: string;
}

export function leerFiltrosReposicion(params: URLSearchParams): FiltrosReposicion {
  return {
    filtro: FILTROS_REPOSICION.find((f) => f.value === params.get('filtro'))?.value ?? 'PEDIR',
    dias: DIAS_REPOSICION.find((d) => d === parsearId(params.get('dias'))) ?? 30,
    buscar: (params.get('buscar') ?? '').slice(0, 100),
  };
}

export function escribirFiltrosReposicion(f: FiltrosReposicion): URLSearchParams {
  const params = new URLSearchParams({ vista: 'reposicion' });
  if (f.filtro !== 'PEDIR') params.set('filtro', f.filtro);
  if (f.dias !== 30) params.set('dias', String(f.dias));
  if (f.buscar.trim() !== '') params.set('buscar', f.buscar);
  return params;
}

const PASA: Record<FiltroReposicion, (r: ReposicionItem) => boolean> = {
  PEDIR: (r) => r.pedir > 0,
  BAJO: (r) => r.bajo_minimo,
  JUSTOS: (r) => r.quedan_justos,
  TODOS: () => true,
};

/** Sin mayúsculas ni acentos. */
const simple = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filtrarReposicion(lista: readonly ReposicionItem[], f: Pick<FiltrosReposicion, 'filtro' | 'buscar'>): ReposicionItem[] {
  const q = simple(f.buscar.trim());
  return lista.filter(
    (r) => PASA[f.filtro](r) && (q === '' || simple(`${r.repuesto.codigo ?? ''} ${r.repuesto.nombre} ${r.proveedor?.nombre ?? ''}`).includes(q))
  );
}

/** Por qué no hay filas. Con stock cargado y nada que pedir, es una buena noticia. */
export function textoSinReposicion(f: Pick<FiltrosReposicion, 'filtro' | 'buscar' | 'dias'>): string {
  if (f.buscar.trim() !== '') return 'Ningún repuesto con esa búsqueda.';
  if (f.filtro === 'BAJO') return 'Ningún repuesto está bajo el mínimo.';
  if (f.filtro === 'JUSTOS') return `Los preventivos de los próximos ${f.dias} días no dejan ningún repuesto bajo el mínimo.`;
  return 'No hay que pedir nada.';
}

// ---------------------------------------------------------------------------
// 1.1 y 1.3 La fila
// ---------------------------------------------------------------------------

export interface MarcaReposicion {
  texto: string;
  /** Color de Mantine. */
  color: string;
}

/** Una sola, la que más importa; null si está bien. */
export function marcaReposicion(r: Pick<ReposicionItem, 'bajo_minimo' | 'justo_en_minimo' | 'quedan_justos' | 'minimo'>): MarcaReposicion | null {
  if (r.bajo_minimo) return { texto: 'Bajo el mínimo', color: 'red' };
  if (r.quedan_justos) return { texto: r.minimo === null ? 'No alcanza para los preventivos' : 'Queda justo por los preventivos', color: 'yellow' };
  return r.justo_en_minimo ? { texto: 'Justo en el mínimo', color: 'blue' } : null;
}

export const textoMinimo = (minimo: number | null) => (minimo === null ? 'Sin mínimo' : formatCantidad(minimo));

const maquinaDe = (p: PreventivoReposicion) => (p.maquina ? ` · ${p.maquina.codigo ? `${p.maquina.codigo} · ` : ''}${p.maquina.nombre}` : '');

/** De dónde sale cada unidad. `enlace` es lo que lleva a la intervención o al plan; null si no se puede ver. */
export function textoPreventivo(p: PreventivoReposicion): { enlace: { a: string; texto: string } | null; texto: string } {
  if (p.tipo === 'ABIERTA') {
    const pedido = p.pedido ? ` (previsto ${formatCantidad(p.previsto)}, ya pedido para ella ${formatCantidad(p.pedido)})` : '';
    if (p.intervencion_id === null) return { enlace: null, texto: `Una intervención abierta de otro sector${pedido}` };
    return { enlace: { a: `/intervenciones/${p.intervencion_id}`, texto: `Intervención N.º ${p.intervencion_id}` }, texto: `${maquinaDe(p)}${pedido}` };
  }
  const cuando =
    p.tipo === 'VENCIDA'
      ? p.fecha
        ? `vencido el ${textoFecha(p.fecha)}`
        : 'vencido por uso'
      : `${p.estimada ? 'fecha estimada, ' : ''}${textoFecha(p.fecha!)}`;
  if (!p.plan) return { enlace: null, texto: `Un plan de otro sector · ${cuando}` };
  return { enlace: { a: `/preventivos/planes/${p.plan.id}`, texto: p.plan.nombre }, texto: `${maquinaDe(p)} · ${cuando}` };
}

/** "05/01/2027", desde YYYY-MM-DD, sin pasar por la zona horaria. */
export const textoFecha = (f: string) => f.split('-').reverse().join('/');

/** 1.2: los planes por uso que todavía no tienen una fecha estimada; null si no hay. */
export function textoPlanesSinFecha(n: number): string | null {
  if (n <= 0) return null;
  return n === 1
    ? 'Hay 1 plan por uso que lo necesita y todavía no tiene una fecha estimada: no está sumado.'
    : `Hay ${n} planes por uso que lo necesitan y todavía no tienen una fecha estimada: no están sumados.`;
}

// ---------------------------------------------------------------------------
// 1.4 Pedir lo marcado
// ---------------------------------------------------------------------------

export interface RenglonParaPedir {
  repuestoId: number;
  cantidad: string | number;
  proveedorId: number | null;
}

/** Lo que se propone: la cantidad sugerida, o vacía si no se sugiere nada, y el proveedor de la ficha. */
export function renglonInicial(r: ReposicionItem): RenglonParaPedir {
  return { repuestoId: r.repuesto.id, cantidad: r.pedir > 0 ? r.pedir : '', proveedorId: r.proveedor?.id ?? null };
}

/** Un número de los campos: con coma o con punto. */
const aNumero = (v: string | number) => (typeof v === 'number' ? v : Number(v.trim().replace(',', '.')));

/** Los errores de cantidad, por repuesto; vacío si está todo bien. */
export function erroresParaPedir(renglones: readonly RenglonParaPedir[]): Map<number, string> {
  const errores = new Map<number, string>();
  for (const r of renglones) {
    const error = validarCantidad(r.cantidad);
    if (error) errores.set(r.repuestoId, error);
  }
  return errores;
}

export function cuerpoRequerimientoStock(renglones: readonly RenglonParaPedir[], observacion: string): CuerpoRequerimientoStock {
  const obs = observacion.trim();
  return {
    renglones: renglones.map((r) => ({ repuesto_id: r.repuestoId, cantidad: aNumero(r.cantidad), proveedor_id: r.proveedorId })),
    ...(obs !== '' ? { observacion: obs } : {}),
  };
}

export const textoPedirMarcado = (n: number) => (n === 0 ? 'Pedir lo marcado' : `Pedir lo marcado (${n})`);

// ---------------------------------------------------------------------------
// 3 Recibir
// ---------------------------------------------------------------------------

/** Lo que todavía no llegó de un pedido para stock. */
export function faltaRecibir(p: Pick<PedidoBase, 'cantidad' | 'recepcion'>): number {
  return Math.max(0, Math.round((p.cantidad - (p.recepcion?.recibida ?? 0)) * 1000) / 1000);
}

/** "Llegaron 4 de 10", o con "el resto no viene"; null si no llegó nada o llegó todo de una vez. */
export function textoRecibido(p: Pick<PedidoBase, 'cantidad' | 'recepcion'>): string | null {
  const r = p.recepcion;
  if (!r || r.recibida === 0 || r.recibida === p.cantidad) return null;
  const base = `${r.recibida === 1 ? 'Llegó' : 'Llegaron'} ${formatCantidad(r.recibida)} de ${formatCantidad(p.cantidad)}`;
  return r.resto_no_viene ? `${base}: el resto no viene` : base;
}

export type CasoRecepcion = 'JUSTO' | 'MENOS' | 'MAS';

/** Lo cargado contra lo que falta; null si todavía no es una cantidad válida. */
export function casoRecepcion(cantidad: string | number, falta: number): CasoRecepcion | null {
  if (validarCantidad(cantidad) !== null) return null;
  const n = aNumero(cantidad);
  return n === falta ? 'JUSTO' : n < falta ? 'MENOS' : 'MAS';
}

export function cuerpoRecepcionStock(
  b: { cantidad: string | number; resto: 'PENDIENTE' | 'NO_VIENE'; recibidoEn?: string },
  falta: number
): CuerpoRecepcionStock {
  const caso = casoRecepcion(b.cantidad, falta);
  return {
    cantidad: aNumero(b.cantidad),
    ...(caso === 'MENOS' ? { resto: b.resto } : {}),
    ...(caso === 'MAS' ? { confirmar_de_mas: true } : {}),
    ...(b.recibidoEn ? { recibido_en: b.recibidoEn } : {}),
  };
}
