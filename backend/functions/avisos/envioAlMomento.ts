import { AsyncLocalStorage } from 'node:async_hooks';
import type { MiddlewareHandler } from 'hono';
import { procesarEnvios } from './procesarEnvios.ts';
import type { TiemposSmtp } from './transporteEmail.ts';

/**
 * CP1, 1 (D-042): los mails de un pedido se mandan en el momento, antes de responder.
 *
 * `encolarEnvios` anota acá los ids que encola. Al terminar el manejador, si el pedido salió
 * bien, el middleware los manda con un presupuesto corto; lo que no alcance, o falle, queda
 * PENDIENTE para el disparador. Un envío de una transacción que hizo rollback no existe, así
 * que procesarEnvios no lo encuentra: nunca se manda nada que no se haya confirmado.
 */

/** CP1, 1.3: como máximo 8 segundos en total para los mails de un pedido. */
export const PRESUPUESTO_ENVIO_PEDIDO_MS = 8000;

/** Más cortos que los del disparador: hay alguien esperando la respuesta. */
export const TIEMPOS_SMTP_PEDIDO: TiemposSmtp = { conexionMs: 5000, saludoMs: 5000, socketMs: 8000 };

interface ContextoEnvios {
  ids: number[];
}

const contexto = new AsyncLocalStorage<ContextoEnvios>();

/** Anota los envíos encolados en el pedido en curso. Fuera de un pedido (por ejemplo, el servidor local), no hace nada. */
export function anotarEnvios(ids: number[]): void {
  const ctx = contexto.getStore();
  if (ctx && ids.length > 0) ctx.ids.push(...ids);
}

/**
 * Middleware de Hono. Se manda antes de responder, nunca en segundo plano después (CP1, 1.5:
 * en Neon Functions la ejecución puede congelarse apenas sale la respuesta).
 */
export function enviarAlTerminar(presupuestoMs = PRESUPUESTO_ENVIO_PEDIDO_MS): MiddlewareHandler {
  return (c, next) =>
    contexto.run({ ids: [] }, async () => {
      await next();
      const ids = contexto.getStore()?.ids ?? [];
      // Si el pedido falló, no se manda nada: lo que haya quedado confirmado lo manda el disparador
      if (ids.length === 0 || c.res.status >= 400) return;
      try {
        await procesarEnvios({ ids, limite: ids.length, presupuestoMs, tiempos: TIEMPOS_SMTP_PEDIDO });
      } catch (err) {
        // CP1, 1.4: un mail que falla no hace fallar el pedido
        console.error('No se pudieron mandar los avisos del pedido:', err);
      }
    });
}
