/**
 * Etapa CO5: los trabajos de terceros van por requerimiento (D-051).
 * Lógica pura, sin React ni Mantine.
 */
import type { CuerpoHorasServicio, Ejecucion, PedidoBase, ProveedorCompra, ProveedorOpcion, QuienHizoCuerpo, ServicioRealizadoCuerpo } from '../api/tipos';
import { formatHoras, validarHoras } from './costos';
import { formatCantidad } from './formato';
import { hoyLocal } from './repuestos';

// ---------------------------------------------------------------------------
// 1.1 Un trabajo ya hecho
// ---------------------------------------------------------------------------

/** Lo que se escribe de un trabajo ya hecho. `quien` es el texto del campo: un proveedor de la lista o un nombre libre. */
export interface BorradorTrabajo {
  descripcion: string;
  quien: string;
  /** YYYY-MM-DD. */
  fecha: string | null;
  horas: number | string;
  observacion: string;
}

export type ErroresTrabajo = Partial<Record<'descripcion' | 'quien' | 'fecha' | 'horas', string>>;

export function trabajoVacio(hoy: string): BorradorTrabajo {
  return { descripcion: '', quien: '', fecha: hoy, horas: '', observacion: '' };
}

const sinHoras = (horas: number | string) => String(horas).trim() === '';

/** El error de "Quién vino", o null. */
export function errorQuien(quien: string): string | null {
  const t = quien.trim();
  if (t === '') return 'Indicá quién hizo el trabajo.';
  return t.length > 150 ? 'Hasta 150 caracteres.' : null;
}

/** Las horas son opcionales: un rebobinado en un taller no tiene. */
export function errorHorasServicio(horas: number | string): string | null {
  return sinHoras(horas) ? null : validarHoras(horas);
}

export function validarTrabajo(b: BorradorTrabajo, hoy: string): ErroresTrabajo {
  const e: ErroresTrabajo = {};
  const descripcion = b.descripcion.trim();
  if (descripcion.length < 3 || descripcion.length > 200) e.descripcion = 'Contá qué trabajo se hizo, de 3 a 200 caracteres.';
  const quien = errorQuien(b.quien);
  if (quien) e.quien = quien;
  if (!b.fecha) e.fecha = 'Indicá la fecha.';
  else if (b.fecha > hoy) e.fecha = 'No puede ser posterior a hoy.';
  const horas = errorHorasServicio(b.horas);
  if (horas) e.horas = horas;
  return e;
}

const normalizar = (t: string) => t.trim().toLocaleLowerCase('es');

/** El proveedor que coincide con lo escrito, sin importar las mayúsculas. Null si es un nombre libre. */
export function proveedorEscrito(quien: string, proveedores: readonly ProveedorOpcion[]): ProveedorOpcion | null {
  const t = normalizar(quien);
  return t === '' ? null : proveedores.find((p) => normalizar(p.nombre) === t) ?? null;
}

/** Quién lo hizo, para la API: el id si está en el catálogo (o si es el sugerido), o el nombre. */
export function cuerpoQuien(
  quien: string,
  proveedores: readonly ProveedorOpcion[],
  sugerido: ProveedorOpcion | null = null
): QuienHizoCuerpo {
  const p = proveedorEscrito(quien, sugerido ? [sugerido, ...proveedores] : proveedores);
  return p ? { realizado_por_id: p.id } : { realizado_por_nombre: quien.trim() };
}

/** Un trabajo de `servicios_realizados`. Lo opcional que quedó vacío no va. */
export function cuerpoTrabajo(b: BorradorTrabajo, proveedores: readonly ProveedorOpcion[]): ServicioRealizadoCuerpo {
  const cuerpo: ServicioRealizadoCuerpo = { descripcion: b.descripcion.trim(), ...cuerpoQuien(b.quien, proveedores) };
  if (b.fecha) cuerpo.fecha = b.fecha;
  if (!sinHoras(b.horas)) cuerpo.horas = Number(b.horas);
  if (b.observacion.trim()) cuerpo.observacion = b.observacion.trim();
  return cuerpo;
}

/** "28/12", o "28/12/2025" si no es de este año. */
function diaCorto(fecha: string, hoy: string): string {
  const dia = `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}`;
  return fecha.slice(0, 4) === hoy.slice(0, 4) ? dia : `${dia}/${fecha.slice(0, 4)}`;
}

