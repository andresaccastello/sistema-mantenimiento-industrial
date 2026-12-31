/**
 * Etapa CO2 (D-047): los textos y la lógica de la pestaña "Costos recibidos", sin React.
 */
import type {
  AsignacionCosto,
  ComprobanteCostoItem,
  ConsumoIntervencionItem,
  CostoRecibidoItem,
  CostoSolicitud,
  CuerpoDecisionCosto,
  DecisionCostoRespuesta,
  EstadoImportacionCostos,
  MotivoOpcionCosto,
  MotivoPendienteCosto,
  OrigenImportacionCostos,
  RenglonComprobanteCosto,
  ResultadoImportacionCostos,
  TipoComprobanteCosto,
  TipoGastoRecibido,
} from '../api/tipos';
import { formatMoneda, parsearId } from './formato';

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
  /** CO3, 6.3: lo que espera la decisión de una persona. */
  soloPorRevisar?: boolean;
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
  if (f.soloPorRevisar) params.estado = 'PENDIENTE';
  return params;
}

export function hayFiltrosCostos(f: FiltrosCostos): boolean {
  return Boolean(f.desde || f.hasta || f.tipo || parsearId(f.intervencion) !== null || f.soloSinIntervencion || f.soloPorRevisar);
}

// ── CO3 (D-048): cada costo, a su intervención ──────────────────────────────────────

/** "Factura A 0003-00001542". */
export function textoComprobante(c: Pick<ComprobanteCostoItem, 'tipo' | 'letra' | 'punto_venta' | 'numero'>): string {
  return `${textoTipoComprobante(c.tipo)} ${numeroComprobante(c)}`;
}

export const TIPOS_GASTO_RECIBIDO: TipoGastoRecibido[] = ['REPUESTOS', 'SERVICIO_EXTERNO', 'TRANSPORTE', 'OTRO'];

const NOMBRE_GASTO: Record<TipoGastoRecibido, string> = {
  REPUESTOS: 'Repuestos',
  SERVICIO_EXTERNO: 'Servicio externo',
  TRANSPORTE: 'Transporte',
  OTRO: 'Otro',
};

export function textoTipoGasto(tipo: TipoGastoRecibido): string {
  return NOMBRE_GASTO[tipo] ?? tipo;
}

const MOTIVO_PENDIENTE: Record<MotivoPendienteCosto, string> = {
  SIN_PROCESAR: 'llegó antes de que los costos se asignaran',
  SIN_INTERVENCION: 'no tiene intervención',
  NO_COINCIDE: 'el requerimiento es de otra intervención',
  FACTURA_Y_REMITO: 'hay una factura y un remito de lo mismo',
  POSIBLE_REPETIDO: 'puede estar cargado a mano',
  ESPERA_FACTURA: 'espera su factura',
};

/** 6.3: a dónde fue un renglón: "Intervención N.º 57", "Por revisar: no tiene intervención", "Al stock" o "No corresponde". */
export function textoEstadoRenglon(
  a: Pick<AsignacionCosto, 'estado' | 'motivo_pendiente' | 'intervencion' | 'no_coincide' | 'falta_repuesto'>
): string {
  if (a.estado === 'ASIGNADO') return a.intervencion ? `Intervención N.º ${a.intervencion.id}` : 'Asignado';
  if (a.estado === 'STOCK') return a.falta_repuesto ? 'Al stock, falta decir qué repuesto es' : 'Al stock';
  if (a.estado === 'DESCARTADO') return 'No corresponde';
  if (a.no_coincide) {
    const n = a.no_coincide;
    // CO7 (D-054)
    if (n.intervencion_requerimiento === null) {
      return `Por revisar: dice N.º ${n.intervencion}, pero el requerimiento ${n.requerimiento} es para stock`;
    }
    return `Por revisar: dice N.º ${n.intervencion}, pero el requerimiento ${n.requerimiento} es de la N.º ${n.intervencion_requerimiento}`;
  }
  return a.motivo_pendiente ? `Por revisar: ${MOTIVO_PENDIENTE[a.motivo_pendiente]}` : 'Por revisar';
}

export function colorEstadoRenglon(estado: AsignacionCosto['estado']): string {
  return { ASIGNADO: 'green', PENDIENTE: 'orange', STOCK: 'blue', DESCARTADO: 'gray' }[estado];
}

