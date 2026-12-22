import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { pool } from '../functions/db.ts';
import { clienteSano } from './conexion.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Identificación estricta de la rama de Neon
const dbUrl = process.env.DATABASE_URL || '';
const testBranchId = process.env.NEON_TEST_BRANCH_ID;

if (!testBranchId || !dbUrl.includes(testBranchId) || dbUrl.includes('ep-broad-fog-b5p3znyl')) {
  console.error('===============================================================');
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 032 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

/**
 * Crea, dentro de la transacción abierta, una planta, un sector, una máquina y un usuario.
 * Todo se revierte con el ROLLBACK de la prueba.
 */
async function crearBase(client: pg.PoolClient) {
  const suf = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const resPl = await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`PL_M32_${suf}`]);
  const resS = await client.query(
    'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id',
    [`S_M32_${suf}`, resPl.rows[0].id]
  );
  const resM = await client.query(
    'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
    [`M32_${suf}`, `Maquina M32 ${suf}`, resS.rows[0].id]
  );
  const resU = await client.query(
    `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
     VALUES ($1, 'Persona', 'M32', 'x', (SELECT id FROM perfiles WHERE nombre = 'OPERARIO'), TRUE, 1) RETURNING id`,
    [`U_M32_${suf}`]
  );
  const tipos = await client.query(`SELECT codigo, id FROM tipos_intervencion WHERE codigo IN ('CORRECTIVO', 'PREVENTIVO')`);
  const tipo = Object.fromEntries(tipos.rows.map((r) => [r.codigo, r.id]));
  return { maquinaId: resM.rows[0].id, usuarioId: resU.rows[0].id, correctivo: tipo.CORRECTIVO, preventivo: tipo.PREVENTIVO };
}