/** Un trabajo cargado y todavía sin enviar: "Rodríguez Electricidad · 28/12 · 5 h". */
export function textoTrabajoCargado(b: BorradorTrabajo, hoy: string): string {
  return [b.quien.trim(), b.fecha ? diaCorto(b.fecha, hoy) : null, sinHoras(b.horas) ? null : formatHoras(Number(b.horas))]
    .filter(Boolean)
    .join(' · ');
}

/** Lo que se pierde al cerrar "Pedir materiales o servicios" sin enviar. */
export function textoTrabajosSinEnviar(n: number): string {
  return n === 1
    ? 'Hay 1 trabajo ya realizado sin enviar. Si cerrás, se pierde.'
    : `Hay ${n} trabajos ya realizados sin enviar. Si cerrás, se pierden.`;
}

// ---------------------------------------------------------------------------
// 4 Cómo se ve un servicio realizado
// ---------------------------------------------------------------------------

export interface DatosRealizacion {
  dia: string | null;
  por: ProveedorCompra | null;
  /** "5 h"; null si no se cargaron. */
  horas: string | null;
}

type PedidoRealizado = Pick<PedidoBase, 'tipo' | 'estado' | 'recibido_en' | 'realizacion'>;

/** Cuándo, quién y cuántas horas. Null si no es un servicio realizado. */
export function datosRealizacion(p: PedidoRealizado, hoy: string = hoyLocal()): DatosRealizacion | null {
  if (p.tipo !== 'SERVICIO' || p.estado !== 'RECIBIDO') return null;
  const horas = p.realizacion?.horas ?? null;
  return {
    dia: p.recibido_en ? diaCorto(hoyLocal(p.recibido_en), hoy) : null,
    por: p.realizacion?.por ?? null,
    horas: horas === null ? null : formatHoras(horas),
  };
}

/** "Realizado el 28/12 por Rodríguez Electricidad, 5 h". */
export function textoRealizacion(d: DatosRealizacion): string {
  return `Realizado${d.dia ? ` el ${d.dia}` : ''}${d.por ? ` por ${d.por.nombre}` : ''}${d.horas ? `, ${d.horas}` : ''}`;
}

// ---------------------------------------------------------------------------
// 3 y 4 La intervención
// ---------------------------------------------------------------------------

type PedidoParaCierre = Pick<PedidoBase, 'tipo' | 'estado' | 'solicitud'>;

const abierto = (p: { estado: string }) => p.estado === 'PENDIENTE' || p.estado === 'PEDIDO';

/** Un servicio ya mandado a administración y todavía sin marcar como realizado. */
const servicioSinMarcar = (p: PedidoParaCierre) => p.tipo === 'SERVICIO' && p.estado === 'PEDIDO' && p.solicitud !== null;

/** Los pedidos que frenan el cierre: con el circuito, un servicio ya mandado no lo frena; solo se avisa. */
export function pedidosQueFrenan<T extends PedidoParaCierre>(pedidos: readonly T[], circuito: boolean): T[] {
  return pedidos.filter((p) => !(circuito && servicioSinMarcar(p)));
}

/** Los servicios pedidos que faltan marcar como realizados. */
export function serviciosSinMarcar<T extends PedidoParaCierre>(pedidos: readonly T[], circuito: boolean): T[] {
  return circuito ? pedidos.filter(servicioSinMarcar) : [];
}

/** CO6, 4.2 (D-053): un trabajo de afuera es un servicio realizado, o uno enviado y no cancelado. Igual que en la API. */
export function esTrabajoDeAfuera(p: PedidoParaCierre): boolean {
  return p.tipo === 'SERVICIO' && (p.estado === 'RECIBIDO' || (p.solicitud !== null && p.estado !== 'CANCELADO'));
}

/** Si al cerrar se pregunta "¿Trabajó alguien de afuera?": con el circuito y sin ningún servicio cargado. */
export function preguntaTrabajoDeAfuera(pedidos: readonly PedidoParaCierre[], circuito: boolean): boolean {
  return circuito && !pedidos.some(esTrabajoDeAfuera);
}