/** 6.6: el número que vino, cuando no sirve: "N.º 58: eliminada" o "N.º 999: no existe". Si no, null. */
export function textoNumeroRecibido(
  r: Pick<RenglonComprobanteCosto, 'intervencion_estado' | 'intervencion_numero'>
): string | null {
  if (r.intervencion_numero === null) return null;
  if (r.intervencion_estado === 'ELIMINADA') return `N.º ${r.intervencion_numero}: eliminada`;
  if (r.intervencion_estado === 'NO_EXISTE') return `N.º ${r.intervencion_numero}: no existe`;
  return null;
}

/** Las intervenciones en las que suma algún renglón del comprobante, y cuántos están por revisar. */
export function resumenAsignaciones(renglones: Array<Pick<RenglonComprobanteCosto, 'asignacion'>>): {
  intervenciones: number[];
  porRevisar: number;
} {
  const ids = renglones.flatMap(({ asignacion: a }) => (a.estado === 'ASIGNADO' && a.intervencion ? [a.intervencion.id] : []));
  return {
    intervenciones: [...new Set(ids)].sort((a, b) => a - b),
    porRevisar: renglones.filter((r) => r.asignacion.estado === 'PENDIENTE').length,
  };
}

/** CO7 (D-054): cuántos fueron al stock sin decir qué repuesto son. No frenan nada, pero se eligen en "Revisar". */
export function sinRepuesto(renglones: Array<Pick<RenglonComprobanteCosto, 'asignacion'>>): number {
  return renglones.filter((r) => r.asignacion.falta_repuesto).length;
}

/** 6.2: "Faltan llegar los costos de 2 repuestos"; vacío si no falta ninguno. */
export function textoCostosPendientes(n: number): string {
  if (n <= 0) return '';
  return n === 1 ? 'Falta llegar el costo de 1 repuesto' : `Faltan llegar los costos de ${n} repuestos`;
}

/** 6.5: el mismo aviso en los reportes; vacío si no falta ninguno. */
export function textoCostosPendientesReporte(n: number): string {
  if (n <= 0) return '';
  return n === 1
    ? 'Falta llegar el costo de 1 repuesto usado: el total puede subir.'
    : `Faltan llegar los costos de ${n} repuestos usados: el total puede subir.`;
}

/** 6.2: "Hay 1 costo por revisar ($ 6.000,00), que no está sumado"; vacío si no hay. */
export function textoPorRevisar(recibidos: Array<Pick<CostoRecibidoItem, 'estado' | 'importe'>>): string {
  const pendientes = recibidos.filter((r) => r.estado === 'PENDIENTE');
  if (pendientes.length === 0) return '';
  const importe = monedaEnTexto(sumar(pendientes.map((r) => r.importe)));
  return pendientes.length === 1
    ? `Hay 1 costo por revisar (${importe}), que no está sumado`
    : `Hay ${pendientes.length} costos por revisar (${importe}), que no están sumados`;
}

/** El importe dentro de una frase: el "$" no queda solo al final de un renglón. */
const monedaEnTexto = (n: number) => formatMoneda(n).replace(/ /g, '\u00a0');

/** En centavos, sin errores de coma flotante. */
function sumar(importes: Array<number | null>): number {
  return importes.reduce<number>((s, i) => s + Math.round((i ?? 0) * 100), 0) / 100;
}

/**
 * 6.2: el costo de un uso. Sin el circuito, su importe, como siempre. Con el circuito: "Sin costo"
 * si mantenimiento ya lo tenía, el importe que llegó, o "Costo pendiente". Si el mismo repuesto se
 * usó más de una vez, lo que llegó es de todos esos usos: "$ 34.000,00 entre 2 usos".
 * CO4 (D-050): si llegó sin decir de qué repuesto es, lo que se sabe por su requerimiento.
 */
