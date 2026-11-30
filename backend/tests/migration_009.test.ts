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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 009 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

test('Migración 009 — Usuarios, perfiles y contraseñas', async (t) => {
  let client = await pool.connect();

  try {
    const sqlPath = path.resolve(__dirname, '../../database/migrations/009_usuarios.sql');
    const sqlContent = fs.readFileSync(sqlPath, 'utf-8');

    // 1. Aplicación limpia de la migración
    await t.test('1. Aplicar migración 009_usuarios.sql', async () => {
      await client.query(sqlContent);
      assert.ok(true, 'Migración 009 ejecutada exitosamente');
    });

    // 2. Columnas nuevas en usuarios
    await t.test('2. Columnas debe_cambiar_password y password_actualizado_en en usuarios', async () => {
      const res = await client.query(`
        SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_name = 'usuarios' AND column_name IN ('debe_cambiar_password', 'password_actualizado_en')
        ORDER BY column_name ASC
      `);

      assert.strictEqual(res.rows.length, 2);
      const colDebe = res.rows.find((r) => r.column_name === 'debe_cambiar_password');
      const colActualizado = res.rows.find((r) => r.column_name === 'password_actualizado_en');

      assert.ok(colDebe);
      assert.strictEqual(colDebe.data_type, 'boolean');
      assert.strictEqual(colDebe.is_nullable, 'NO');
      assert.ok(colDebe.column_default?.includes('false'));

      assert.ok(colActualizado);
      assert.strictEqual(colActualizado.data_type, 'timestamp with time zone');
      assert.strictEqual(colActualizado.is_nullable, 'YES');
    });

    // Permisos posteriores a la 009 (los crean la 024 y la 025). A I_D y DIRECCION se los da la 029
    // (D-039), así que no entran en esta comparación, que es solo de la época de la 009.
    const POSTERIORES_A_LA_009 = ['RUTINAS_REALIZAR', 'NOTIFICACIONES_CRITICAS_RECIBIR', 'NOTIFICACIONES_STOCK_RECIBIR'];

    // 3. Perfiles nuevos y permisos de I_D comparados contra RESPONSABLE_MANTENIMIENTO
    await t.test('3. Perfil I_D tiene exactamente los mismos permisos y alcance que RESPONSABLE_MANTENIMIENTO', async () => {
      const resResp = await client.query(`
        SELECT pe.codigo, pp.alcance
        FROM perfil_permiso pp
        JOIN perfiles p ON pp.perfil_id = p.id
        JOIN permisos pe ON pp.permiso_id = pe.id
        WHERE p.nombre = 'RESPONSABLE_MANTENIMIENTO'
          AND pe.codigo <> ALL($1)
        ORDER BY pe.codigo ASC
      `, [POSTERIORES_A_LA_009]);

      const resID = await client.query(`
        SELECT pe.codigo, pp.alcance
        FROM perfil_permiso pp
        JOIN perfiles p ON pp.perfil_id = p.id
        JOIN permisos pe ON pp.permiso_id = pe.id
        WHERE p.nombre = 'I_D'
          AND pe.codigo <> ALL($1)
        ORDER BY pe.codigo ASC
      `, [POSTERIORES_A_LA_009]);

      assert.ok(resResp.rows.length > 0);
      assert.strictEqual(resID.rows.length, resResp.rows.length);
      assert.deepStrictEqual(resID.rows, resResp.rows);
    });

    // 4. Perfil DIRECCION tiene los de CONSULTA más NOTIFICACIONES_FALLAS_RECIBIR con TODAS
    await t.test('4. Perfil DIRECCION tiene permisos de CONSULTA + NOTIFICACIONES_FALLAS_RECIBIR (TODAS)', async () => {
      const resCons = await client.query(`
        SELECT pe.codigo, pp.alcance
        FROM perfil_permiso pp
        JOIN perfiles p ON pp.perfil_id = p.id
        JOIN permisos pe ON pp.permiso_id = pe.id
        WHERE p.nombre = 'CONSULTA'
          AND pe.codigo <> ALL($1)
        ORDER BY pe.codigo ASC
      `, [POSTERIORES_A_LA_009]);

      const resDir = await client.query(`
        SELECT pe.codigo, pp.alcance
        FROM perfil_permiso pp
        JOIN perfiles p ON pp.perfil_id = p.id
        JOIN permisos pe ON pp.permiso_id = pe.id
        WHERE p.nombre = 'DIRECCION'
          AND pe.codigo <> ALL($1)
        ORDER BY pe.codigo ASC
      `, [POSTERIORES_A_LA_009]);

      assert.ok(resCons.rows.length > 0);
      assert.strictEqual(resDir.rows.length, resCons.rows.length + 1);

      const notifFalla = resDir.rows.find((r) => r.codigo === 'NOTIFICACIONES_FALLAS_RECIBIR');
      assert.ok(notifFalla);
      assert.strictEqual(notifFalla.alcance, 'TODAS');

      // Los de consulta deben estar todos
      for (const row of resCons.rows) {
        const found = resDir.rows.find((r) => r.codigo === row.codigo);
        assert.ok(found, `Permiso ${row.codigo} debe estar en DIRECCION`);
        assert.strictEqual(found.alcance, row.alcance);
      }
    });

    // 5. Restricción CHECK en auditoria_permisos.accion
    await t.test('5. Restricción ck_auditoria_permisos_accion valida acciones permitidas y rechaza inválidas', async () => {
      const resUser = await client.query("SELECT id FROM usuarios WHERE legajo = 'ADMIN001' LIMIT 1");
      const userId = resUser.rows[0].id;

      // Acción válida
      const resOk = await client.query(`
        INSERT INTO auditoria_permisos (realizado_por_usuario_id, sobre_usuario_id, accion, detalle)
        VALUES ($1, $1, 'PASSWORD_CAMBIADA', '{"ok": true}')
        RETURNING id
      `, [userId]);
      const audId = resOk.rows[0].id;
      try {
        assert.ok(audId);

        // Acción inválida debe fallar
        await assert.rejects(async () => {
          await client.query(`
            INSERT INTO auditoria_permisos (realizado_por_usuario_id, sobre_usuario_id, accion, detalle)
            VALUES ($1, $1, 'ACCION_INEXISTENTE', '{}')
          `, [userId]);
        }, /ck_auditoria_permisos_accion/);
      } finally {
        await client.query('DELETE FROM auditoria_permisos WHERE id = $1', [audId]);
      }
    });

    // 6. Idempotencia: correr la migración una segunda vez
    await t.test('6. Idempotencia: ejecutar 009_usuarios.sql nuevamente sin error', async () => {
      await client.query(sqlContent);
      assert.ok(true, 'Segunda ejecución de migración 009 exitosa');
    });

    // 7. Reaplicar la 009 no copia permisos: un permiso nuevo de RESPONSABLE_MANTENIMIENTO y de CONSULTA
    // (como los que dan migraciones posteriores) no pasa a I_D ni a DIRECCION
    await t.test('7. Idempotencia: reaplicar la 009 no copia a I_D ni a DIRECCION los permisos nuevos de sus perfiles base', async () => {
      const permisosDe = async () =>
        (await client.query(
          `SELECT pf.nombre, pp.permiso_id::text AS permiso_id, pp.alcance
           FROM perfil_permiso pp JOIN perfiles pf ON pf.id = pp.perfil_id
           WHERE pf.nombre IN ('I_D', 'DIRECCION')
           ORDER BY pf.nombre, pp.permiso_id`
        )).rows;

      const antes = await permisosDe();
      assert.ok(antes.some((r) => r.nombre === 'I_D'), 'I_D tiene sus permisos de la primera aplicación');
      assert.ok(antes.some((r) => r.nombre === 'DIRECCION'), 'DIRECCION tiene sus permisos de la primera aplicación');

      let permisoId: number | null = null;
      try {
        const resPermiso = await client.query(
          `INSERT INTO permisos (codigo, nombre, descripcion) VALUES ($1, 'Permiso de prueba M09', 'Lo crea y lo borra la prueba 7 de la 009') RETURNING id`,
          [`PRUEBA_M09_${Date.now()}`]
        );
        permisoId = Number(resPermiso.rows[0].id);
        await client.query(
          `INSERT INTO perfil_permiso (perfil_id, permiso_id, alcance)
           SELECT id, $1, 'TODAS' FROM perfiles WHERE nombre IN ('RESPONSABLE_MANTENIMIENTO', 'CONSULTA')`,
          [permisoId]
        );

        await client.query(sqlContent);

        assert.deepStrictEqual(await permisosDe(), antes, 'Los permisos de I_D y DIRECCION no cambian al reaplicar');
        const copiados = await client.query(
          `SELECT pf.nombre FROM perfil_permiso pp JOIN perfiles pf ON pf.id = pp.perfil_id
           WHERE pp.permiso_id = $1 AND pf.nombre IN ('I_D', 'DIRECCION')`,
          [permisoId]
        );
        assert.deepStrictEqual(copiados.rows, [], 'El permiso nuevo no se copió');
      } finally {
        client = await clienteSano(client);
        if (permisoId !== null) {
          await client.query('DELETE FROM perfil_permiso WHERE permiso_id = $1', [permisoId]);
          await client.query('DELETE FROM permisos WHERE id = $1', [permisoId]);
        }
      }
    });

  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
