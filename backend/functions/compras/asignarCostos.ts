/**
 * Etapa CO3, 2 (D-048): cómo se clasifica un renglón recibido del sistema contable. Puro, sin base.
 *
 * El resultado depende solo de lo que hay, nunca del orden en que llegó: no se miran los ids ni la
 * clasificación anterior. Por eso alcanza con volver a evaluar todo lo de una intervención cuando
 * algo cambia. Lo que decidió una persona se conserva.
 */
import { numeroComprobante, type TipoComprobante } from './leerCostos.ts';

export const ESTADOS_ASIGNACION = ['ASIGNADO', 'PENDIENTE', 'STOCK', 'DESCARTADO'] as const;
export type EstadoAsignacion = (typeof ESTADOS_ASIGNACION)[number];

export type MotivoPendiente =
  | 'SIN_PROCESAR'
  | 'SIN_INTERVENCION'
  | 'NO_COINCIDE'
  | 'FACTURA_Y_REMITO'
  | 'POSIBLE_REPETIDO'
  | 'ESPERA_FACTURA';

export const TIPOS_GASTO = ['REPUESTOS', 'SERVICIO_EXTERNO', 'TRANSPORTE', 'OTRO'] as const;
export type TipoGasto = (typeof TIPOS_GASTO)[number];

export interface ComprobanteEvaluar {
  tipo: TipoComprobante;
  letra: string;
  punto_venta: number;
  numero: number;
  proveedor_cuit: string;
  /** AAAA-MM-DD */
  fecha: string;
  proveedor_id: number | null;
}

/** Lo que decidió una persona (sección 3). */
export type DecisionRenglon =
  | { estado: 'ASIGNADO'; intervencion_id: number; tipo_gasto: TipoGasto; repuesto_id: number | null }
  /** D-054: es para stock, por su requerimiento. */
  | { estado: 'STOCK'; tipo_gasto: TipoGasto; repuesto_id: number | null }
  | { estado: 'DESCARTADO'; motivo: string };

/** 9.2: el renglón dice una intervención y su requerimiento es de otra, las dos válidas, o es para stock (D-054). */
export interface NoCoincide {
  intervencion: number;
  requerimiento: number;
  /** Nula si el requerimiento es para stock. */
  intervencion_requerimiento: number | null;
}

export interface RenglonEvaluar {
  id: number;
  orden: number;
  comprobante: ComprobanteEvaluar;
  /** La intervención válida del renglón: la suya, o la de su requerimiento. Nula si no hay, o si no coinciden. */
  intervencion_id: number | null;
  /** Cuando la suya y la de su requerimiento son distintas: no se elige ninguna (9.2). */
  no_coincide?: NoCoincide | null;
  /**
   * D-054: su requerimiento es para stock y no dice otra intervención: va al stock. En `repuesto` solo
   * viene uno que lleve stock, por su código o porque era lo único que se pidió.
   */
  para_stock?: boolean;
  articulo_codigo: string | null;
  descripcion: string;
  cantidad: number;
  costo_unitario: number;
  costo_total: number;
  /** El repuesto del catálogo con ese código. */
  repuesto: { id: number; lleva_stock: boolean } | null;
  /** Los pedidos de su requerimiento, para el tipo del gasto (2.3). */
  pedidos: { descripcion: string; tipo: 'MATERIAL' | 'SERVICIO' }[];
  decision: DecisionRenglon | null;
}

/** Lo que la intervención ya tiene, sin contar los renglones recibidos. */
export interface ContextoIntervencion {
  total_base: number;
  repuestos_base: number;
  /** Los repuestos sin stock con un uso cargado con importe (1.5). */
  repuestos_con_importe: number[];
  /** Los proveedores con un costo cargado con importe (1.5). */
  proveedores_con_importe: number[];
}

export interface ResultadoAsignacion {
  estado: EstadoAsignacion;
  motivo_pendiente: MotivoPendiente | null;
  intervencion_id: number | null;
  repuesto_id: number | null;
  tipo_gasto: TipoGasto;
  manual: boolean;
}

const centavos = (n: number) => Math.round(n * 100);

/** El código de un artículo, como lo compara el índice de repuestos: sin espacios en las puntas ni mayúsculas. */
export function normalizarCodigo(codigo: string | null): string | null {
  const c = codigo?.trim().toUpperCase();
  return c ? c : null;
}

