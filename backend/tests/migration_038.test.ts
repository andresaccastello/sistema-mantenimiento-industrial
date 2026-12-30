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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 038 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

const leer = (nombre: string) => fs.readFileSync(path.resolve(__dirname, '../../database/migrations', nombre), 'utf-8');
/** Sin su BEGIN y su COMMIT, para aplicarla dentro de la transacción de la prueba. */
const sinTransaccion = (sql: string) => sql.replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');

test('Migración 038 — Los servicios de terceros (M38-01 a M38-05)', async (t) => {
  let client = await pool.connect();

  try {
    const sql038 = leer('038_servicios_de_terceros.sql');

    /** Datos propios en una transacción que siempre se deshace. */
    async function conDatos(hacer: (d: { intervencion: number; servicio: number; material: number; proveedor: number; usuario: number }) => Promise<void>) {
      const suf = Date.now();
      const id = async (sql: string, valores: unknown[]) => Number((await client.query(sql, valores)).rows[0].id);
      await client.query('BEGIN');
      try {
        const planta = await id('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`M38_PL_${suf}`]);
        const sector = await id('INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`M38_S_${suf}`, planta]);
        const maquina = await id('INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id', [`M38-${suf}`, 'Máquina M38', sector]);
        const usuario = await id(
          `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo)
           VALUES ($1, 'M38', 'Prueba', 'x', (SELECT id FROM perfiles WHERE nombre = 'ADMINISTRADOR'), TRUE) RETURNING id`,
          [`M38_${suf}`]
        );
        const proveedor = await id('INSERT INTO proveedores (nombre) VALUES ($1) RETURNING id', [`Proveedor M38 ${suf}`]);
        const intervencion = await id(
          `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado, fecha_inicio, responsable_usuario_id)
           VALUES ($1, (SELECT id FROM tipos_intervencion ORDER BY id LIMIT 1), $2, 'Intervención M38', 'EN_PROCESO', NOW(), $2) RETURNING id`,
          [maquina, usuario]
        );
        const pedido = (tipo: string) =>
          id(
            `INSERT INTO pedidos_repuesto (intervencion_id, descripcion, cantidad, estado, tipo, creado_por_usuario_id, actualizado_por_usuario_id)
             VALUES ($1, 'Pedido M38', 1, 'PENDIENTE', $2, $3, $3) RETURNING id`,
            [intervencion, tipo, usuario]
          );
        await hacer({ intervencion, servicio: await pedido('SERVICIO'), material: await pedido('MATERIAL'), proveedor, usuario });
      } finally {
        await client.query('ROLLBACK');
      }
    }

    /** El nombre de la restricción que lo rechaza, o null si entra. */
    async function intentar(sql: string, valores: unknown[]): Promise<string | null> {
      await client.query('SAVEPOINT caso');
      try {
        await client.query(sql, valores);
        await client.query('RELEASE SAVEPOINT caso');
        return null;
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT caso');
        return (error as { constraint?: string }).constraint ?? String(error);
      }
    }

    // =========================================================================
    await t.test('M38-01: Se aplica dos veces sin error y no cambia lo que ya hay', async () => {
      await client.query(sql038);
      const foto = async () =>
        (
          await client.query(
            `SELECT (SELECT md5(COALESCE(string_agg(row_to_json(p)::text, '|' ORDER BY p.id), '')) FROM pedidos_repuesto p) AS pedidos,
                    (SELECT md5(COALESCE(string_agg(row_to_json(c)::text, '|' ORDER BY c.id), '')) FROM intervencion_costos c) AS costos`
          )
        ).rows[0];
      const antes = await foto();
      await client.query(sql038);
      assert.deepStrictEqual(await foto(), antes);
    });

    // =========================================================================
    await t.test('M38-02: Las cuatro columnas, nulas, y sus claves', async () => {
      const cols = await client.query(
        `SELECT table_name || '.' || column_name AS c, data_type, is_nullable FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND ((table_name = 'pedidos_repuesto' AND column_name IN ('realizado_por_id', 'realizado_por_texto'))
             OR (table_name = 'intervencion_costos' AND column_name IN ('pedido_id', 'proveedor_texto')))
         ORDER BY 1`
      );
      assert.deepStrictEqual(cols.rows, [
        { c: 'intervencion_costos.pedido_id', data_type: 'bigint', is_nullable: 'YES' },
        { c: 'intervencion_costos.proveedor_texto', data_type: 'character varying', is_nullable: 'YES' },
        { c: 'pedidos_repuesto.realizado_por_id', data_type: 'bigint', is_nullable: 'YES' },
        { c: 'pedidos_repuesto.realizado_por_texto', data_type: 'character varying', is_nullable: 'YES' },
      ]);
      const fk = await client.query(
        `SELECT conrelid::regclass::text || ' -> ' || confrelid::regclass::text AS f FROM pg_constraint
         WHERE contype = 'f' AND conname IN ('intervencion_costos_pedido_id_fkey', 'pedidos_repuesto_realizado_por_id_fkey') ORDER BY 1`
      );
      assert.deepStrictEqual(fk.rows.map((r) => r.f), ['intervencion_costos -> pedidos_repuesto', 'pedidos_repuesto -> proveedores']);
    });

    // =========================================================================
    await t.test('M38-03: Quién lo hizo: uno solo, y solo en un servicio realizado', async () => {
      await conDatos(async ({ servicio, material, proveedor }) => {
        const poner = (pedido: number, estado: string, id: number | null, texto: string | null) =>
          intentar(
            `UPDATE pedidos_repuesto SET estado = $2::varchar, recibido_en = CASE WHEN $2::varchar = 'RECIBIDO' THEN NOW() END,
                    realizado_por_id = $3, realizado_por_texto = $4 WHERE id = $1`,
            [pedido, estado, id, texto]
          );
        assert.strictEqual(await poner(servicio, 'RECIBIDO', proveedor, null), null);
        assert.strictEqual(await poner(servicio, 'RECIBIDO', null, 'Taller de prueba'), null);
        assert.strictEqual(await poner(servicio, 'RECIBIDO', null, null), null, 'Los de antes no lo tienen');
        assert.strictEqual(await poner(servicio, 'RECIBIDO', proveedor, 'Taller de prueba'), 'ck_pedidos_repuesto_realizado');
        assert.strictEqual(await poner(servicio, 'PENDIENTE', proveedor, null), 'ck_pedidos_repuesto_realizado');
        assert.strictEqual(await poner(material, 'RECIBIDO', proveedor, null), 'ck_pedidos_repuesto_realizado');
      });
    });

    // =========================================================================
    await t.test('M38-04: Las horas de un servicio: de un tercero, sin importe y una sola vigente', async () => {
      await conDatos(async ({ intervencion, servicio, proveedor, usuario }) => {
        const horas = (o: { tipo?: string; importe?: number; persona?: number; proveedor?: number; texto?: string; pedido?: number; horas?: number | null }) =>
          intentar(
            `INSERT INTO intervencion_costos (intervencion_id, tipo, descripcion, importe, usuario_id, proveedor_id, proveedor_texto, pedido_id, horas, registrado_por_usuario_id)
             VALUES ($1, $2, 'Horas M38', $3, $4, $5, $6, $7, $8, $9)`,
            [
              intervencion, o.tipo ?? 'MANO_OBRA', o.importe ?? 0, o.persona ?? null, o.proveedor ?? null, o.texto ?? null,
              o.pedido ?? null, o.horas === undefined ? 5 : o.horas, usuario,
            ]
          );
        assert.strictEqual(await horas({ texto: 'Taller de prueba' }), 'ck_intervencion_costos_mo_persona', 'El texto libre, solo con su pedido');
        assert.strictEqual(await horas({ pedido: servicio }), 'ck_intervencion_costos_mo_persona', 'Sin decir quién');
        assert.strictEqual(await horas({ pedido: servicio, proveedor, texto: 'Taller' }), 'ck_intervencion_costos_mo_persona');
        assert.strictEqual(await horas({ pedido: servicio, proveedor, importe: 100 }), 'ck_intervencion_costos_pedido', 'Con importe');
        assert.strictEqual(await horas({ pedido: servicio, persona: usuario }), 'ck_intervencion_costos_pedido', 'De alguien de la empresa');
        assert.strictEqual(await horas({ pedido: servicio, proveedor, tipo: 'OTRO', horas: null }), 'ck_intervencion_costos_pedido');

        assert.strictEqual(await horas({ pedido: servicio, texto: 'Taller de prueba' }), null);
        assert.strictEqual(await horas({ pedido: servicio, proveedor }), 'uq_intervencion_costos_pedido', 'Una sola vigente');
        await client.query(
          `UPDATE intervencion_costos SET anulado_en = NOW(), anulado_por_usuario_id = $2, motivo_anulacion = 'Corrección M38' WHERE pedido_id = $1`,
          [servicio, usuario]
        );
        assert.strictEqual(await horas({ pedido: servicio, proveedor }), null, 'Anulada la primera, entra otra');
        // Lo de siempre sigue igual: horas sueltas de un proveedor, con importe
        assert.strictEqual(await horas({ proveedor, importe: 100 }), null);
      });
    });

    // =========================================================================
    await t.test('M38-05: Con horas de texto libre, la 017 y la 038 se pueden reaplicar', async () => {
      await conDatos(async ({ intervencion, servicio, usuario }) => {
        await client.query(
          `INSERT INTO intervencion_costos (intervencion_id, tipo, descripcion, importe, proveedor_texto, pedido_id, horas, registrado_por_usuario_id)
           VALUES ($1, 'MANO_OBRA', 'Horas M38', 0, 'Taller de prueba', $2, 5, $3)`,
          [intervencion, servicio, usuario]
        );
        await client.query(sinTransaccion(leer('017_costos_renglones.sql')));
        await client.query(sinTransaccion(sql038));
        await client.query(sinTransaccion(leer('017_costos_renglones.sql')));
        const reglas = await client.query(
          `SELECT conname, convalidated FROM pg_constraint
           WHERE conname IN ('ck_intervencion_costos_mo_persona', 'ck_intervencion_costos_pedido', 'ck_pedidos_repuesto_realizado') ORDER BY 1`
        );
        assert.deepStrictEqual(reglas.rows, [
          { conname: 'ck_intervencion_costos_mo_persona', convalidated: true },
          { conname: 'ck_intervencion_costos_pedido', convalidated: true },
          { conname: 'ck_pedidos_repuesto_realizado', convalidated: true },
        ]);
      });
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
