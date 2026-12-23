/**
 * CF1: los encabezados del Worker, aparte de index.ts porque Workers toma cada `export` con nombre
 * del módulo principal como un punto de entrada.
 */

/** Los mismos tres que `vercel.json`. `_headers` no se aplica a lo que responde el Worker. */
export const ENCABEZADOS_SEGURIDAD: Readonly<Record<string, string>> = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

/** Identifica al disparador interno de Neon: desde el navegador nunca puede llegar. */
export const ENCABEZADO_DISPARADOR = 'x-neon-trigger-invocation-id';
