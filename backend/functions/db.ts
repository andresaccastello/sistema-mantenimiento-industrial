import pg from 'pg';
const { Pool } = pg;

/**
 * La cadena de conexión con `sslmode=verify-full` explícito. La que inyecta Neon trae
 * `sslmode=require`, y pg avisa en cada arranque que lo trata como `verify-full` (en los logs de
 * Neon sale como ERROR). Se interpreta la URL y se sobrescribe el parámetro: si ya venía, queda uno
 * solo. Si la cadena no se puede interpretar como URL, se usa tal cual (pg dará su propio error).
 */
export function conSslVerifyFull(cadena: string | undefined): string | undefined {
  if (!cadena) return cadena;
  try {
    const url = new URL(cadena);
    url.searchParams.set('sslmode', 'verify-full');
    return url.toString();
  } catch {
    return cadena;
  }
}

// Exportamos un pool singleton
export const pool = new Pool({
  connectionString: conSslVerifyFull(process.env.DATABASE_URL),
  ssl: true, // Habilitamos SSL sin omitir validación de certificados
  keepAlive: true,
});

/** Una conexión cortada: se avisa con el código, nunca con la cadena de conexión ni el error entero. */
function avisar(err: Error & { code?: string }): void {
  console.error(`[base] Se cortó una conexión (${err.code ?? err.message}); se descarta.`);
}

// Las conexiones inactivas dentro del pool
pool.on('error', avisar);
// Las tomadas con pool.connect(): queda puesto en cada conexión nueva, durante toda su vida
pool.on('connect', (cliente) => cliente.on('error', avisar));
