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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 034 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

test('Migración 034 — Solicitudes de compra (M34-01 a M34-04)', async (t) => {
  let client = await pool.connect();

  try {
    const sql034 = fs.readFileSync(path.resolve(__dirname, '../../database/migrations/034_solicitudes_compra.sql'), 'utf-8');

    const columnas = async (tabla: string) =>
      (
        await client.query(
          `SELECT column_name, is_nullable, column_default, data_type, character_maximum_length
           FROM information_schema.columns
           WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position`,
          [tabla]
        )
      ).rows;

    // =========================================================================
    await t.test('M34-01: Se aplica dos veces sin error', async () => {
      await client.query(sql034);
      await client.query(sql034);
      const r = await client.query(`SELECT to_regclass('public.solicitudes_compra') IS NOT NULL AS existe`);
      assert.strictEqual(r.rows[0].existe, true);
    });

    // =========================================================================
    await t.test('M34-02: La tabla, las columnas nuevas, las FK y los índices', async () => {
      const cols = await columnas('solicitudes_compra');
      assert.deepStrictEqual(
        cols.map((c) => c.column_name),
        [
          'id', 'intervencion_id', 'destino', 'responder_a', 'asunto', 'texto', 'html', 'csv', 'observacion',
          'estado_envio', 'intentos', 'ultimo_error', 'proximo_intento_en', 'enviado_en',
          'creado_por_usuario_id', 'creado_en',
        ]
      );
      const nulas = cols.filter((c) => c.is_nullable === 'YES').map((c) => c.column_name).sort();
      // intervencion_id: desde la 040, un requerimiento para stock no tiene intervención (D-054)
      assert.deepStrictEqual(nulas, ['enviado_en', 'intervencion_id', 'observacion', 'proximo_intento_en', 'responder_a', 'ultimo_error']);
      assert.match(cols.find((c) => c.column_name === 'estado_envio').column_default, /PENDIENTE/);
      assert.strictEqual(cols.find((c) => c.column_name === 'observacion').character_maximum_length, 500);

      const fks = await client.query(
        `SELECT ccu.table_name AS destino FROM information_schema.table_constraints tc
         JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
         WHERE tc.table_name = 'solicitudes_compra' AND tc.constraint_type = 'FOREIGN KEY' ORDER BY 1`
      );
      assert.deepStrictEqual(fks.rows.map((r) => r.destino), ['intervenciones', 'usuarios']);

      const pedidos = await columnas('pedidos_repuesto');
      const solicitud = pedidos.find((c) => c.column_name === 'solicitud_id');
      assert.ok(solicitud, 'pedidos_repuesto.solicitud_id');
      assert.strictEqual(solicitud.is_nullable, 'YES');
      const tipo = pedidos.find((c) => c.column_name === 'tipo');
      assert.ok(tipo, 'pedidos_repuesto.tipo');
      assert.strictEqual(tipo.is_nullable, 'NO');
      assert.match(tipo.column_default, /MATERIAL/);

      const repuestos = await columnas('repuestos');
      const externo = repuestos.find((c) => c.column_name === 'codigo_externo');
      assert.ok(externo, 'repuestos.codigo_externo');
      assert.strictEqual(externo.is_nullable, 'YES');
      assert.strictEqual(externo.character_maximum_length, 40);

      const config = await columnas('configuracion_sistema');
      const compras = config.find((c) => c.column_name === 'compras_email');
      assert.ok(compras, 'configuracion_sistema.compras_email');
      assert.strictEqual(compras.is_nullable, 'YES');
      assert.strictEqual(compras.character_maximum_length, 150);

      const usos = await columnas('intervencion_repuestos');
      const motivo = usos.find((c) => c.column_name === 'motivo_sin_pedido');
      assert.ok(motivo, 'intervencion_repuestos.motivo_sin_pedido');
      assert.strictEqual(motivo.is_nullable, 'YES');
      assert.strictEqual(motivo.character_maximum_length, 14);

      const idx = await client.query(
        `SELECT indexname FROM pg_indexes WHERE tablename IN ('solicitudes_compra', 'pedidos_repuesto', 'repuestos')`
      );
      const nombres = idx.rows.map((r) => r.indexname);
      for (const n of ['idx_solicitudes_compra_intervencion', 'idx_pedidos_repuesto_solicitud', 'uq_repuestos_codigo_externo']) {
        assert.ok(nombres.includes(n), n);
      }
    });

    // =========================================================================
    await t.test('M34-03: Los CHECK de la solicitud y del tipo de pedido (en una transacción que se revierte)', async () => {
      await client.query('BEGIN');
      try {
        const suf = `${Date.now()}`;
        const pl = (await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`PL_M34_${suf}`])).rows[0].id;
        const s = (await client.query('INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`S_M34_${suf}`, pl])).rows[0].id;
        const m = (await client.query(
          'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
          [`M34_${suf}`, `Maquina M34 ${suf}`, s]
        )).rows[0].id;
        const u = (await client.query(
          `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
           VALUES ($1, 'Persona', 'M34', 'x', (SELECT id FROM perfiles WHERE nombre = 'OPERARIO'), TRUE, 1) RETURNING id`,
          [`U_M34_${suf}`]
        )).rows[0].id;
        const i = (await client.query(
          `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado)
           VALUES ($1, (SELECT id FROM tipos_intervencion WHERE codigo = 'CORRECTIVO'), $2, 'Falla M34', 'PENDIENTE') RETURNING id`,
          [m, u]
        )).rows[0].id;
        const r = (await client.query(
          `INSERT INTO repuestos (nombre, unidad, lleva_stock, cantidad_disponible, costo_unitario, activo)
           VALUES ($1, 'unidad', FALSE, 0, 0, TRUE) RETURNING id`,
          [`Repuesto M34 ${suf}`]
        )).rows[0].id;

        const intentar = async (sql: string, params: unknown[]) => {
          await client.query('SAVEPOINT intento');
          try {
            const res = await client.query(sql, params);
            await client.query('RELEASE SAVEPOINT intento');
            return { ok: true, fila: res.rows[0], codigo: null as string | null };
          } catch (error: any) {
            await client.query('ROLLBACK TO SAVEPOINT intento');
            return { ok: false, fila: null, codigo: (error.constraint as string) ?? error.code };
          }
        };
        const solicitud = (campos: string, valores: string) =>
          intentar(
            `INSERT INTO solicitudes_compra (intervencion_id, destino, asunto, texto, html, csv, creado_por_usuario_id${campos})
             VALUES ($1, 'compras@ejemplo.com', 'a', 't', 'h', 'c', $2${valores}) RETURNING estado_envio, intentos`,
            [i, u]
          );

        const base = await solicitud('', '');
        assert.strictEqual(base.ok, true);
        assert.deepStrictEqual(base.fila, { estado_envio: 'PENDIENTE', intentos: 0 }, 'Por omisión, PENDIENTE y 0 intentos');
        assert.strictEqual((await solicitud(', estado_envio', ", 'OTRO'")).codigo, 'ck_solicitudes_compra_estado_envio');
        assert.strictEqual((await solicitud(', intentos', ', -1')).codigo, 'ck_solicitudes_compra_intentos');
        assert.strictEqual((await solicitud(', estado_envio', ", 'ENVIADO'")).codigo, 'ck_solicitudes_compra_enviado');
        assert.strictEqual((await solicitud(', estado_envio, enviado_en', ", 'ENVIADO', NOW()")).ok, true);
        assert.strictEqual((await solicitud(', estado_envio', ", 'ERROR'")).ok, true);

        const pedido = (tipo: string, repuesto: unknown) =>
          intentar(
            `INSERT INTO pedidos_repuesto (intervencion_id, repuesto_id, descripcion, cantidad, tipo, creado_por_usuario_id)
             VALUES ($1, $2, 'Rebobinado de motor', 1, $3, $4) RETURNING tipo`,
            [i, repuesto, tipo, u]
          );
        assert.strictEqual((await pedido('MATERIAL', r)).ok, true);
        assert.strictEqual((await pedido('SERVICIO', null)).ok, true);
        assert.strictEqual((await pedido('OTRO', null)).codigo, 'ck_pedidos_repuesto_tipo');
        assert.strictEqual((await pedido('SERVICIO', r)).codigo, 'ck_pedidos_repuesto_servicio');
        const sinTipo = await intentar(
          `INSERT INTO pedidos_repuesto (intervencion_id, descripcion, cantidad, creado_por_usuario_id)
           VALUES ($1, 'Correa a medida', 1, $2) RETURNING tipo`,
          [i, u]
        );
        assert.strictEqual(sinTipo.fila.tipo, 'MATERIAL', 'Por omisión, MATERIAL');

        const uso = (motivo: string | null) =>
          intentar(
            `INSERT INTO intervencion_repuestos (intervencion_id, repuesto_id, cantidad, costo_unitario_aplicado, motivo_sin_pedido)
             VALUES ($1, $2, 1, 0, $3) RETURNING motivo_sin_pedido`,
            [i, r, motivo]
          );
        for (const motivo of [null, 'YA_DISPONIBLE', 'COMPRA_URGENTE', 'OTRO']) {
          const res = await uso(motivo);
          assert.strictEqual(res.ok, true, `motivo_sin_pedido ${motivo}`);
          assert.strictEqual(res.fila.motivo_sin_pedido, motivo);
        }
        assert.strictEqual((await uso('CUALQUIERA')).codigo, 'ck_intervencion_repuestos_motivo_sin_pedido');
      } finally {
        await client.query('ROLLBACK');
      }
    });

    // =========================================================================
    await t.test('M34-04: El código del sistema contable es único y el email de compras tiene formato (se revierte)', async () => {
      await client.query('BEGIN');
      try {
        const suf = `${Date.now()}`;
        const alta = async (nombre: string, codigo: string | null) => {
          await client.query('SAVEPOINT intento');
          try {
            await client.query(
              `INSERT INTO repuestos (nombre, unidad, lleva_stock, cantidad_disponible, costo_unitario, activo, codigo_externo)
               VALUES ($1, 'unidad', FALSE, 0, 0, TRUE, $2)`,
              [nombre, codigo]
            );
            await client.query('RELEASE SAVEPOINT intento');
            return null;
          } catch (error: any) {
            await client.query('ROLLBACK TO SAVEPOINT intento');
            return error.constraint as string;
          }
        };
        assert.strictEqual(await alta(`M34 A ${suf}`, `ab-${suf}`), null);
        assert.strictEqual(await alta(`M34 B ${suf}`, ` AB-${suf} `), 'uq_repuestos_codigo_externo', 'Sin importar mayúsculas ni espacios');
        assert.strictEqual(await alta(`M34 C ${suf}`, null), null);
        assert.strictEqual(await alta(`M34 D ${suf}`, null), null, 'Varios sin código');

        const email = async (valor: string | null) => {
          await client.query('SAVEPOINT intento');
          try {
            await client.query('UPDATE configuracion_sistema SET compras_email = $1 WHERE id = 1', [valor]);
            await client.query('RELEASE SAVEPOINT intento');
            return null;
          } catch (error: any) {
            await client.query('ROLLBACK TO SAVEPOINT intento');
            return error.constraint as string;
          }
        };
        assert.strictEqual(await email('compras@ejemplo.com'), null);
        assert.strictEqual(await email('sin-arroba'), 'ck_configuracion_compras_email');
        assert.strictEqual(await email(null), null);
      } finally {
        await client.query('ROLLBACK');
      }
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
