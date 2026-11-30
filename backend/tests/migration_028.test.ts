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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 028 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

test('Migración 028 — Archivos de la máquina (M28-01 a M28-05)', async (t) => {
  let client = await pool.connect();

  let plantaId: number | null = null;
  let sectorId: number | null = null;
  let maquinaId: number | null = null;
  let usuarioId: number | null = null;
  const suf = Date.now();

  try {
    const sql028 = fs.readFileSync(
      path.resolve(__dirname, '../../database/migrations', '028_archivos_maquina.sql'),
      'utf-8'
    );

    // Los datos propios de la suite: una máquina y un usuario
    plantaId = Number((await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`M28_PL_${suf}`])).rows[0].id);
    sectorId = Number((await client.query(
      'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`M28_S_${suf}`, plantaId]
    )).rows[0].id);
    maquinaId = Number((await client.query(
      'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
      [`M28_M_${suf}`, 'Maquina M28', sectorId]
    )).rows[0].id);
    const perfil = Number((await client.query(`SELECT id FROM perfiles WHERE nombre = 'OPERARIO'`)).rows[0].id);
    usuarioId = Number((await client.query(
      `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
       VALUES ($1, 'M28', 'Prueba', 'x', $2, TRUE, 1) RETURNING id`,
      [`M28_U_${suf}`, perfil]
    )).rows[0].id);

    // =========================================================================
    await t.test('M28-01: Se aplica dos veces sin error', async () => {
      await client.query(sql028);
      await client.query(sql028);
    });

    // =========================================================================
    await t.test('M28-02: Las columnas nuevas, la url opcional y la clave única', async () => {
      const cols = await client.query(
        `SELECT column_name, data_type, character_maximum_length AS largo, is_nullable, column_default
         FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'maquina_documentos'`
      );
      const col = (n: string) => cols.rows.find((c) => c.column_name === n);
      const resumen = (n: string) => {
        const c = col(n);
        return [c?.data_type, c?.largo, c?.is_nullable];
      };
      assert.deepStrictEqual(resumen('origen'), ['character varying', 7, 'NO']);
      assert.deepStrictEqual(resumen('clave'), ['character varying', 300, 'YES']);
      assert.deepStrictEqual(resumen('nombre_archivo'), ['character varying', 255, 'YES']);
      assert.deepStrictEqual(resumen('tipo_mime'), ['character varying', 100, 'YES']);
      assert.deepStrictEqual(resumen('tamano_bytes'), ['bigint', null, 'YES']);
      assert.deepStrictEqual(resumen('estado'), ['character varying', 9, 'NO']);
      assert.deepStrictEqual(resumen('url'), ['character varying', 1000, 'YES'], 'La url pasa a ser opcional');
      assert.match(col('origen').column_default, /'ENLACE'/);
      assert.match(col('estado').column_default, /'LISTO'/);

      const idx = await client.query(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'maquina_documentos' AND indexname = 'uq_maquina_documentos_clave'`
      );
      assert.strictEqual(idx.rows.length, 1);
      assert.match(idx.rows[0].indexdef, /UNIQUE INDEX .*\(clave\)/);
    });

    // =========================================================================
    await t.test('M28-03: Los CHECK de coherencia (dentro de una transacción que se revierte)', async () => {
      /** Inserta y devuelve la restricción que lo rechazó, o null si entró. */
      const intentar = async (d: Record<string, unknown>) => {
        const f = {
          titulo: 'Doc M28', tipo: 'MANUAL', url: null, origen: 'ENLACE', clave: null,
          nombre_archivo: null, tipo_mime: null, tamano_bytes: null, estado: 'LISTO', ...d,
        };
        await client.query('SAVEPOINT m28');
        try {
          await client.query(
            `INSERT INTO maquina_documentos
               (maquina_id, titulo, tipo, url, origen, clave, nombre_archivo, tipo_mime, tamano_bytes, estado, creado_por_usuario_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [maquinaId, f.titulo, f.tipo, f.url, f.origen, f.clave, f.nombre_archivo, f.tipo_mime, f.tamano_bytes, f.estado, usuarioId]
          );
          await client.query('RELEASE SAVEPOINT m28');
          return null;
        } catch (err: any) {
          await client.query('ROLLBACK TO SAVEPOINT m28');
          return (err.constraint as string) ?? err.code;
        }
      };
      const archivo = {
        origen: 'ARCHIVO', clave: `maquinas/${maquinaId}/m28-${suf}.pdf`, nombre_archivo: 'manual.pdf',
        tipo_mime: 'application/pdf', tamano_bytes: 1234,
      };

      await client.query('BEGIN');
      try {
        assert.strictEqual(await intentar({ url: 'https://ejemplo.com/manual.pdf' }), null, 'Un ENLACE con url');
        assert.strictEqual(await intentar({ url: null }), 'ck_maquina_documentos_enlace', 'Un ENLACE sin url falla');
        assert.strictEqual(
          await intentar({ url: 'https://ejemplo.com', clave: `maquinas/${maquinaId}/otra-${suf}.pdf` }),
          'ck_maquina_documentos_enlace',
          'Un ENLACE con clave falla'
        );
        assert.strictEqual(await intentar(archivo), null, 'Un ARCHIVO con sus datos');
        assert.strictEqual(
          await intentar({ ...archivo, clave: `maquinas/${maquinaId}/b-${suf}.pdf`, url: 'https://ejemplo.com' }),
          'ck_maquina_documentos_archivo',
          'Un ARCHIVO con url falla'
        );
        for (const falta of ['clave', 'nombre_archivo', 'tipo_mime', 'tamano_bytes']) {
          assert.strictEqual(
            await intentar({ ...archivo, clave: `maquinas/${maquinaId}/c-${falta}-${suf}.pdf`, [falta]: null }),
            'ck_maquina_documentos_archivo',
            `Un ARCHIVO sin ${falta} falla`
          );
        }
        assert.strictEqual(
          await intentar({ ...archivo, clave: `maquinas/${maquinaId}/d-${suf}.pdf`, tamano_bytes: 0 }),
          'ck_maquina_documentos_tamano'
        );
        assert.strictEqual(await intentar({ ...archivo, origen: 'DISCO', clave: `maquinas/${maquinaId}/e-${suf}.pdf` }), 'ck_maquina_documentos_origen');
        assert.strictEqual(await intentar({ url: 'https://ejemplo.com', estado: 'BORRADOR' }), 'ck_maquina_documentos_estado');
        assert.strictEqual(
          await intentar({ ...archivo, estado: 'PENDIENTE' }),
          'uq_maquina_documentos_clave',
          'La clave repetida falla'
        );
        assert.strictEqual(
          await intentar({ ...archivo, clave: `maquinas/${maquinaId}/f-${suf}.pdf`, estado: 'PENDIENTE' }),
          null,
          'Un ARCHIVO en PENDIENTE'
        );
        assert.strictEqual(await intentar({ url: 'javascript:alert(1)' }), 'ck_maquina_documentos_url', 'El CHECK de http sigue');
      } finally {
        await client.query('ROLLBACK');
      }
    });

    // =========================================================================
    await t.test('M28-04: Un documento de MQ1 queda como ENLACE y LISTO', async () => {
      // Como los de MQ1: sin origen ni estado
      const id = Number((await client.query(
        `INSERT INTO maquina_documentos (maquina_id, titulo, tipo, url, creado_por_usuario_id)
         VALUES ($1, 'Manual MQ1', 'MANUAL', 'https://ejemplo.com/mq1.pdf', $2) RETURNING id`,
        [maquinaId, usuarioId]
      )).rows[0].id);
      const leer = async () =>
        (await client.query(
          'SELECT origen, estado, url, clave, nombre_archivo, tipo_mime, tamano_bytes FROM maquina_documentos WHERE id = $1',
          [id]
        )).rows[0];
      const esperado = {
        origen: 'ENLACE', estado: 'LISTO', url: 'https://ejemplo.com/mq1.pdf',
        clave: null, nombre_archivo: null, tipo_mime: null, tamano_bytes: null,
      };
      assert.deepStrictEqual(await leer(), esperado);
    });

    // =========================================================================
    await t.test('M28-05: Reaplicar con documentos no cambia nada', async () => {
      const antes = (await client.query(
        'SELECT id, origen, estado, url, clave FROM maquina_documentos WHERE maquina_id = $1 ORDER BY id', [maquinaId]
      )).rows;
      assert.ok(antes.length > 0);
      await client.query(sql028);
      const despues = (await client.query(
        'SELECT id, origen, estado, url, clave FROM maquina_documentos WHERE maquina_id = $1 ORDER BY id', [maquinaId]
      )).rows;
      assert.deepStrictEqual(despues, antes);
    });
  } finally {
    client = await clienteSano(client);
    try {
      if (maquinaId !== null) {
        await client.query('DELETE FROM maquina_documentos WHERE maquina_id = $1', [maquinaId]);
        await client.query('DELETE FROM maquinas WHERE id = $1', [maquinaId]);
      }
      if (usuarioId !== null) await client.query('DELETE FROM usuarios WHERE id = $1', [usuarioId]);
      if (sectorId !== null) await client.query('DELETE FROM sectores WHERE id = $1', [sectorId]);
      if (plantaId !== null) await client.query('DELETE FROM plantas WHERE id = $1', [plantaId]);
    } finally {
      client.release();
    }
  }
});