export function textoCostoUso(
  uso: ConsumoIntervencionItem,
  consumos: ConsumoIntervencionItem[],
  recibidos: CostoRecibidoItem[]
): string {
  if (!uso.costo_por_recibir) return formatMoneda(uso.importe);
  if (uso.anulado) return '—';
  if (!uso.costo_recibido) {
    if (uso.motivo_sin_pedido === 'YA_DISPONIBLE') return 'Sin costo';
    if (!uso.costo_requerimiento) return 'Costo pendiente';
    return uso.costo_requerimiento.estado === 'INCLUIDO'
      ? `Incluido en los costos del requerimiento ${uso.costo_requerimiento.id}`
      : 'Costo sin identificar';
  }
  const importe = formatMoneda(
    sumar(recibidos.filter((r) => r.estado === 'ASIGNADO' && r.repuesto?.id === uso.repuesto.id).map((r) => r.importe))
  );
  const usos = consumos.filter((c) => c.costo_por_recibir && !c.anulado && c.repuesto.id === uso.repuesto.id).length;
  return usos > 1 ? `${importe} entre ${usos} usos` : importe;
}

export interface TextoCostoSolicitud {
  texto: string;
  /** Uno por comprobante, para desplegar, si llegaron varios y se ven los importes. */
  detalle: string[];
  /** "Hay 1 costo por revisar"; null si no hay, o si no se muestra. */
  porRevisar: string | null;
  /** Hay algo por revisar a la vista: es donde va el enlace. */
  conEnlace: boolean;
}

/**
 * CO4, 1.2 (D-050): lo que se sabe del costo de un requerimiento. Sin `COSTOS_VER`, sin importes ni
 * números. Nunca "completo": no se sabe si falta otra factura.
 */
export function textoCostoSolicitud(costo: CostoSolicitud): TextoCostoSolicitud {
  const { comprobantes, total, por_revisar: n } = costo;
  const veCostos = total !== null;
  if (comprobantes.length === 0) {
    if (n === 0) return { texto: 'Todavía no llegó la factura', detalle: [], porRevisar: null, conEnlace: false };
    const texto = n === 1 ? 'Llegó un costo y está por revisar' : `Llegaron ${n} costos y están por revisar`;
    return { texto, detalle: [], porRevisar: null, conEnlace: true };
  }
  const alStock = (c: CostoSolicitud['comprobantes'][number]) => (c.al_stock ? ' (fue al stock)' : '');
  const conImporte = (c: CostoSolicitud['comprobantes'][number]) => `${numeroComprobante(c)}: ${monedaEnTexto(c.importe ?? 0)}${alStock(c)}`;
  const porRevisar = !veCostos || n === 0 ? null : n === 1 ? 'Hay 1 costo por revisar' : `Hay ${n} costos por revisar`;
  const resto = { porRevisar, conEnlace: porRevisar !== null };
  if (comprobantes.length === 1) {
    const [c] = comprobantes;
    const nombre = `${c.tipo === 'RI' ? 'el' : 'la'} ${textoTipoComprobante(c.tipo).toLowerCase()}`;
    return { texto: `Llegó ${nombre}${veCostos ? ` ${conImporte(c)}` : alStock(c)}`, detalle: [], ...resto };
  }
  const varios = `Llegaron ${comprobantes.length} comprobantes`;
  if (!veCostos) return { texto: varios, detalle: [], ...resto };
  return {
    texto: `${varios}: ${monedaEnTexto(total)}`,
    detalle: comprobantes.map((c) => `${textoTipoComprobante(c.tipo)} ${conImporte(c)}`),
    ...resto,
  };
}

/** CO4, 4.3: "N.º 57, PIN-01 Pintadora 1", o "Al stock". */
export function textoDestinoImporte(f: ResultadoImportacionCostos['por_intervencion'][number]): string {
  if (!f.intervencion) return 'Al stock';
  const { id, maquina } = f.intervencion;
  return `N.º ${id}, ${maquina.codigo ? `${maquina.codigo} ` : ''}${maquina.nombre}`;
}

const MOTIVO_OPCION: Record<MotivoOpcionCosto, string> = {
  COMPROBANTE: 'Vino en el comprobante',
  REQUERIMIENTO: 'Es la del requerimiento',
  REPUESTO: 'Usó o pidió el mismo repuesto',
  PROVEEDOR: 'Tiene algo del mismo proveedor',
};

/** 6.4: por qué se sugiere: "Vino en el comprobante · Tiene algo del mismo proveedor". */
export function textoMotivosOpcion(motivos: MotivoOpcionCosto[]): string {
  return motivos.map((m) => MOTIVO_OPCION[m]).join(' · ');
}

