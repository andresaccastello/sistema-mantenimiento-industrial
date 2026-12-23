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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 033 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

test('Migración 033 — Fotos en las intervenciones (M33-01 a M33-03)', async (t) => {
  let client = await pool.connect();

  try {
    const sql033 = fs.readFileSync(path.resolve(__dirname, '../../database/migrations/033_fotos_intervencion.sql'), 'utf-8');

    // =========================================================================
    await t.test('M33-01: Se aplica dos veces sin error', async () => {
      await client.query(sql033);
      await client.query(sql033);
      const r = await client.query(`SELECT to_regclass('public.intervencion_fotos') IS NOT NULL AS existe`);
      assert.strictEqual(r.rows[0].existe, true);
    });

    // =========================================================================
    await t.test('M33-02: Las columnas, la FK, el índice y la clave única', async () => {
      const cols = await client.query(
        `SELECT column_name, is_nullable, column_default FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'intervencion_fotos' ORDER BY ordinal_position`
      );
      assert.deepStrictEqual(
        cols.rows.map((c) => c.column_name),
        ['id', 'intervencion_id', 'clave', 'nombre_archivo', 'tipo_mime', 'tamano_bytes', 'estado', 'creado_por_usuario_id', 'creado_en']
      );
      assert.ok(cols.rows.every((c) => c.is_nullable === 'NO'), 'Ninguna columna es nula');
      assert.match(cols.rows.find((c) => c.column_name === 'estado').column_default, /PENDIENTE/);

      const fks = await client.query(
        `SELECT ccu.table_name AS destino FROM information_schema.table_constraints tc
         JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
         WHERE tc.table_name = 'intervencion_fotos' AND tc.constraint_type = 'FOREIGN KEY' ORDER BY 1`
      );
      assert.deepStrictEqual(fks.rows.map((r) => r.destino), ['intervenciones', 'usuarios']);

      const idx = await client.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'intervencion_fotos' ORDER BY 1`);
      const nombres = idx.rows.map((r) => r.indexname);
      assert.ok(nombres.includes('idx_intervencion_fotos_intervencion'));
      assert.ok(nombres.includes('uq_intervencion_fotos_clave'));
    });

    // =========================================================================
    await t.test('M33-03: Los CHECK de tipo, estado y tamaño (dentro de una transacción que se revierte)', async () => {
      await client.query('BEGIN');
      try {
        const suf = `${Date.now()}`;
        const pl = (await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`PL_M33_${suf}`])).rows[0].id;
        const s = (await client.query('INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`S_M33_${suf}`, pl])).rows[0].id;
        const m = (await client.query(
          'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
          [`M33_${suf}`, `Maquina M33 ${suf}`, s]
        )).rows[0].id;
        const u = (await client.query(
          `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
           VALUES ($1, 'Persona', 'M33', 'x', (SELECT id FROM perfiles WHERE nombre = 'OPERARIO'), TRUE, 1) RETURNING id`,
          [`U_M33_${suf}`]
        )).rows[0].id;
        const i = (await client.query(
          `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado)
           VALUES ($1, (SELECT id FROM tipos_intervencion WHERE codigo = 'CORRECTIVO'), $2, 'Falla M33', 'PENDIENTE') RETURNING id`,
          [m, u]
        )).rows[0].id;

        let n = 0;
        const insertar = async (cambios: Record<string, unknown> = {}) => {
          n++;
          const v = { tipo_mime: 'image/jpeg', tamano_bytes: 100, estado: undefined as unknown, ...cambios };
          await client.query('SAVEPOINT intento');
          try {
            const r = await client.query(
              `INSERT INTO intervencion_fotos (intervencion_id, clave, nombre_archivo, tipo_mime, tamano_bytes, creado_por_usuario_id${v.estado !== undefined ? ', estado' : ''})
               VALUES ($1, $2, 'foto.jpg', $3, $4, $5${v.estado !== undefined ? ', $6' : ''}) RETURNING estado`,
              [i, `intervenciones/${i}/m33-${suf}-${n}.jpg`, v.tipo_mime, v.tamano_bytes, u, ...(v.estado !== undefined ? [v.estado] : [])]
            );
            await client.query('RELEASE SAVEPOINT intento');
            return { ok: true, estado: r.rows[0].estado as string, codigo: null as string | null };
          } catch (error: any) {
            await client.query('ROLLBACK TO SAVEPOINT intento');
            return { ok: false, estado: null, codigo: error.constraint as string | null };
          }
        };

        assert.deepStrictEqual(await insertar(), { ok: true, estado: 'PENDIENTE', codigo: null }, 'Por omisión, PENDIENTE');
        for (const tipo of ['image/png', 'image/webp']) assert.strictEqual((await insertar({ tipo_mime: tipo })).ok, true, tipo);
        assert.strictEqual((await insertar({ tipo_mime: 'application/pdf' })).codigo, 'ck_intervencion_fotos_tipo');
        assert.strictEqual((await insertar({ estado: 'LISTO' })).ok, true);
        assert.strictEqual((await insertar({ estado: 'BORRADO' })).codigo, 'ck_intervencion_fotos_estado');
        assert.strictEqual((await insertar({ tamano_bytes: 0 })).codigo, 'ck_intervencion_fotos_tamano');
      } finally {
        await client.query('ROLLBACK');
      }
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
