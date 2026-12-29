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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 037 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

test('Migración 037 — Los remitentes de los costos (M37-01 a M37-03)', async (t) => {
  let client = await pool.connect();

  try {
    const sql037 = fs.readFileSync(path.resolve(__dirname, '../../database/migrations/037_remitentes_de_costos.sql'), 'utf-8');

    // =========================================================================
    await t.test('M37-01: Se aplica dos veces sin error y no cambia lo que ya hay', async () => {
      await client.query(sql037);
      const foto = async () => (await client.query('SELECT row_to_json(c) AS f FROM configuracion_sistema c')).rows.map((r) => r.f);
      const antes = await foto();
      await client.query(sql037);
      assert.ok(antes.length > 0, 'Hay configuración');
      assert.deepStrictEqual(await foto(), antes);
    });

    // =========================================================================
    await t.test('M37-02: La columna es text[], no nula y vacía por omisión', async () => {
      const r = await client.query(
        `SELECT data_type, udt_name, is_nullable, column_default FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'configuracion_sistema' AND column_name = 'costos_remitentes'`
      );
      assert.deepStrictEqual(r.rows, [
        { data_type: 'ARRAY', udt_name: '_text', is_nullable: 'NO', column_default: "'{}'::text[]" },
      ]);
    });

    // =========================================================================
    await t.test('M37-03: Entran 5 y no 6, tampoco después de reaplicarla', async () => {
      const poner = async (cantidad: number) => {
        await client.query('BEGIN');
        try {
          await client.query('UPDATE configuracion_sistema SET costos_remitentes = $1 WHERE id = 1', [
            Array.from({ length: cantidad }, (_, i) => `r${i}@sistema.test`),
          ]);
          return 'entra';
        } catch (error) {
          return (error as { constraint?: string }).constraint;
        } finally {
          await client.query('ROLLBACK');
        }
      };
      assert.strictEqual(await poner(0), 'entra');
      assert.strictEqual(await poner(5), 'entra');
      assert.strictEqual(await poner(6), 'ck_configuracion_costos_remitentes');
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
