/**
 * Etapa CO2 (D-047): los textos y la lógica de la pestaña "Costos recibidos", sin React.
 */
import type {
  ComprobanteCostoItem,
  EstadoImportacionCostos,
  OrigenImportacionCostos,
  RenglonComprobanteCosto,
  ResultadoImportacionCostos,
  TipoComprobanteCosto,
} from '../api/tipos';
import { parsearId } from './formato';

export const TIPOS_COMPROBANTE_COSTO: TipoComprobanteCosto[] = ['FC', 'NC', 'ND', 'RI'];

const NOMBRE_TIPO: Record<TipoComprobanteCosto, string> = {
  FC: 'Factura',
  NC: 'Nota de crédito',
  ND: 'Nota de débito',
  RI: 'Remito interno',
};

/** 5.3: "Factura", "Nota de crédito", "Nota de débito" o "Remito interno". */
export function textoTipoComprobante(tipo: TipoComprobanteCosto): string {
  return NOMBRE_TIPO[tipo] ?? tipo;
}

/** 5.3: "A 0003-00001542"; sin letra, "0000-00000215". */
export function numeroComprobante(c: Pick<ComprobanteCostoItem, 'letra' | 'punto_venta' | 'numero'>): string {
  const numero = `${String(c.punto_venta).padStart(4, '0')}-${String(c.numero).padStart(8, '0')}`;
  return c.letra ? `${c.letra} ${numero}` : numero;
}

/** 5.3: en un remito interno, "Depósito"; si no, el proveedor del sistema o el nombre que vino. */
export function textoProveedorComprobante(
  c: Pick<ComprobanteCostoItem, 'tipo' | 'proveedor' | 'proveedor_nombre' | 'proveedor_codigo'>
): string {
  if (c.tipo === 'RI') return 'Depósito';
  return c.proveedor?.nombre ?? c.proveedor_nombre ?? c.proveedor_codigo ?? '—';
}

/**
 * 5.3: la intervención de un renglón. Con una válida, "N.º 57"; si vino un número que no existe,
 * "N.º 999: no existe"; sin intervención válida (vacía o eliminada), "Sin intervención".
 */
export function textoIntervencionRenglon(
  r: Pick<RenglonComprobanteCosto, 'intervencion_estado' | 'intervencion_id' | 'intervencion_numero'>
): string {
  if (r.intervencion_estado === 'VALIDA' && r.intervencion_id !== null) return `N.º ${r.intervencion_id}`;
  if (r.intervencion_estado === 'NO_EXISTE' && r.intervencion_numero !== null) return `N.º ${r.intervencion_numero}: no existe`;
  return 'Sin intervención';
}

/** 5.2: cómo llegó el archivo. */
export function textoOrigenImportacion(origen: OrigenImportacionCostos, remitente: string | null): string {
  if (origen === 'MAIL') return remitente ? `Por mail, de ${remitente}` : 'Por mail';
  return 'Subido desde la pantalla';
}

export interface InfoEstadoImportacion {
  etiqueta: string;
  color: string;
}

/** En la vista previa todavía no se importó nada: sin errores dice "Sin errores", no "Importado". */
export function infoEstadoImportacion(estado: EstadoImportacionCostos, previa = false): InfoEstadoImportacion {
  if (estado === 'RECHAZADA') return { etiqueta: 'Rechazado', color: 'red' };
  if (estado === 'CON_ERRORES') return { etiqueta: 'Con errores', color: 'yellow' };
  return { etiqueta: previa ? 'Sin errores' : 'Importado', color: 'green' };
}

/** 5.2: con errores (o rechazado), el aviso de la última importación va en amarillo. */
export function importacionConErrores(estado: EstadoImportacionCostos): boolean {
  return estado !== 'IMPORTADA';
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** "4 nuevos, 1 repetido, 1 con datos distintos y 3 con errores": los nuevos siempre, el resto si hay. */
export function resumenImportacion(
  r: Pick<ResultadoImportacionCostos, 'estado' | 'nuevos' | 'repetidos' | 'distintos' | 'con_error'>
): string {
  if (r.estado === 'RECHAZADA') return 'Rechazado: no entró nada';
  const partes = [plural(r.nuevos, 'nuevo', 'nuevos')];
  if (r.repetidos > 0) partes.push(plural(r.repetidos, 'repetido', 'repetidos'));
  if (r.distintos > 0) partes.push(`${r.distintos} con datos distintos`);
  if (r.con_error > 0) partes.push(`${r.con_error} con ${r.con_error === 1 ? 'error' : 'errores'}`);
  return partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`;
}

/** 5.5: "Importar" se habilita solo si la vista previa trae algo nuevo. */
export function puedeImportar(previa: Pick<ResultadoImportacionCostos, 'estado' | 'nuevos'> | null | undefined): boolean {
  return Boolean(previa) && previa!.estado !== 'RECHAZADA' && previa!.nuevos > 0;
}

export interface FiltrosCostos {
  /** YYYY-MM-DD o null */
  desde: string | null;
  hasta: string | null;
  tipo: TipoComprobanteCosto | null;
  /** Lo que se escribió; solo cuenta si es un número de intervención. */
  intervencion: string;
  soloSinIntervencion: boolean;
}

export const FILTROS_COSTOS_POR_DEFECTO: FiltrosCostos = {
  desde: null,
  hasta: null,
  tipo: null,
  intervencion: '',
  soloSinIntervencion: false,
};

export type ParamsComprobantes = Record<string, string | number | boolean | undefined>;

/** 5.4: los parámetros de `GET /api/costos-recibidos/comprobantes`, con la página desde 1. */
export function paramsComprobantes(f: FiltrosCostos, pagina: number, tamano: number): ParamsComprobantes {
  const params: ParamsComprobantes = { limit: tamano, offset: (Math.max(1, pagina) - 1) * tamano };
  if (f.desde) params.desde = f.desde;
  if (f.hasta) params.hasta = f.hasta;
  if (f.tipo) params.tipo = f.tipo;
  const intervencion = parsearId(f.intervencion);
  if (intervencion !== null) params.intervencion = intervencion;
  if (f.soloSinIntervencion) params.sin_intervencion = true;
  return params;
}

export function hayFiltrosCostos(f: FiltrosCostos): boolean {
  return Boolean(f.desde || f.hasta || f.tipo || parsearId(f.intervencion) !== null || f.soloSinIntervencion);
}
