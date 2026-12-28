// Las suites viejas que cargan usos a mano (repuestos de la intervención, costos) esperan la
// función de requerimientos apagada: con compras_email cargado, la CO1 (8.3) pide el motivo.
// apagarCompras() guarda compras_email, lo vacía y devuelve con qué restaurarlo. No muestra el
// email. Solo en la rama de pruebas de Neon.
import pg from 'pg';

function conectar() {
  const url = process.env.DATABASE_URL || '';
  const rama = process.env.NEON_TEST_BRANCH_ID;
  if (!rama || !url.includes(rama) || url.includes('ep-broad-fog-b5p3znyl')) {
    throw new Error('compras_email solo se vacía en la rama de pruebas de Neon');
  }
  return new pg.Client({ connectionString: url, ssl: true });
}

/** Vacía compras_email y devuelve la función que lo deja como estaba (se puede llamar más de una vez). */
export async function apagarCompras() {
  let guardado = null;
  const client = conectar();
  await client.connect();
  try {
    const existe = await client.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'configuracion_sistema' AND column_name = 'compras_email'`
    );
    if (existe.rowCount > 0) {
      const fila = (await client.query('SELECT compras_email, actualizado_en FROM configuracion_sistema WHERE id = 1')).rows[0];
      if (fila && fila.compras_email !== null) {
        guardado = { compras_email: fila.compras_email, actualizado_en: fila.actualizado_en };
        await client.query('UPDATE configuracion_sistema SET compras_email = NULL, actualizado_en = $1 WHERE id = 1', [
          fila.actualizado_en,
        ]);
      }
    }
  } finally {
    await client.end();
  }

  let restaurado = false;
  async function restaurar() {
    if (restaurado || guardado === null) return { habia: guardado !== null, restaurado };
    const c = conectar();
    await c.connect();
    try {
      await c.query('UPDATE configuracion_sistema SET compras_email = $1, actualizado_en = $2 WHERE id = 1', [
        guardado.compras_email,
        guardado.actualizado_en,
      ]);
      restaurado = true;
    } finally {
      await c.end();
    }
    return { habia: true, restaurado };
  }
  return { habia: guardado !== null, restaurar };
}
