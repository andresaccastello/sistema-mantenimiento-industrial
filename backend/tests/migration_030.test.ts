import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 030 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

const CHECK = 'ck_intervencion_costos_zz_mo_interna';

/**
 * Crea, dentro de la transacción abierta, una planta, un sector, una máquina, una persona,
 * un proveedor y una intervención. Todo se revierte con ROLLBACK.
 */
async function crearBase(client: pg.PoolClient) {
  const suf = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const perfil = (await client.query(`SELECT id FROM perfiles WHERE nombre = 'OPERARIO'`)).rows[0].id;
  const tipo = (await client.query('SELECT id FROM tipos_intervencion ORDER BY id LIMIT 1')).rows[0].id;
  const pl = (await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`PL_M30_${suf}`])).rows[0].id;
  const s = (
    await client.query('INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`S_M30_${suf}`, pl])
  ).rows[0].id;
  const m = (
    await client.query('INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id', [
      `M30_${suf}`,
      `Maquina M30 ${suf}`,
      s,
    ])
  ).rows[0].id;
  const usuarioId = Number(
    (
      await client.query(
        `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
         VALUES ($1, 'Persona', 'M30', 'x', $2, TRUE, 1) RETURNING id`,
        [`U_M30_${suf}`, perfil]
      )
    ).rows[0].id
  );
  const proveedorId = Number((await client.query('INSERT INTO proveedores (nombre) VALUES ($1) RETURNING id', [`Prov M30 ${suf}`])).rows[0].id);
  const intervencionId = Number(
    (
      await client.query(
        `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion)
         VALUES ($1, $2, $3, 'Prueba M30') RETURNING id`,
        [m, tipo, usuarioId]
      )
    ).rows[0].id
  );
  return { usuarioId, proveedorId, intervencionId };
}