/**
 * CO6, 4.2: si al cerrar se pregunta "¿También trabajó gente de la empresa?": hubo alguien de afuera, cargado
 * o contestado ahí mismo, y no hay horas de la empresa que ya lo digan.
 */
export function preguntaTrabajoPropio(d: {
  circuito: boolean;
  pedidos: readonly PedidoParaCierre[];
  vinoAlguien: boolean;
  horasPropias: boolean;
}): boolean {
  return d.circuito && !d.horasPropias && (d.vinoAlguien || d.pedidos.some(esTrabajoDeAfuera));
}

export const QUIEN_LO_HIZO: ReadonlyArray<{ value: Ejecucion; label: string }> = [
  { value: 'INTERNA', label: 'Personal propio' },
  { value: 'EXTERNA', label: 'Servicio externo' },
  { value: 'MIXTA', label: 'Los dos' },
];

/** "Personal propio", "Servicio externo" o "Personal propio y externo". */
export function textoEjecucion(ejecucion: string | null | undefined): string {
  if (ejecucion === 'EXTERNA') return 'Servicio externo';
  return ejecucion === 'MIXTA' ? 'Personal propio y externo' : 'Personal propio';
}

export const ESPERANDO_SERVICIO = 'Esperando un servicio';

/** "Esperando un servicio", si lo único que falta es un servicio. Null: el texto de siempre. */
export function textoEsperaServicio(estado: string, pedidos: readonly PedidoParaCierre[], circuito: boolean): string | null {
  if (!circuito || estado !== 'EN_ESPERA_REPUESTOS') return null;
  const abiertos = pedidos.filter(abierto);
  return abiertos.length > 0 && abiertos.every((p) => p.tipo === 'SERVICIO') ? ESPERANDO_SERVICIO : null;
}

/** "Rebobinado del motor": lo que se nombra de un servicio en el aviso del cierre, con su requerimiento. */
export function textoServicioSinMarcar(p: Pick<PedidoBase, 'descripcion' | 'cantidad' | 'solicitud'>): string {
  const cantidad = p.cantidad === 1 ? '' : ` × ${formatCantidad(p.cantidad)}`;
  return `${p.descripcion ?? 'Servicio'}${cantidad}${p.solicitud ? ` (Req. ${p.solicitud.id})` : ''}`;
}

// ---------------------------------------------------------------------------
// CO6, 4 Corregir un servicio realizado
// ---------------------------------------------------------------------------

export interface BorradorCorreccion {
  quien: string;
  /** YYYY-MM-DD. */
  fecha: string | null;
  horas: number | string;
}

/** Lo que dice hoy un servicio realizado, para el diálogo. */
export function borradorCorreccion(p: Pick<PedidoBase, 'proveedor' | 'recibido_en' | 'realizacion'>): BorradorCorreccion {
  return {
    quien: p.realizacion?.por?.nombre ?? p.proveedor?.nombre ?? '',
    fecha: p.recibido_en ? hoyLocal(p.recibido_en) : null,
    horas: p.realizacion?.horas ?? '',
  };
}

/** Solo lo que cambió. Las horas vacías se quitan. Null si no cambió nada. */
export function cuerpoCorreccion(
  p: Pick<PedidoBase, 'proveedor' | 'recibido_en' | 'realizacion'>,
  b: BorradorCorreccion,
  proveedores: readonly ProveedorOpcion[],
  puede: { realizacion: boolean; horas: boolean }
): CuerpoHorasServicio | null {
  const cuerpo: CuerpoHorasServicio = {};
  if (puede.realizacion) {
    const actual = p.realizacion?.por ?? null;
    if (b.quien.trim() !== '' && (actual === null || normalizar(actual.nombre) !== normalizar(b.quien))) {
      Object.assign(cuerpo, cuerpoQuien(b.quien, proveedores, p.proveedor));
    }
    if (b.fecha && b.fecha !== borradorCorreccion(p).fecha) cuerpo.fecha = b.fecha;
  }
  if (puede.horas) {
    const horas = sinHoras(b.horas) ? null : Number(b.horas);
    if (horas !== (p.realizacion?.horas ?? null)) cuerpo.horas = horas;
  }
  return Object.keys(cuerpo).length > 0 ? cuerpo : null;
}
