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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 039 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

const leer = (nombre: string) => fs.readFileSync(path.resolve(__dirname, '../../database/migrations', nombre), 'utf-8');
/** Sin su BEGIN y su COMMIT, para aplicarla dentro de la transacción de la prueba. */
const sinTransaccion = (sql: string) => sql.replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');

const RESTRICCION = 'ck_intervenciones_ejecucion';

test('Migración 039 — Personal propio y externo (M39-01 a M39-03)', async (t) => {
  let client = await pool.connect();

  try {
    const sql039 = leer('039_ejecucion_mixta.sql');

    /** Una intervención propia, en una transacción que siempre se deshace. */
    async function conIntervencion(hacer: (id: number) => Promise<void>) {
      const suf = Date.now();
      const id = async (sql: string, valores: unknown[]) => Number((await client.query(sql, valores)).rows[0].id);
      await client.query('BEGIN');
      try {
        const planta = await id('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`M39_PL_${suf}`]);
        const sector = await id('INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`M39_S_${suf}`, planta]);
        const maquina = await id('INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id', [`M39-${suf}`, 'Máquina M39', sector]);
        const usuario = await id(
          `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo)
           VALUES ($1, 'M39', 'Prueba', 'x', (SELECT id FROM perfiles WHERE nombre = 'ADMINISTRADOR'), TRUE) RETURNING id`,
          [`M39_${suf}`]
        );
        await hacer(
          await id(
            `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado, fecha_inicio, responsable_usuario_id)
             VALUES ($1, (SELECT id FROM tipos_intervencion ORDER BY id LIMIT 1), $2, 'Intervención M39', 'EN_PROCESO', NOW(), $2) RETURNING id`,
            [maquina, usuario]
          )
        );
      } finally {
        await client.query('ROLLBACK');
      }
    }

    /** El nombre de la restricción que lo rechaza, o null si entra. */
    async function poner(id: number, valor: string | null): Promise<string | null> {
      await client.query('SAVEPOINT caso');
      try {
        await client.query('UPDATE intervenciones SET ejecucion = $1 WHERE id = $2', [valor, id]);
        await client.query('RELEASE SAVEPOINT caso');
        return null;
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT caso');
        return (error as { constraint?: string }).constraint ?? String(error);
      }
    }

    await t.test('M39-01: Se aplica dos veces sin error y no cambia ninguna intervención', async () => {
      await client.query(sql039);
      const foto = async () =>
        (await client.query(`SELECT md5(COALESCE(string_agg(row_to_json(i)::text, '|' ORDER BY i.id), '')) AS h FROM intervenciones i`)).rows[0].h;
      const antes = await foto();
      await client.query(sql039);
      assert.strictEqual(await foto(), antes);
    });

    await t.test('M39-02: Entran los tres valores y el nulo; otro, no', async () => {
      await conIntervencion(async (id) => {
        for (const v of ['INTERNA', 'EXTERNA', 'MIXTA', null]) assert.strictEqual(await poner(id, v), null, String(v));
        for (const v of ['OTRA', 'mixta', '']) assert.strictEqual(await poner(id, v), RESTRICCION, v);
      });
    });

    await t.test('M39-03: Reaplicar la 003 no la vuelve atrás, con una mixta cargada', async () => {
      await conIntervencion(async (id) => {
        assert.strictEqual(await poner(id, 'MIXTA'), null);
        await client.query(sinTransaccion(leer('003_intervenciones_schema.sql')));
        assert.strictEqual(await poner(id, 'MIXTA'), null);
        await client.query(sinTransaccion(sql039));
        const r = await client.query('SELECT convalidated FROM pg_constraint WHERE conname = $1', [RESTRICCION]);
        assert.deepStrictEqual(r.rows, [{ convalidated: true }]);
      });
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