/** 6.4: "Intervención N.º 57: de $ 52.000,00 a $ 55.000,00". Sin ver los costos, solo la intervención. */
export function textoCambioTotal(i: DecisionCostoRespuesta['intervenciones'][number]): string {
  if (i.total_antes === null || i.total_despues === null) return `Intervención N.º ${i.id}`;
  if (i.total_antes === i.total_despues) return `Intervención N.º ${i.id}: sigue en ${monedaEnTexto(i.total_antes)}`;
  return `Intervención N.º ${i.id}: de ${monedaEnTexto(i.total_antes)} a ${monedaEnTexto(i.total_despues)}`;
}

/** "3 a su intervención, 1 al stock y 1 por revisar"; vacío sin renglones nuevos. */
export function textoReparto(
  r: Pick<ResultadoImportacionCostos, 'asignados' | 'por_revisar' | 'al_stock'>
): string {
  const partes: string[] = [];
  if (r.asignados > 0) partes.push(`${r.asignados} a su intervención`);
  if (r.al_stock > 0) partes.push(`${r.al_stock} al stock`);
  if (r.por_revisar > 0) partes.push(`${r.por_revisar} por revisar`);
  if (partes.length === 0) return '';
  return partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`;
}

/** 6.4: lo que se va eligiendo en "Revisar". */
export interface BorradorDecision {
  /** `STOCK`, solo si su requerimiento es para stock (CO7). */
  decision: 'ASIGNAR' | 'STOCK' | 'DESCARTAR' | 'AUTOMATICO';
  /** La sugerida elegida. */
  intervencionId: number | null;
  /** Buscando por número: lo que se escribió. */
  otra: boolean;
  numero: string;
  tipoGasto: TipoGastoRecibido;
  repuestoId: number | null;
  guardarCodigo: boolean;
  motivo: string;
}

/** Al abrir "Revisar": lo que el renglón ya tiene. Si no coinciden, ninguna viene elegida. */
export function decisionInicial(r: Pick<RenglonComprobanteCosto, 'asignacion' | 'intervencion_id'>): BorradorDecision {
  const a = r.asignacion;
  const delRenglon = a.motivo_pendiente === 'NO_COINCIDE' ? null : r.intervencion_id;
  const propia = a.intervencion && !a.intervencion.eliminada ? a.intervencion.id : delRenglon;
  return {
    // Lo de un requerimiento para stock fue al stock sin intervención (D-054)
    decision: a.estado === 'STOCK' && a.intervencion === null && propia === null ? 'STOCK' : 'ASIGNAR',
    intervencionId: propia,
    otra: false,
    numero: '',
    tipoGasto: a.tipo_gasto,
    repuestoId: a.repuesto?.id ?? null,
    guardarCodigo: true,
    motivo: '',
  };
}

/** El cuerpo del PUT, o null si todavía falta algo (o si se vuelve a automático, que no lleva cuerpo). */
export function cuerpoDecision(b: BorradorDecision): CuerpoDecisionCosto | null {
  if (b.decision === 'AUTOMATICO') return null;
  if (b.decision === 'DESCARTAR') {
    const motivo = b.motivo.trim();
    return motivo.length >= 5 ? { decision: 'DESCARTAR', motivo } : null;
  }
  if (b.decision === 'STOCK') {
    // Un flete o un servicio no lleva repuesto
    const repuestoId = b.tipoGasto === 'REPUESTOS' ? b.repuestoId : null;
    if (b.tipoGasto === 'REPUESTOS' && repuestoId === null) return null;
    return {
      decision: 'STOCK',
      tipo_gasto: b.tipoGasto,
      repuesto_id: repuestoId,
      ...(b.guardarCodigo && repuestoId !== null ? { guardar_codigo: true } : {}),
    };
  }
  const intervencionId = b.otra ? parsearId(b.numero) : b.intervencionId;
  if (intervencionId === null) return null;
  return {
    decision: 'ASIGNAR',
    intervencion_id: intervencionId,
    tipo_gasto: b.tipoGasto,
    repuesto_id: b.repuestoId,
    ...(b.guardarCodigo && b.repuestoId !== null ? { guardar_codigo: true } : {}),
  };
}
