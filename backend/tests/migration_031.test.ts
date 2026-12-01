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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 031 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

test('Migración 031 — Aviso de tareas de rutina no hechas (M31-01 a M31-03)', async (t) => {
  let client = await pool.connect();

  try {
    const leer = (archivo: string) => fs.readFileSync(path.resolve(__dirname, `../../database/migrations/${archivo}`), 'utf-8');
    const sql031 = leer('031_aviso_rutinas.sql');
    const sql015 = leer('015_avisos_email.sql');

    /** Si el CHECK de tipo_evento acepta el tipo nuevo: una fila de prueba, que se revierte. */
    const aceptaTipoNuevo = async (): Promise<boolean> => {
      await client.query('BEGIN');
      try {
        await client.query(
          `INSERT INTO notificacion_reglas (tipo_evento, canal, modo) VALUES ('RUTINAS_NO_HECHAS', 'EMAIL', 'NUNCA')`
        );
        return true;
      } catch (err) {
        assert.match(String((err as Error).message), /ck_notificacion_reglas_tipo_evento/);
        return false;
      } finally {
        await client.query('ROLLBACK');
      }
    };

    // =========================================================================
    await t.test('M31-01: Se aplica dos veces sin error, con la columna rutinas_revisadas_el', async () => {
      await client.query(sql031);
      await client.query(sql031);
      const col = await client.query(
        `SELECT data_type, is_nullable FROM information_schema.columns
         WHERE table_name = 'configuracion_sistema' AND column_name = 'rutinas_revisadas_el'`
      );
      assert.deepStrictEqual(col.rows, [{ data_type: 'date', is_nullable: 'YES' }]);
    });

    // =========================================================================
    await t.test('M31-02: Acepta RUTINAS_NO_HECHAS y sigue rechazando un tipo inventado; no agrega reglas de mail', async () => {
      assert.strictEqual(await aceptaTipoNuevo(), true);
      await client.query('BEGIN');
      try {
        await assert.rejects(
          client.query(`INSERT INTO notificacion_reglas (tipo_evento, canal, modo) VALUES ('EVENTO_FALSO', 'EMAIL', 'NUNCA')`),
          /ck_notificacion_reglas_tipo_evento/
        );
      } finally {
        await client.query('ROLLBACK');
      }
      const reglas = await client.query(`SELECT count(*)::int AS n FROM notificacion_reglas WHERE tipo_evento = 'RUTINAS_NO_HECHAS'`);
      assert.strictEqual(reglas.rows[0].n, 0, 'Nunca por mail: el tipo no tiene reglas');
    });

    // =========================================================================
    await t.test('M31-03: Reaplicar la 015, que borra y recrea el CHECK, no saca el tipo nuevo', async () => {
      await client.query(sql015);
      assert.strictEqual(await aceptaTipoNuevo(), true, 'Después de la 015');
      await client.query(sql031);
      assert.strictEqual(await aceptaTipoNuevo(), true, 'Y de nuevo la 031');
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
