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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 036 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

test('Migración 036 — Asignar los costos recibidos (M36-01 a M36-07)', async (t) => {
  let client = await pool.connect();

  try {
    const leer = (archivo: string) => fs.readFileSync(path.resolve(__dirname, '../../database/migrations', archivo), 'utf-8');
    const sql036 = leer('036_asignar_costos.sql');
    /** La migración sin su BEGIN ni su COMMIT, para aplicarla dentro de una transacción que se revierte. */
    const sinTransaccion = (sql: string) => sql.replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');

    // =========================================================================
    await t.test('M36-01: Se aplica dos veces sin error, y la vista existe', async () => {
      await client.query(sql036);
      await client.query(sql036);
      const r = await client.query(`SELECT to_regclass('public.v_gastos_intervencion') IS NOT NULL AS vista`);
      assert.strictEqual(r.rows[0].vista, true);
      const cols = await client.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'v_gastos_intervencion' ORDER BY ordinal_position`
      );
      assert.deepStrictEqual(cols.rows.map((c) => c.column_name), [
        'intervencion_id', 'origen', 'origen_id', 'tipo', 'importe', 'fecha',
        'repuesto_id', 'proveedor_id', 'usuario_id', 'horas', 'cantidad',
      ]);
    });

    // =========================================================================
    await t.test('M36-02: La vista suma lo mismo que la cuenta de antes, en todas las intervenciones', async () => {
      const r = await client.query(
        `WITH antes AS (
           SELECT i.id,
                  (SELECT COALESCE(SUM(ROUND(ir.cantidad * ir.costo_unitario_aplicado, 2)), 0)
                     FROM intervencion_repuestos ir WHERE ir.intervencion_id = i.id AND ir.anulado_en IS NULL) AS repuestos,
                  (SELECT COALESCE(SUM(ic.importe) FILTER (WHERE ic.tipo = 'MANO_OBRA'), 0)
                     FROM intervencion_costos ic WHERE ic.intervencion_id = i.id AND ic.anulado_en IS NULL) AS mano_obra,
                  (SELECT COALESCE(SUM(ic.importe), 0)
                     FROM intervencion_costos ic WHERE ic.intervencion_id = i.id AND ic.anulado_en IS NULL) AS renglones,
                  (SELECT COALESCE(SUM(r.costo_total), 0) FROM renglon_asignaciones a JOIN comprobante_renglones r ON r.id = a.renglon_id
                    WHERE a.intervencion_id = i.id AND a.estado = 'ASIGNADO') AS recibidos,
                  (SELECT COALESCE(SUM(r.costo_total), 0) FROM renglon_asignaciones a JOIN comprobante_renglones r ON r.id = a.renglon_id
                    WHERE a.intervencion_id = i.id AND a.estado = 'ASIGNADO' AND a.tipo_gasto = 'REPUESTOS') AS recibidos_repuestos
           FROM intervenciones i
         ),
         vista AS (
           SELECT i.id,
                  COALESCE(SUM(g.importe) FILTER (WHERE g.tipo = 'REPUESTOS'), 0) AS repuestos,
                  COALESCE(SUM(g.importe) FILTER (WHERE g.tipo = 'MANO_OBRA'), 0) AS mano_obra,
                  COALESCE(SUM(g.importe), 0) AS total
           FROM intervenciones i
           LEFT JOIN v_gastos_intervencion g ON g.intervencion_id = i.id
           GROUP BY i.id
         )
         SELECT count(*)::int AS intervenciones,
                count(*) FILTER (WHERE a.repuestos + a.recibidos_repuestos <> v.repuestos OR a.mano_obra <> v.mano_obra
                                    OR a.repuestos + a.renglones + a.recibidos <> v.total)::int AS distintas
         FROM antes a JOIN vista v ON v.id = a.id`
      );
      assert.strictEqual(r.rows[0].distintas, 0, `De ${r.rows[0].intervenciones} intervenciones`);
    });

    // =========================================================================
    await t.test('M36-03: La tabla, las columnas, las FK y los índices', async () => {
      const cols = (
        await client.query(
          `SELECT column_name, is_nullable FROM information_schema.columns
           WHERE table_schema = current_schema() AND table_name = 'renglon_asignaciones' ORDER BY ordinal_position`
        )
      ).rows;
      assert.deepStrictEqual(cols.map((c) => c.column_name), [
        'renglon_id', 'estado', 'motivo_pendiente', 'intervencion_id', 'repuesto_id', 'tipo_gasto', 'manual', 'motivo', 'usuario_id', 'actualizado_en',
      ]);
      assert.deepStrictEqual(
        cols.filter((c) => c.is_nullable === 'YES').map((c) => c.column_name),
        ['motivo_pendiente', 'intervencion_id', 'repuesto_id', 'motivo', 'usuario_id']
      );
      const fks = await client.query(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conrelid = 'renglon_asignaciones'::regclass AND contype IN ('f', 'p') ORDER BY contype DESC, conname`
      );
      assert.deepStrictEqual(fks.rows.map((f) => f.def), [
        'PRIMARY KEY (renglon_id)',
        'FOREIGN KEY (intervencion_id) REFERENCES intervenciones(id)',
        'FOREIGN KEY (renglon_id) REFERENCES comprobante_renglones(id) ON DELETE CASCADE',
        'FOREIGN KEY (repuesto_id) REFERENCES repuestos(id)',
        'FOREIGN KEY (usuario_id) REFERENCES usuarios(id)',
      ]);
      const idx = (await client.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'renglon_asignaciones'`)).rows.map((i) => i.indexname);
      for (const n of ['idx_renglon_asignaciones_por_revisar', 'idx_renglon_asignaciones_intervencion']) assert.ok(idx.includes(n), n);
      const col = (
        await client.query(
          `SELECT data_type, is_nullable, column_default FROM information_schema.columns
           WHERE table_schema = current_schema() AND table_name = 'intervencion_repuestos' AND column_name = 'costo_por_recibir'`
        )
      ).rows[0];
      assert.deepStrictEqual(col, { data_type: 'boolean', is_nullable: 'NO', column_default: 'false' });
    });

    // Lo que sigue crea datos dentro de una transacción que siempre se revierte
    /** Un INSERT o UPDATE en un SAVEPOINT: nulo si anduvo, o la restricción que lo frenó. */
    const intentar = async (sql: string, params: unknown[]): Promise<string | null> => {
      await client.query('SAVEPOINT intento');
      try {
        await client.query(sql, params);
        await client.query('RELEASE SAVEPOINT intento');
        return null;
      } catch (error: any) {
        await client.query('ROLLBACK TO SAVEPOINT intento');
        return (error.constraint as string) ?? error.code;
      }
    };
    const suf = Date.now();
    async function conDatos(hacer: (d: { usuario: number; intervencion: number; repuesto: number; renglon: number; comprobante: number }) => Promise<void>) {
      await client.query('BEGIN');
      try {
        const uno = async (sql: string, params: unknown[] = []) => Number((await client.query(sql, params)).rows[0].id);
        const usuario = await uno('SELECT id FROM usuarios WHERE es_sistema LIMIT 1');
        const planta = await uno('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`M36 ${suf}`]);
        const sector = await uno('INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`M36 ${suf}`, planta]);
        const maquina = await uno('INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $1, $2, TRUE) RETURNING id', [`M36-${suf}`, sector]);
        const intervencion = await uno(
          `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado)
           VALUES ($1, (SELECT id FROM tipos_intervencion WHERE codigo = 'CORRECTIVO'), $2, 'Prueba M36', 'PENDIENTE') RETURNING id`,
          [maquina, usuario]
        );
        const repuesto = await uno(
          `INSERT INTO repuestos (nombre, codigo, unidad, lleva_stock, cantidad_disponible, costo_unitario) VALUES ($1, $1, 'unidad', FALSE, 0, 0) RETURNING id`,
          [`M36_${suf}`]
        );
        const importacion = await uno(
          `INSERT INTO importaciones_costos (origen, nombre_archivo, huella, estado) VALUES ('ARCHIVO', 'costos.csv', $1, 'IMPORTADA') RETURNING id`,
          ['b'.repeat(64)]
        );
        const comprobante = await uno(
          `INSERT INTO comprobantes_costo (importacion_id, tipo, letra, punto_venta, numero, fecha, proveedor_cuit, proveedor_nombre)
           VALUES ($1, 'FC', 'A', 3, $2, '2026-12-21', $3, 'Proveedor de prueba') RETURNING id`,
          [importacion, Number(String(suf).slice(-8)), `99${String(suf).slice(-9)}`]
        );
        const renglon = await uno(
          `INSERT INTO comprobante_renglones (comprobante_id, orden, intervencion_numero, intervencion_id, descripcion, cantidad, costo_unitario, costo_total)
           VALUES ($1, 1, $2, $2, 'Rebobinado', 1, 1500, 1500) RETURNING id`,
          [comprobante, intervencion]
        );
        await hacer({ usuario, intervencion, repuesto, renglon, comprobante });
      } finally {
        await client.query('ROLLBACK');
      }
    }

    // =========================================================================
    await t.test('M36-04: Los CHECK: lo que cada estado necesita, el uso por recibir y el origen nuevo', async () => {
      await conDatos(async ({ usuario, intervencion, repuesto, renglon }) => {
        const poner = (o: Record<string, unknown>) => {
          const f: Record<string, unknown> = {
            estado: 'ASIGNADO', motivo_pendiente: null, intervencion_id: intervencion, repuesto_id: null,
            tipo_gasto: 'SERVICIO_EXTERNO', manual: false, motivo: null, usuario_id: null, ...o,
          };
          const claves = Object.keys(f);
          return intentar(
            `INSERT INTO renglon_asignaciones (renglon_id, ${claves.join(', ')}) VALUES ($1, ${claves.map((_, i) => `$${i + 2}`).join(', ')})`,
            [renglon, ...claves.map((k) => f[k])]
          );
        };
        const ck = (n: string) => `ck_renglon_asignaciones_${n}`;
        for (const [caso, o, esperado] of [
          ['estado que no existe', { estado: 'OTRO' }, ck('estado')],
          ['mano de obra no es un tipo', { tipo_gasto: 'MANO_OBRA' }, ck('tipo_gasto')],
          ['pendiente sin motivo', { estado: 'PENDIENTE' }, ck('pendiente')],
          ['asignado con motivo de pendiente', { motivo_pendiente: 'SIN_PROCESAR' }, ck('pendiente')],
          ['asignado sin intervención', { intervencion_id: null }, ck('intervencion')],
          ['sin intervención, con una', { estado: 'PENDIENTE', motivo_pendiente: 'SIN_INTERVENCION' }, ck('intervencion')],
          ['al stock sin repuesto', { estado: 'STOCK' }, ck('stock')],
          ['a mano sin usuario', { manual: true }, ck('manual')],
          ['pendiente a mano', { estado: 'PENDIENTE', motivo_pendiente: 'ESPERA_FACTURA', manual: true, usuario_id: usuario }, ck('manual')],
          ['descartado sin motivo', { estado: 'DESCARTADO', manual: true, usuario_id: usuario }, ck('motivo')],
          ['descartado con uno corto', { estado: 'DESCARTADO', manual: true, usuario_id: usuario, motivo: ' No  ' }, ck('motivo')],
        ] as const) {
          assert.strictEqual(await poner(o), esperado, caso);
        }
        for (const o of [
          { estado: 'PENDIENTE', motivo_pendiente: 'SIN_INTERVENCION', intervencion_id: null },
          { estado: 'STOCK', repuesto_id: repuesto, tipo_gasto: 'REPUESTOS' },
          { estado: 'DESCARTADO', manual: true, usuario_id: usuario, motivo: 'No corresponde' },
          { manual: true, usuario_id: usuario },
        ]) {
          assert.strictEqual(await poner(o), null, JSON.stringify(o));
          await client.query('DELETE FROM renglon_asignaciones WHERE renglon_id = $1', [renglon]);
        }

        const uso = (costo: number) =>
          intentar(
            `INSERT INTO intervencion_repuestos (intervencion_id, repuesto_id, cantidad, costo_unitario_aplicado, registrado_por_usuario_id, costo_por_recibir)
             VALUES ($1, $2, 1, $3, $4, TRUE)`,
            [intervencion, repuesto, costo, usuario]
          );
        assert.strictEqual(await uso(10), 'ck_intervencion_repuestos_costo_por_recibir');
        assert.strictEqual(await uso(0), null);
        const costo = (origen: string) =>
          intentar('INSERT INTO repuesto_costos (repuesto_id, costo_unitario, origen, registrado_por_usuario_id) VALUES ($1, 10, $2, $3)', [repuesto, origen, usuario]);
        assert.strictEqual(await costo('COMPROBANTE'), null);
        assert.strictEqual(await costo('OTRO'), 'ck_repuesto_costos_origen');
      });
    });

    // =========================================================================
    await t.test('M36-05: Lo que ya estaba queda por revisar, sin procesar; y al reaplicar no se pisa lo decidido', async () => {
      await conDatos(async ({ intervencion, renglon }) => {
        const fila = async () =>
          (await client.query('SELECT estado, motivo_pendiente, intervencion_id, tipo_gasto, manual FROM renglon_asignaciones WHERE renglon_id = $1', [renglon])).rows;
        assert.deepStrictEqual(await fila(), []);
        await client.query(sinTransaccion(sql036));
        assert.deepStrictEqual(await fila(), [
          { estado: 'PENDIENTE', motivo_pendiente: 'SIN_PROCESAR', intervencion_id: null, tipo_gasto: 'SERVICIO_EXTERNO', manual: false },
        ]);
        await client.query(`UPDATE renglon_asignaciones SET estado = 'ASIGNADO', motivo_pendiente = NULL, intervencion_id = $2 WHERE renglon_id = $1`, [renglon, intervencion]);
        await client.query(sinTransaccion(sql036));
        assert.strictEqual((await fila())[0].estado, 'ASIGNADO');
      });
    });

    // =========================================================================
    await t.test('M36-06: Lo asignado suma en la vista con la fecha del comprobante, y la 017 se puede reaplicar', async () => {
      await conDatos(async ({ intervencion, renglon }) => {
        const vista = async () =>
          (
            await client.query(
              `SELECT g.origen, g.origen_id::int AS origen_id, g.tipo, g.importe::float AS importe, g.repuesto_id,
                      to_char(g.fecha AT TIME ZONE COALESCE((SELECT zona_horaria FROM configuracion_sistema WHERE id = 1), 'America/Argentina/Buenos_Aires'),
                              'YYYY-MM-DD HH24:MI') AS fecha
               FROM v_gastos_intervencion g WHERE g.intervencion_id = $1`,
              [intervencion]
            )
          ).rows;
        await client.query(
          `INSERT INTO renglon_asignaciones (renglon_id, estado, motivo_pendiente, intervencion_id, tipo_gasto)
           VALUES ($1, 'PENDIENTE', 'POSIBLE_REPETIDO', $2, 'SERVICIO_EXTERNO')`,
          [renglon, intervencion]
        );
        assert.deepStrictEqual(await vista(), [], 'Lo pendiente no suma');
        await client.query(`UPDATE renglon_asignaciones SET estado = 'ASIGNADO', motivo_pendiente = NULL WHERE renglon_id = $1`, [renglon]);
        assert.deepStrictEqual(await vista(), [
          { origen: 'RECIBIDO', origen_id: renglon, tipo: 'SERVICIO_EXTERNO', importe: 1500, repuesto_id: null, fecha: '2026-12-21 00:00' },
        ]);
        await client.query('UPDATE intervenciones SET costo_total_estimado = 1500 WHERE id = $1', [intervencion]);
        await client.query(sinTransaccion(leer('017_costos_renglones.sql')));
      });
    });

    // =========================================================================
    await t.test('M36-07: NO_COINCIDE es un motivo de lo pendiente, y no lleva intervención', async () => {
      await conDatos(async ({ intervencion, renglon }) => {
        const poner = (int: number | null) =>
          intentar(
            `INSERT INTO renglon_asignaciones (renglon_id, estado, motivo_pendiente, intervencion_id, tipo_gasto)
             VALUES ($1, 'PENDIENTE', 'NO_COINCIDE', $2, 'SERVICIO_EXTERNO')`,
            [renglon, int]
          );
        assert.strictEqual(await poner(intervencion), 'ck_renglon_asignaciones_intervencion');
        assert.strictEqual(await poner(null), null);
        // Con filas así, la 036 se puede reaplicar
        await client.query(sinTransaccion(sql036));
      });
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
