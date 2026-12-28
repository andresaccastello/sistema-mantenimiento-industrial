import type { TareaIntervencion } from '../api/tipos';

/**
 * CO1, 8.4: un repuesto previsto en una tarea sin hacer se carga como usado al marcarla. Si se
 * usara también al recibirlo, o a mano, se contaría dos veces.
 */

type TareaConPrevistos = Pick<TareaIntervencion, 'accion' | 'hecha' | 'repuestos_previstos'>;

/** La primera tarea sin hacer (en el orden de la intervención) que tiene previsto el repuesto, o null. */
export function tareaConPrevisto(
  tareas: TareaConPrevistos[] | undefined,
  repuestoId: number | null | undefined
): string | null {
  if (!tareas || repuestoId === null || repuestoId === undefined) return null;
  const tarea = tareas.find((t) => !t.hecha && t.repuestos_previstos.some((p) => p.repuesto.id === repuestoId));
  return tarea ? tarea.accion : null;
}

/** El mismo texto que el 422 REPUESTO_PREVISTO de la API. */
export function textoRepuestoPrevisto(tarea: string): string {
  return `Está previsto en la tarea «${tarea}»: se carga como usado cuando la marcás como hecha.`;
}