test('Migración 030 — Mano de obra interna sin costo (M30-01 a M30-03)', async (t) => {
  let client = await pool.connect();

  try {
    const sql030 = fs.readFileSync(path.resolve(__dirname, '../../database/migrations/030_mano_obra_interna.sql'), 'utf-8');
    // El cuerpo, sin su BEGIN ni su COMMIT, para correrlo dentro de la transacción de la prueba
    const cuerpo030 = sql030.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '');

    const insertar = (
      intervencionId: number,
      registra: number,
      campos: { importe: number; usuario_id?: number; proveedor_id?: number; horas: number; valor_hora?: number }
    ) =>
      client.query(
        `INSERT INTO intervencion_costos (intervencion_id, tipo, descripcion, importe, usuario_id, proveedor_id, horas, valor_hora, registrado_por_usuario_id)
         VALUES ($1, 'MANO_OBRA', 'Renglón M30', $2, $3, $4, $5, $6, $7) RETURNING id`,
        [intervencionId, campos.importe, campos.usuario_id ?? null, campos.proveedor_id ?? null, campos.horas, campos.valor_hora ?? null, registra]
      );

    // =========================================================================
    await t.test('M30-01: Se aplica dos veces sin error, y el CHECK queda', async () => {
      await client.query(sql030);
      await client.query(sql030);
      const r = await client.query(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conrelid = 'intervencion_costos'::regclass AND conname = $1`,
        [CHECK]
      );
      assert.strictEqual(r.rows.length, 1, 'Un solo CHECK con ese nombre');
      assert.match(r.rows[0].def, /usuario_id IS NULL/);
      assert.match(r.rows[0].def, /importe = \(?0/);
      assert.match(r.rows[0].def, /valor_hora IS NULL/);
    });

    // =========================================================================
    await t.test('M30-02: Deja en 0 un renglón interno con importe y recalcula la intervención', async () => {
      await client.query('BEGIN');
      try {
        // Sin el CHECK, como antes de la 030, se cargan un interno con valor hora y un externo
        await client.query(`ALTER TABLE intervencion_costos DROP CONSTRAINT IF EXISTS ${CHECK}`);
        const { usuarioId, proveedorId, intervencionId } = await crearBase(client);
        const interno = (await insertar(intervencionId, usuarioId, { importe: 3000, usuario_id: usuarioId, horas: 2.5, valor_hora: 1200 })).rows[0].id;
        const externo = (await insertar(intervencionId, usuarioId, { importe: 20000, proveedor_id: proveedorId, horas: 4 })).rows[0].id;
        await client.query(
          'UPDATE intervenciones SET costo_mano_obra = 23000, costo_total_estimado = 23000 WHERE id = $1',
          [intervencionId]
        );

        await client.query(cuerpo030);

        const renglon = async (id: number) =>
          (await client.query('SELECT importe, valor_hora, horas FROM intervencion_costos WHERE id = $1', [id])).rows[0];
        const ri = await renglon(interno);
        assert.deepStrictEqual([Number(ri.importe), ri.valor_hora, Number(ri.horas)], [0, null, 2.5], 'El interno: importe 0, sin valor hora, con sus horas');
        const re = await renglon(externo);
        assert.deepStrictEqual([Number(re.importe), re.valor_hora, Number(re.horas)], [20000, null, 4], 'El externo no cambia');

        const i = (
          await client.query('SELECT costo_repuestos, costo_mano_obra, costo_total_estimado FROM intervenciones WHERE id = $1', [intervencionId])
        ).rows[0];
        assert.deepStrictEqual(
          [Number(i.costo_repuestos), Number(i.costo_mano_obra), Number(i.costo_total_estimado)],
          [0, 20000, 20000],
          'La intervención, recalculada sin la mano de obra interna'
        );

        // Reaplicada, no cambia nada más
        await client.query(cuerpo030);
        assert.deepStrictEqual(Number((await renglon(externo)).importe), 20000);
      } finally {
        await client.query('ROLLBACK');
      }
    });

    // =========================================================================
    await t.test('M30-03: El CHECK rechaza un interno con importe o con valor hora', async () => {
      await client.query('BEGIN');
      try {
        const { usuarioId, proveedorId, intervencionId } = await crearBase(client);
        const rechaza = async (nombre: string, campos: Parameters<typeof insertar>[2], regex: RegExp) => {
          await client.query('SAVEPOINT caso');
          await assert.rejects(insertar(intervencionId, usuarioId, campos), regex, nombre);
          await client.query('ROLLBACK TO SAVEPOINT caso');
        };
        const chequeo = new RegExp(CHECK);

        await rechaza('interno con importe', { importe: 100, usuario_id: usuarioId, horas: 1 }, chequeo);
        await rechaza('interno con valor hora', { importe: 3000, usuario_id: usuarioId, horas: 2.5, valor_hora: 1200 }, chequeo);
        await rechaza('interno con valor hora 0', { importe: 0, usuario_id: usuarioId, horas: 2, valor_hora: 0 }, chequeo);
        // Con otra regla rota, sigue saliendo la de esa regla (el CHECK nuevo va último)
        await rechaza(
          'interno con importe distinto de horas × valor hora',
          { importe: 300, usuario_id: usuarioId, horas: 2, valor_hora: 100 },
          /ck_intervencion_costos_valor_hora/
        );

        // Se aceptan: el interno con importe 0 y sin valor hora, y los externos como siempre
        assert.ok((await insertar(intervencionId, usuarioId, { importe: 0, usuario_id: usuarioId, horas: 2.5 })).rows[0].id);
        assert.ok((await insertar(intervencionId, usuarioId, { importe: 20000, proveedor_id: proveedorId, horas: 4 })).rows[0].id);
        assert.ok(
          (await insertar(intervencionId, usuarioId, { importe: 3000, proveedor_id: proveedorId, horas: 2.5, valor_hora: 1200 })).rows[0].id
        );
      } finally {
        await client.query('ROLLBACK');
      }
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
