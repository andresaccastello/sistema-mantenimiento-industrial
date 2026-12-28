import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../functions/db.ts';
import { clienteSano } from './conexion.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Identificación estricta de la rama de Neon
const dbUrl = process.env.DATABASE_URL || '';
const testBranchId = process.env.NEON_TEST_BRANCH_ID;

if (!testBranchId || !dbUrl.includes(testBranchId) || dbUrl.includes('ep-broad-fog-b5p3znyl')) {
  console.error('===============================================================');
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 036 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

test('Migración 036 — Asignar los costos recibidos (M36-01 a M36-02)', async (t) => {
  let client = await pool.connect();

  try {
    const sql036 = fs.readFileSync(path.resolve(__dirname, '../../database/migrations/036_asignar_costos.sql'), 'utf-8');

    // =========================================================================
    await t.test('M36-01: Se aplica dos veces sin error, y la vista existe', async () => {
      await client.query(sql036);
      await client.query(sql036);
      const r = await client.query(`SELECT to_regclass('public.v_gastos_intervencion') IS NOT NULL AS vista`);
      assert.strictEqual(r.rows[0].vista, true);
      const cols = await client.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'v_gastos_intervencion' ORDER BY ordinal_position`
      );
      assert.deepStrictEqual(cols.rows.map((c) => c.column_name), [
        'intervencion_id', 'origen', 'origen_id', 'tipo', 'importe', 'fecha',
        'repuesto_id', 'proveedor_id', 'usuario_id', 'horas', 'cantidad',
      ]);
    });

    // =========================================================================
    await t.test('M36-02: La vista suma lo mismo que la cuenta de antes, en todas las intervenciones', async () => {
      const r = await client.query(
        `WITH antes AS (
           SELECT i.id,
                  (SELECT COALESCE(SUM(ROUND(ir.cantidad * ir.costo_unitario_aplicado, 2)), 0)
                     FROM intervencion_repuestos ir WHERE ir.intervencion_id = i.id AND ir.anulado_en IS NULL) AS repuestos,
                  (SELECT COALESCE(SUM(ic.importe) FILTER (WHERE ic.tipo = 'MANO_OBRA'), 0)
                     FROM intervencion_costos ic WHERE ic.intervencion_id = i.id AND ic.anulado_en IS NULL) AS mano_obra,
                  (SELECT COALESCE(SUM(ic.importe), 0)
                     FROM intervencion_costos ic WHERE ic.intervencion_id = i.id AND ic.anulado_en IS NULL) AS renglones
           FROM intervenciones i
         ),
         vista AS (
           SELECT i.id,
                  COALESCE(SUM(g.importe) FILTER (WHERE g.tipo = 'REPUESTOS'), 0) AS repuestos,
                  COALESCE(SUM(g.importe) FILTER (WHERE g.tipo = 'MANO_OBRA'), 0) AS mano_obra,
                  COALESCE(SUM(g.importe), 0) AS total
           FROM intervenciones i
           LEFT JOIN v_gastos_intervencion g ON g.intervencion_id = i.id
           GROUP BY i.id
         )
         SELECT count(*)::int AS intervenciones,
                count(*) FILTER (WHERE a.repuestos <> v.repuestos OR a.mano_obra <> v.mano_obra
                                    OR a.repuestos + a.renglones <> v.total)::int AS distintas
         FROM antes a JOIN vista v ON v.id = a.id`
      );
      assert.strictEqual(r.rows[0].distintas, 0, `De ${r.rows[0].intervenciones} intervenciones`);
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