test('Migración 032 — La hora de la falla (M32-01 a M32-05)', async (t) => {
  let client = await pool.connect();

  try {
    const leer = (archivo: string) => fs.readFileSync(path.resolve(__dirname, `../../database/migrations/${archivo}`), 'utf-8');
    const sql032 = leer('032_hora_falla.sql');
    const sql011 = leer('011_tiempos.sql');
    const sinTransaccion = (sql: string) => sql.replace(/^\s*BEGIN;\s*$/m, '').replace(/^\s*COMMIT;\s*$/m, '');
    const vistaCuentaDesdeLaFalla = async () => {
      const r = await client.query(`SELECT pg_get_viewdef('v_intervencion_tiempos'::regclass) AS def`);
      return /fecha_falla/.test(r.rows[0].def);
    };

    // =========================================================================
    await t.test('M32-01: Se aplica dos veces sin error', async () => {
      await client.query(sql032);
      await client.query(sql032);
      assert.ok(await vistaCuentaDesdeLaFalla());
    });

    // =========================================================================
    await t.test('M32-02: Reaplicar la 011 no vuelve a la vista vieja', async () => {
      await client.query(sql011);
      assert.ok(await vistaCuentaDesdeLaFalla(), 'La 011 no toca la vista si ya existe fecha_falla');
      await client.query(sql032);
      assert.ok(await vistaCuentaDesdeLaFalla());
    });

    // =========================================================================
    await t.test('M32-03: La columna y sus dos CHECK (dentro de una transacción que se revierte)', async () => {
      const col = await client.query(
        `SELECT data_type, is_nullable FROM information_schema.columns
         WHERE table_name = 'intervenciones' AND column_name = 'fecha_falla'`
      );
      assert.deepStrictEqual(col.rows, [{ data_type: 'timestamp with time zone', is_nullable: 'YES' }]);
      const cks = await client.query(
        `SELECT conname, convalidated FROM pg_constraint
         WHERE conrelid = 'intervenciones'::regclass AND conname IN ('ck_intervenciones_fecha_falla', 'ck_intervenciones_inicio_falla')
         ORDER BY conname`
      );
      assert.deepStrictEqual(cks.rows, [
        { conname: 'ck_intervenciones_fecha_falla', convalidated: true },
        { conname: 'ck_intervenciones_inicio_falla', convalidated: true },
      ]);

      await client.query('BEGIN');
      try {
        const b = await crearBase(client);
        const intentar = async (fechaFalla: string, fechaInicio: string | null) => {
          await client.query('SAVEPOINT m32');
          try {
            await client.query(
              `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado,
                                           fecha_creacion, fecha_falla, fecha_inicio, responsable_usuario_id)
               VALUES ($1, $2, $3, 'Prueba M32', $4, NOW(), NOW() - $5::interval, NOW() - $6::interval, $7)`,
              [b.maquinaId, b.correctivo, b.usuarioId, fechaInicio ? 'EN_PROCESO' : 'PENDIENTE', fechaFalla, fechaInicio, fechaInicio ? b.usuarioId : null]
            );
            await client.query('RELEASE SAVEPOINT m32');
            return null;
          } catch (err: any) {
            await client.query('ROLLBACK TO SAVEPOINT m32');
            return err.constraint as string;
          }
        };
        assert.strictEqual(await intentar('2 hours', null), null);
        assert.strictEqual(await intentar('0 seconds', null), null, 'Igual a la carga');
        assert.strictEqual(await intentar('-1 minute', null), 'ck_intervenciones_fecha_falla', 'Posterior a la carga');
        assert.strictEqual(await intentar('2 hours', '1 hour'), null, 'Inicio después de la falla');
        assert.strictEqual(await intentar('2 hours', '2 hours'), null, 'Inicio a la hora de la falla');
        assert.strictEqual(await intentar('2 hours', '3 hours'), 'ck_intervenciones_inicio_falla', 'Inicio antes de la falla');
      } finally {
        await client.query('ROLLBACK');
      }
    });

    // =========================================================================
    await t.test('M32-04: Las correctivas existentes toman la hora de carga y las preventivas quedan en NULL', async () => {
      await client.query('BEGIN');
      try {
        const b = await crearBase(client);
        const insertar = async (tipo: unknown) =>
          (await client.query(
            `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, fecha_creacion)
             VALUES ($1, $2, $3, 'Previa a la 032', NOW() - INTERVAL '3 days') RETURNING id`,
            [b.maquinaId, tipo, b.usuarioId]
          )).rows[0].id;
        const corr = await insertar(b.correctivo);
        const prev = await insertar(b.preventivo);
        // Una correctiva que ya tenía hora de la falla no se toca
        const conHora = await insertar(b.correctivo);
        await client.query(`UPDATE intervenciones SET fecha_falla = fecha_creacion - INTERVAL '1 hour' WHERE id = $1`, [conHora]);

        await client.query(sinTransaccion(sql032));

        const r = await client.query(
          `SELECT id, fecha_falla = fecha_creacion AS igual, fecha_falla IS NULL AS nula,
                  fecha_falla = fecha_creacion - INTERVAL '1 hour' AS una_hora
           FROM intervenciones WHERE id = ANY($1) ORDER BY id`,
          [[corr, prev, conHora]]
        );
        const por = Object.fromEntries(r.rows.map((x) => [String(x.id), x]));
        assert.strictEqual(por[String(corr)].igual, true);
        assert.strictEqual(por[String(prev)].nula, true);
        assert.strictEqual(por[String(conHora)].una_hora, true);
      } finally {
        await client.query('ROLLBACK');
      }
    });

    // =========================================================================
    await t.test('M32-05: La espera y el tiempo total se cuentan desde la falla; sin falla, desde la carga', async () => {
      await client.query('BEGIN');
      try {
        const b = await crearBase(client);
        const insertar = async (tipo: unknown, falla: string | null) =>
          (await client.query(
            `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado,
                                         fecha_creacion, fecha_falla, fecha_inicio, fecha_finalizacion, responsable_usuario_id,
                                         trabajo_realizado, ejecucion)
             VALUES ($1, $2, $3, 'Prueba M32', 'FINALIZADA', NOW() - INTERVAL '4 hours', NOW() - $4::interval,
                     NOW() - INTERVAL '3 hours', NOW() - INTERVAL '1 hour', $3, 'Trabajo M32', 'INTERNA') RETURNING id`,
            [b.maquinaId, tipo, b.usuarioId, falla]
          )).rows[0].id;
        const tarde = await insertar(b.correctivo, '6 hours');
        const preventiva = await insertar(b.preventivo, null);
        const r = await client.query(
          `SELECT intervencion_id, espera_minutos, tiempo_total_minutos FROM v_intervencion_tiempos
           WHERE intervencion_id = ANY($1) ORDER BY intervencion_id`,
          [[tarde, preventiva]]
        );
        const por = Object.fromEntries(r.rows.map((x) => [String(x.intervencion_id), x]));
        // Correctiva cargada 2 horas tarde: espera 3 h (falla 6 h atrás, inicio 3 h atrás) y total 5 h
        assert.strictEqual(por[String(tarde)].espera_minutos, 180);
        assert.strictEqual(por[String(tarde)].tiempo_total_minutos, 300);
        // Preventiva: desde la carga, como siempre (1 h y 3 h)
        assert.strictEqual(por[String(preventiva)].espera_minutos, 60);
        assert.strictEqual(por[String(preventiva)].tiempo_total_minutos, 180);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
