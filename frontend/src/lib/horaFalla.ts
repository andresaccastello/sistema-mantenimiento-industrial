/**
 * La hora real de la falla (etapa HF1, D-043).
 * El límite inferior de las horas de una correctiva es la hora de la falla, no la de carga.
 */
import { fechaLocalAIso } from './fechas';

/** Igual que la API: la hora de la falla puede ser hasta 7 días anterior a la carga. */
export const DIAS_HORA_FALLA = 7;
const MS_DIA = 24 * 60 * 60 * 1000;
/** Un minuto de tolerancia por el reloj del equipo, como la API. */
const TOLERANCIA_MS = 60 * 1000;

/** El límite inferior de iniciar, resolver ahora, registrar una detención y reabrir. */
export function limiteInferiorHoras(detalle: { fecha_creacion: string; fecha_falla?: string | null }): string {
  return detalle.fecha_falla ?? detalle.fecha_creacion;
}

/** true si la falla es de un minuto anterior al de la carga (las dos horas se muestran). */
export function fallaAnteriorACarga(fechaFalla: string | null | undefined, fechaCreacion: string): boolean {
  if (!fechaFalla) return false;
  const falla = Math.floor(new Date(fechaFalla).getTime() / 60000);
  const carga = Math.floor(new Date(fechaCreacion).getTime() / 60000);
  return falla < carga;
}

function hora(d: Date): string {
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function dia(d: Date): string {
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * "Falla: 8:00 · Cargada: 10:00" (HF1, 4.2), o con el día de cada una si son de días distintos.
 * null si la falla no es anterior a la carga.
 */
export function textoFallaYCarga(fechaFalla: string | null | undefined, fechaCreacion: string): string | null {
  if (!fechaFalla || !fallaAnteriorACarga(fechaFalla, fechaCreacion)) return null;
  const f = new Date(fechaFalla);
  const c = new Date(fechaCreacion);
  if (dia(f) === dia(c) && f.getFullYear() === c.getFullYear()) {
    return `Falla: ${hora(f)} · Cargada: ${hora(c)}`;
  }
  return `Falla: ${dia(f)} ${hora(f)} · Cargada: ${dia(c)} ${hora(c)}`;
}

/**
 * Valida la hora de la falla elegida (texto local YYYY-MM-DD HH:mm[:ss]).
 * `cargaIso`: la hora de carga al corregir; sin ella, es ahora (al reportar).
 * Devuelve el mensaje de error o null.
 */
export function validarHoraFalla(
  texto: string | null | undefined,
  cargaIso?: string | null,
  ahora: Date = new Date()
): string | null {
  if (!texto || !texto.trim()) return 'Indicá la fecha y la hora.';
  const iso = fechaLocalAIso(texto);
  if (!iso) return 'La fecha no es válida.';
  const elegida = new Date(iso).getTime();
  const carga = cargaIso ? new Date(cargaIso).getTime() : ahora.getTime();
  if (elegida > carga + TOLERANCIA_MS) {
    return cargaIso ? 'No puede ser posterior a la carga.' : 'No puede ser posterior a este momento.';
  }
  if (elegida < carga - DIAS_HORA_FALLA * MS_DIA) {
    return cargaIso
      ? `No puede ser de más de ${DIAS_HORA_FALLA} días antes de la carga.`
      : `No puede ser de más de ${DIAS_HORA_FALLA} días atrás.`;
  }
  return null;
}

/** La hora de la falla más temprana que se puede elegir: 7 días antes de la carga (o de ahora). */
export function minimoHoraFalla(cargaIso?: string | null, ahora: Date = new Date()): Date {
  const carga = cargaIso ? new Date(cargaIso).getTime() : ahora.getTime();
  return new Date(carga - DIAS_HORA_FALLA * MS_DIA);
}

/** true si la detención empezó con la falla: al corregir la hora, se mueve con ella (D-043). */
function sigueALaFalla(p: { desde: string }, fechaFalla: string | null | undefined): boolean {
  return !!fechaFalla && new Date(p.desde).getTime() === new Date(fechaFalla).getTime();
}

/** true si corregir la hora de la falla también corrige el inicio de una parada (D-043). */
export function corrigeInicioDeParada(detalle: {
  fecha_falla?: string | null;
  periodos_detencion?: Array<{ desde: string }> | null;
}): boolean {
  return (detalle.periodos_detencion ?? []).some((p) => sigueALaFalla(p, detalle.fecha_falla));
}

/**
 * La hora de la falla más tardía al corregirla (HF1, 1.5): la carga, el inicio del trabajo
 * o el comienzo de la primera detención, la que sea antes. La parada que empezó con la falla
 * se mueve con ella (D-043): no cuenta su comienzo, sino su fin.
 */
export function maximoHoraFalla(detalle: {
  fecha_creacion: string;
  fecha_falla?: string | null;
  fecha_inicio?: string | null;
  periodos_detencion?: Array<{ desde: string; hasta?: string | null }> | null;
}): string {
  let resultado = detalle.fecha_creacion;
  let minMs = new Date(detalle.fecha_creacion).getTime();
  const candidatos = [
    detalle.fecha_inicio,
    ...(detalle.periodos_detencion ?? []).map((p) =>
      sigueALaFalla(p, detalle.fecha_falla) ? p.hasta ?? null : p.desde
    ),
  ];
  for (const c of candidatos) {
    if (!c) continue;
    const ms = new Date(c).getTime();
    if (ms < minMs) {
      minMs = ms;
      resultado = c;
    }
  }
  return resultado;
}
