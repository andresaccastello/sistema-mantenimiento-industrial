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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 029 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

/**
 * Diferencias a propósito entre I_D y RESPONSABLE_MANTENIMIENTO, o entre DIRECCION y
 * CONSULTA + NOTIFICACIONES_FALLAS_RECIBIR (D-039). Cada una lleva el número de su decisión.
 * Un permiso listado acá no se compara para ese perfil. Hoy no hay ninguna.
 */
const EXCEPCIONES: Array<{ perfil: 'I_D' | 'DIRECCION'; codigo: string; decision: string }> = [];

const FILAS_029 = [
  ['DIRECCION', 'NOTIFICACIONES_CRITICAS_RECIBIR', 'TODAS'],
  ['I_D', 'NOTIFICACIONES_CRITICAS_RECIBIR', 'TODAS'],
  ['I_D', 'NOTIFICACIONES_STOCK_RECIBIR', 'TODAS'],
  ['I_D', 'RUTINAS_REALIZAR', 'TODAS'],
];

test('Migración 029 — Permisos de I+D y Dirección (M29-01 a M29-04)', async (t) => {
  let client = await pool.connect();

  try {
    const sql029 = fs.readFileSync(
      path.resolve(__dirname, '../../database/migrations/029_permisos_perfiles.sql'),
      'utf-8'
    );

    const filas029 = async () =>
      (await client.query(
        `SELECT pf.nombre, pe.codigo, pp.alcance FROM perfil_permiso pp
         JOIN perfiles pf ON pf.id = pp.perfil_id
         JOIN permisos pe ON pe.id = pp.permiso_id
         WHERE (pf.nombre, pe.codigo) IN (
           ('I_D', 'RUTINAS_REALIZAR'),
           ('I_D', 'NOTIFICACIONES_CRITICAS_RECIBIR'),
           ('I_D', 'NOTIFICACIONES_STOCK_RECIBIR'),
           ('DIRECCION', 'NOTIFICACIONES_CRITICAS_RECIBIR')
         )
         ORDER BY pf.nombre, pe.codigo`
      )).rows.map((x) => [x.nombre, x.codigo, x.alcance]);

    // =========================================================================
    await t.test('M29-01: Se aplica dos veces sin error, y no quedan filas repetidas', async () => {
      await client.query(sql029);
      await client.query(sql029);
      const repetidas = await client.query(
        `SELECT perfil_id, permiso_id, count(*)::int AS n FROM perfil_permiso
         GROUP BY perfil_id, permiso_id HAVING count(*) > 1`
      );
      assert.deepStrictEqual(repetidas.rows, [], 'Ninguna fila (perfil, permiso) repetida');
      assert.strictEqual((await filas029()).length, 4, 'Las 4 filas, una vez cada una');
    });

    // =========================================================================
    await t.test('M29-02: Las 4 filas de la 029, con su alcance', async () => {
      assert.deepStrictEqual(await filas029(), FILAS_029);
    });

    // =========================================================================
    await t.test('M29-03: I_D es RESPONSABLE_MANTENIMIENTO, y DIRECCION es CONSULTA más los avisos de falla, con todos los permisos', async () => {
      const permisosDe = async (perfil: string) => {
        const res = await client.query(
          `SELECT pe.codigo, pp.alcance FROM perfil_permiso pp
           JOIN perfiles pf ON pf.id = pp.perfil_id
           JOIN permisos pe ON pe.id = pp.permiso_id
           WHERE pf.nombre = $1`,
          [perfil]
        );
        return new Map<string, string>(res.rows.map((x) => [x.codigo, x.alcance]));
      };

      const diferencias = (perfil: 'I_D' | 'DIRECCION', base: string, esperado: Map<string, string>, real: Map<string, string>) => {
        const exceptuados = new Set(EXCEPCIONES.filter((e) => e.perfil === perfil).map((e) => e.codigo));
        const salida: string[] = [];
        for (const [codigo, alcance] of esperado) {
          if (exceptuados.has(codigo)) continue;
          if (!real.has(codigo)) {
            salida.push(`Falta en ${perfil}: ${codigo} (${alcance}), que tiene ${base}`);
          } else if (real.get(codigo) !== alcance) {
            salida.push(`En ${perfil}, ${codigo} tiene alcance ${real.get(codigo)} y en ${base}, ${alcance}`);
          }
        }
        for (const [codigo, alcance] of real) {
          if (exceptuados.has(codigo)) continue;
          if (!esperado.has(codigo)) {
            salida.push(`Sobra en ${perfil}: ${codigo} (${alcance}), que no tiene ${base}`);
          }
        }
        return salida.sort();
      };

      const responsable = await permisosDe('RESPONSABLE_MANTENIMIENTO');
      const consulta = await permisosDe('CONSULTA');
      assert.ok(responsable.size > 0, 'RESPONSABLE_MANTENIMIENTO tiene permisos');
      assert.ok(consulta.size > 0, 'CONSULTA tiene permisos');

      const esperadoDireccion = new Map(consulta);
      esperadoDireccion.set('NOTIFICACIONES_FALLAS_RECIBIR', 'TODAS');

      const todas = [
        ...diferencias('I_D', 'RESPONSABLE_MANTENIMIENTO', responsable, await permisosDe('I_D')),
        ...diferencias('DIRECCION', 'CONSULTA + NOTIFICACIONES_FALLAS_RECIBIR', esperadoDireccion, await permisosDe('DIRECCION')),
      ];
      assert.deepStrictEqual(
        todas,
        [],
        `Un permiso se olvidó de un perfil (D-039). Dalo en una migración nueva o agregá la excepción con su decisión:\n${todas.join('\n')}`
      );
    });

    // =========================================================================
    await t.test('M29-04: Reaplicar la 029 no pisa un alcance cambiado después', async () => {
      await client.query('BEGIN');
      try {
        const cambio = await client.query(
          `UPDATE perfil_permiso SET alcance = 'SECTORES'
           WHERE perfil_id = (SELECT id FROM perfiles WHERE nombre = 'I_D')
             AND permiso_id = (SELECT id FROM permisos WHERE codigo = 'RUTINAS_REALIZAR')`
        );
        assert.strictEqual(cambio.rowCount, 1);
        await client.query(sql029.replace(/^\s*BEGIN;\s*$/m, '').replace(/^\s*COMMIT;\s*$/m, ''));
        const despues = await client.query(
          `SELECT pp.alcance FROM perfil_permiso pp
           JOIN perfiles pf ON pf.id = pp.perfil_id
           JOIN permisos pe ON pe.id = pp.permiso_id
           WHERE pf.nombre = 'I_D' AND pe.codigo = 'RUTINAS_REALIZAR'`
        );
        assert.deepStrictEqual(despues.rows.map((x) => x.alcance), ['SECTORES']);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