/** Sin mayúsculas, tildes ni espacios de más (2.3). */
export function normalizarDescripcion(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** D-054: en la factura de un requerimiento para stock, un renglón que no es lo que se pidió. */
export function esTransporte(r: { articulo_codigo: string | null; descripcion: string }): boolean {
  return (
    normalizarCodigo(r.articulo_codigo) === null &&
    /^(cargo (por|de) )?(flete|envio|transporte|acarreo)\b/.test(normalizarDescripcion(r.descripcion))
  );
}

/** Falta decir qué repuesto es: fue al stock sin uno, y no es un flete ni un servicio (D-054). */
export const faltaRepuesto = (a: { estado: EstadoAsignacion; repuesto_id: number | null; tipo_gasto: TipoGasto }): boolean =>
  a.estado === 'STOCK' && a.repuesto_id === null && a.tipo_gasto === 'REPUESTOS';

/** 2.3: el tipo del gasto, si nadie lo eligió. */
export function tipoGastoAutomatico(r: RenglonEvaluar): TipoGasto {
  if (r.para_stock && esTransporte(r)) return 'TRANSPORTE';
  if (r.repuesto || normalizarCodigo(r.articulo_codigo) || r.comprobante.tipo === 'RI') return 'REPUESTOS';
  const descripcion = normalizarDescripcion(r.descripcion);
  const iguales = r.pedidos.filter((p) => normalizarDescripcion(p.descripcion) === descripcion);
  // 9.1: sin uno igual, deciden todos los del requerimiento. La factura casi nunca lo dice con las
  // palabras de mantenimiento. Si hay de los dos tipos no se puede saber: servicio externo
  const deciden = iguales.length > 0 ? iguales : r.pedidos;
  return deciden.length > 0 && deciden.every((p) => p.tipo === 'MATERIAL') ? 'REPUESTOS' : 'SERVICIO_EXTERNO';
}

/** Un orden por lo que dice el comprobante. Nunca por el id, que es el orden de llegada. */
export function compararRenglones(
  a: Pick<RenglonEvaluar, 'comprobante' | 'orden'>,
  b: Pick<RenglonEvaluar, 'comprobante' | 'orden'>
): number {
  const texto = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  const p = a.comprobante;
  const q = b.comprobante;
  return (
    texto(p.fecha, q.fecha) ||
    texto(p.tipo, q.tipo) ||
    texto(p.letra, q.letra) ||
    p.punto_venta - q.punto_venta ||
    p.numero - q.numero ||
    texto(p.proveedor_cuit, q.proveedor_cuit) ||
    a.orden - b.orden
  );
}

/** ¿El mismo artículo? Por el repuesto del catálogo o por el código del sistema contable. */
function mismoArticulo(a: RenglonEvaluar, b: RenglonEvaluar): boolean {
  if (a.repuesto && b.repuesto && a.repuesto.id === b.repuesto.id) return true;
  const codigo = normalizarCodigo(a.articulo_codigo);
  return codigo !== null && codigo === normalizarCodigo(b.articulo_codigo);
}

const SIN_NADA: ContextoIntervencion = {
  total_base: 0,
  repuestos_base: 0,
  repuestos_con_importe: [],
  proveedores_con_importe: [],
};

/**
 * Clasifica los renglones con las reglas de la sección 2 y la de 9.2: vale la primera que corresponde.
 * Tienen que venir todos los de cada intervención, los decididos a mano también.
 */
export function clasificarRenglones(
  renglones: RenglonEvaluar[],
  contextos: Map<number, ContextoIntervencion>
): Map<number, ResultadoAsignacion> {
  const resultado = new Map<number, ResultadoAsignacion>();
  const sumas = new Map<number, { total: number; repuestos: number }>();
  const sumasDe = (intervencionId: number) => {
    let s = sumas.get(intervencionId);
    if (!s) {
      const c = contextos.get(intervencionId) ?? SIN_NADA;
      s = { total: centavos(c.total_base), repuestos: centavos(c.repuestos_base) };
      sumas.set(intervencionId, s);
    }
    return s;
  };
  const sumar = (intervencionId: number, tipo: TipoGasto, importe: number) => {
    const s = sumasDe(intervencionId);
    s.total += centavos(importe);
    if (tipo === 'REPUESTOS') s.repuestos += centavos(importe);
  };

  // Regla 1: lo que decidió una persona
  for (const r of renglones) {
    if (!r.decision) continue;
    if (r.decision.estado === 'ASIGNADO') {
      const { intervencion_id, tipo_gasto, repuesto_id } = r.decision;
      resultado.set(r.id, { estado: 'ASIGNADO', motivo_pendiente: null, intervencion_id, repuesto_id, tipo_gasto, manual: true });
      sumar(intervencion_id, tipo_gasto, r.costo_total);
    } else if (r.decision.estado === 'STOCK') {
      const { tipo_gasto, repuesto_id } = r.decision;
      resultado.set(r.id, { estado: 'STOCK', motivo_pendiente: null, intervencion_id: null, repuesto_id, tipo_gasto, manual: true });
    } else {
      resultado.set(r.id, {
        estado: 'DESCARTADO',
        motivo_pendiente: null,
        intervencion_id: r.intervencion_id,
        repuesto_id: r.repuesto?.id ?? null,
        tipo_gasto: tipoGastoAutomatico(r),
        manual: true,
      });
    }
  }

  // Las facturas de cada intervención, para la regla 4. Una descartada no cuenta
  const facturas = new Map<number, RenglonEvaluar[]>();
  for (const r of renglones) {
    if (r.comprobante.tipo !== 'FC' || r.decision?.estado === 'DESCARTADO' || r.decision?.estado === 'STOCK') continue;
    const intervencionId = r.decision ? r.decision.intervencion_id : r.intervencion_id;
    if (intervencionId === null) continue;
    const lista = facturas.get(intervencionId);
    if (lista) lista.push(r);
    else facturas.set(intervencionId, [r]);
  }

  const notas: { renglon: RenglonEvaluar; intervencionId: number; tipo: TipoGasto }[] = [];
  for (const r of renglones) {
    if (r.decision) continue;
    const tipo = tipoGastoAutomatico(r);
    const poner = (estado: EstadoAsignacion, motivo: MotivoPendiente | null = null) =>
      resultado.set(r.id, {
        estado,
        motivo_pendiente: motivo,
        intervencion_id: r.intervencion_id,
        repuesto_id: r.repuesto?.id ?? null,
        tipo_gasto: tipo,
        manual: false,
      });

    // D-054: lo de un requerimiento para stock va al stock, se reconozca o no el repuesto
    if (r.para_stock) {
      poner('STOCK');
      continue;
    }
    // Regla 2, y la de 9.2: con dos intervenciones distintas no se elige ninguna
    if (r.intervencion_id === null) {
      poner('PENDIENTE', r.no_coincide ? 'NO_COINCIDE' : 'SIN_INTERVENCION');
      continue;
    }
    // Regla 3
    if (r.repuesto?.lleva_stock) {
      poner('STOCK');
      continue;
    }
    // Regla 4
    if (r.comprobante.tipo === 'RI' && (facturas.get(r.intervencion_id) ?? []).some((f) => mismoArticulo(f, r))) {
      poner('PENDIENTE', 'FACTURA_Y_REMITO');
      continue;
    }
    // Regla 5
    const c = contextos.get(r.intervencion_id) ?? SIN_NADA;
    if (
      (r.repuesto && c.repuestos_con_importe.includes(r.repuesto.id)) ||
      (r.comprobante.proveedor_id !== null && c.proveedores_con_importe.includes(r.comprobante.proveedor_id))
    ) {
      poner('PENDIENTE', 'POSIBLE_REPETIDO');
      continue;
    }
    // Regla 6: las notas de crédito van al final, cuando ya se sabe cuánto suma el resto
    if (r.comprobante.tipo === 'NC') {
      notas.push({ renglon: r, intervencionId: r.intervencion_id, tipo });
      continue;
    }
    // Regla 7
    poner('ASIGNADO');
    sumar(r.intervencion_id, tipo, r.costo_total);
  }

  // Regla 6. El costo de repuestos tampoco puede quedar negativo (ck_intervenciones_costos)
  notas.sort((a, b) => compararRenglones(a.renglon, b.renglon));
  for (const { renglon: r, intervencionId, tipo } of notas) {
    const s = sumasDe(intervencionId);
    const importe = centavos(r.costo_total);
    const alcanza = s.total + importe >= 0 && (tipo !== 'REPUESTOS' || s.repuestos + importe >= 0);
    resultado.set(r.id, {
      estado: alcanza ? 'ASIGNADO' : 'PENDIENTE',
      motivo_pendiente: alcanza ? null : 'ESPERA_FACTURA',
      intervencion_id: intervencionId,
      repuesto_id: r.repuesto?.id ?? null,
      tipo_gasto: tipo,
      manual: false,
    });
    if (alcanza) sumar(intervencionId, tipo, r.costo_total);
  }

  return resultado;
}

/**
 * 2.5: el último costo de cada repuesto, el de la FC o el RI más nuevo por la fecha del
 * comprobante, entre los asignados y los que fueron al stock. Llegue cuando llegue.
 */
export function ultimosCostos(
  renglones: readonly { renglon: RenglonEvaluar; estado: EstadoAsignacion }[]
): Map<number, { renglon_id: number; costo_unitario: number }> {
  const ultimos = new Map<number, RenglonEvaluar>();
  for (const { renglon: r, estado } of renglones) {
    if (!r.repuesto || (estado !== 'ASIGNADO' && estado !== 'STOCK')) continue;
    if (r.comprobante.tipo !== 'FC' && r.comprobante.tipo !== 'RI') continue;
    const actual = ultimos.get(r.repuesto.id);
    if (!actual || compararRenglones(r, actual) > 0) ultimos.set(r.repuesto.id, r);
  }
  return new Map([...ultimos].map(([id, r]) => [id, { renglon_id: r.id, costo_unitario: r.costo_unitario }]));
}

/** "$34.000", "-$8.500,50" */
export function formatearPesos(importe: number): string {
  const c = Math.abs(centavos(importe));
  const entero = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const decimales = c % 100 === 0 ? '' : `,${String(c % 100).padStart(2, '0')}`;
  return `${importe < 0 && c !== 0 ? '-' : ''}$${entero}${decimales}`;
}

const NOMBRE_COMPROBANTE: Record<TipoComprobante, string> = {
  FC: 'Factura',
  ND: 'Nota de débito',
  NC: 'Nota de crédito',
  RI: 'Remito interno',
};

/** "Factura A 0003-00001542" */
export function nombreComprobante(c: Pick<ComprobanteEvaluar, 'tipo' | 'letra' | 'punto_venta' | 'numero'>): string {
  return `${NOMBRE_COMPROBANTE[c.tipo]} ${numeroComprobante({ letra: c.letra, puntoVenta: c.punto_venta, numero: c.numero })}`;
}

const TEXTO_PENDIENTE: Record<MotivoPendiente, string> = {
  SIN_PROCESAR: 'todavía no se procesó',
  SIN_INTERVENCION: 'no tiene intervención',
  NO_COINCIDE: 'el requerimiento es de otra intervención',
  FACTURA_Y_REMITO: 'hay una factura de lo mismo',
  POSIBLE_REPETIDO: 'puede ser algo ya cargado',
  ESPERA_FACTURA: 'espera su factura',
};

/** El texto del historial de la intervención (sección 3): "Factura A 0003-00001542, Rulemán 6204: $34.000". */
export function textoHistorial(
  r: Pick<RenglonEvaluar, 'comprobante' | 'descripcion' | 'costo_total'>,
  a: Pick<ResultadoAsignacion, 'estado' | 'motivo_pendiente'>
): string {
  const que = `${nombreComprobante(r.comprobante)}, ${r.descripcion}`;
  if (a.estado === 'ASIGNADO') return `${que}: ${formatearPesos(r.costo_total)}`;
  if (a.estado === 'STOCK') return `${que}: no suma, fue al stock`;
  if (a.estado === 'DESCARTADO') return `${que}: no suma, no corresponde`;
  return `${que}: no suma, por revisar (${TEXTO_PENDIENTE[a.motivo_pendiente ?? 'SIN_PROCESAR']})`;
}

/** El texto del historial para quien no ve costos: el mismo, sin el importe del final. */
export function sinImporte(texto: string): string {
  return texto.replace(/: -?\$[\d.]+(?:,\d{2})?$/, '');
}
