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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 040 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

const leer = (nombre: string) => fs.readFileSync(path.resolve(__dirname, '../../database/migrations', nombre), 'utf-8');
/** Sin su BEGIN y su COMMIT, para aplicarla dentro de la transacción de la prueba. */
const sinTransaccion = (sql: string) => sql.replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');

test('Migración 040 — Reponer stock (M40-01 a M40-05)', async (t) => {
  let client = await pool.connect();

  try {
    const sql040 = leer('040_reponer_stock.sql');
    const id = async (sql: string, valores: unknown[] = []) => Number((await client.query(sql, valores)).rows[0].id);

    interface Datos {
      usuario: number;
      intervencion: number;
      conStock: number;
      sinStock: number;
      solicitud: number;
    }
    /** Los datos de cada prueba, en una transacción que siempre se deshace. */
    async function conDatos(hacer: (d: Datos) => Promise<void>) {
      const suf = Date.now();
      await client.query('BEGIN');
      try {
        const planta = await id('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`M40_PL_${suf}`]);
        const sector = await id('INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`M40_S_${suf}`, planta]);
        const maquina = await id('INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id', [`M40-${suf}`, 'Máquina M40', sector]);
        const usuario = await id(
          `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo)
           VALUES ($1, 'M40', 'Prueba', 'x', (SELECT id FROM perfiles WHERE nombre = 'ADMINISTRADOR'), TRUE) RETURNING id`,
          [`M40_${suf}`]
        );
        const intervencion = await id(
          `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado, fecha_inicio, responsable_usuario_id)
           VALUES ($1, (SELECT id FROM tipos_intervencion ORDER BY id LIMIT 1), $2, 'Intervención M40', 'EN_PROCESO', NOW(), $2) RETURNING id`,
          [maquina, usuario]
        );
        const repuesto = (nombre: string, lleva: boolean) =>
          id('INSERT INTO repuestos (nombre, lleva_stock, cantidad_disponible) VALUES ($1, $2, 0) RETURNING id', [`${nombre} ${suf}`, lleva]);
        const solicitud = await id(
          `INSERT INTO solicitudes_compra (intervencion_id, destino, asunto, texto, html, csv, creado_por_usuario_id)
           VALUES (NULL, 'compras@sistema.test', 'a', 't', 'h', 'c', $1) RETURNING id`,
          [usuario]
        );
        await hacer({ usuario, intervencion, conStock: await repuesto('Con stock', true), sinStock: await repuesto('Sin stock', false), solicitud });
      } finally {
        await client.query('ROLLBACK');
      }
    }

    /** El nombre de la restricción que lo rechaza, o null si entra. */
    async function intentar(sql: string, valores: unknown[] = []): Promise<string | null> {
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
    const pedido = (d: Datos, o: Record<string, unknown> = {}) => {
      const f: Record<string, unknown> = {
        intervencion_id: null, solicitud_id: d.solicitud, repuesto_id: d.conStock, cantidad: 5, estado: 'PEDIDO', tipo: 'MATERIAL',
        pedido_en: '2026-01-05', creado_por_usuario_id: d.usuario, actualizado_por_usuario_id: d.usuario, ...o,
      };
      const claves = Object.keys(f);
      return [
        `INSERT INTO pedidos_repuesto (${claves.join(', ')}) VALUES (${claves.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
        claves.map((k) => f[k]),
      ] as const;
    };

    // =========================================================================
    await t.test('M40-01: Se aplica dos veces sin error y no cambia ningún dato', async () => {
      await client.query(sql040);
      const foto = async () =>
        (await client.query(
          `SELECT (SELECT md5(COALESCE(string_agg(row_to_json(x)::text, '|' ORDER BY x.id), '')) FROM solicitudes_compra x) AS solicitudes,
                  (SELECT md5(COALESCE(string_agg(row_to_json(x)::text, '|' ORDER BY x.id), '')) FROM pedidos_repuesto x) AS pedidos,
                  (SELECT md5(COALESCE(string_agg(row_to_json(x)::text, '|' ORDER BY x.renglon_id), '')) FROM renglon_asignaciones x) AS asignaciones,
                  (SELECT md5(COALESCE(string_agg(row_to_json(x)::text, '|' ORDER BY x.perfil_id, x.permiso_id), '')) FROM perfil_permiso x) AS permisos`
        )).rows[0];
      const antes = await foto();
      await client.query(sql040);
      assert.deepStrictEqual(await foto(), antes);
    });

    // =========================================================================
    await t.test('M40-02: Sin intervención, solo un repuesto del catálogo que lleve stock', async () => {
      await conDatos(async (d) => {
        for (const [caso, o, esperado] of [
          ['repuesto con stock', {}, null],
          ['un servicio', { tipo: 'SERVICIO', repuesto_id: null, descripcion: 'Rebobinado' }, 'ck_pedidos_repuesto_para_stock'],
          ['texto libre', { repuesto_id: null, descripcion: 'Una correa' }, 'ck_pedidos_repuesto_para_stock'],
          ['repuesto sin stock', { repuesto_id: d.sinStock }, 'ck_pedidos_repuesto_lleva_stock'],
          // En una intervención, como siempre
          ['texto libre de una intervención', { intervencion_id: d.intervencion, solicitud_id: null, repuesto_id: null, descripcion: 'Una correa' }, null],
          ['sin stock de una intervención', { intervencion_id: d.intervencion, solicitud_id: null, repuesto_id: d.sinStock }, null],
        ] as const) {
          assert.strictEqual(await intentar(...(pedido(d, o) as [string, unknown[]])), esperado, caso);
        }
        // Tampoco quedando sin intervención después
        const p = await id(...(pedido(d, { intervencion_id: d.intervencion, solicitud_id: null, repuesto_id: d.sinStock }) as [string, unknown[]]));
        assert.strictEqual(
          await intentar('UPDATE pedidos_repuesto SET intervencion_id = NULL WHERE id = $1', [p]),
          'ck_pedidos_repuesto_lleva_stock'
        );
      });
    });

    // =========================================================================
    await t.test('M40-03: Las recepciones y "el resto no viene"', async () => {
      await conDatos(async (d) => {
        const p = await id(...(pedido(d) as [string, unknown[]]));
        const movimiento = () =>
          id(
            `INSERT INTO movimientos_stock (repuesto_id, tipo, cantidad, delta, stock_resultante, realizado_por_usuario_id)
             VALUES ($1, 'INGRESO', 2, 2, 2, $2) RETURNING id`,
            [d.conStock, d.usuario]
          );
        const recepcion = (mov: number, cantidad: number) =>
          intentar(
            'INSERT INTO pedido_recepciones (pedido_id, cantidad, movimiento_id, recibido_en, registrado_por_usuario_id) VALUES ($1, $2, $3, NOW(), $4)',
            [p, cantidad, mov, d.usuario]
          );
        const m = await movimiento();
        assert.strictEqual(await recepcion(m, 0), 'ck_pedido_recepciones_cantidad');
        assert.strictEqual(await recepcion(m, 2), null);
        // Un ingreso es de una sola recepción
        assert.strictEqual(await recepcion(m, 1), 'uq_pedido_recepciones_movimiento');

        const cerrar = (extra: string) => intentar(`UPDATE pedidos_repuesto SET ${extra} WHERE id = $1`, [p]);
        assert.strictEqual(await cerrar(`resto_no_viene_en = NOW()`), 'ck_pedidos_repuesto_resto');
        assert.strictEqual(await cerrar(`resto_no_viene_en = NOW(), resto_no_viene_por_usuario_id = ${d.usuario}`), 'ck_pedidos_repuesto_resto');
        assert.strictEqual(
          await cerrar(`estado = 'RECIBIDO', recibido_en = NOW(), resto_no_viene_en = NOW(), resto_no_viene_por_usuario_id = ${d.usuario}`),
          null
        );
        await client.query('DELETE FROM pedidos_repuesto WHERE id = $1', [p]);
        assert.strictEqual((await client.query('SELECT 1 FROM pedido_recepciones WHERE pedido_id = $1', [p])).rows.length, 0);
      });
    });

    // =========================================================================
    await t.test('M40-04: Reaplicar la 036 no la vuelve atrás, con un renglón al stock sin repuesto', async () => {
      await conDatos(async (d) => {
        const huella = String(Date.now()).padStart(64, '0');
        const importacion = await id(
          `INSERT INTO importaciones_costos (origen, nombre_archivo, huella, estado) VALUES ('ARCHIVO', 'costos.csv', $1, 'IMPORTADA') RETURNING id`,
          [huella]
        );
        const comprobante = await id(
          `INSERT INTO comprobantes_costo (importacion_id, tipo, letra, punto_venta, numero, fecha, proveedor_cuit, proveedor_nombre)
           VALUES ($1, 'FC', 'A', 4, 40, '2026-01-10', '30000000405', 'Proveedor de prueba') RETURNING id`,
          [importacion]
        );
        const renglon = await id(
          `INSERT INTO comprobante_renglones (comprobante_id, orden, requerimiento, descripcion, cantidad, costo_unitario, costo_total)
           VALUES ($1, 1, $2, 'Correa', 1, 100, 100) RETURNING id`,
          [comprobante, d.solicitud]
        );
        const poner = (o: { intervencion?: number; manual?: boolean }) =>
          intentar(
            `INSERT INTO renglon_asignaciones (renglon_id, estado, intervencion_id, tipo_gasto, manual, usuario_id)
             VALUES ($1, 'STOCK', $2, 'REPUESTOS', $3, $4)
             ON CONFLICT (renglon_id) DO UPDATE SET intervencion_id = EXCLUDED.intervencion_id, manual = EXCLUDED.manual, usuario_id = EXCLUDED.usuario_id`,
            [renglon, o.intervencion ?? null, o.manual ?? false, o.manual ? d.usuario : null]
          );
        assert.strictEqual(await poner({}), null);
        // Una persona también puede mandarlo al stock
        assert.strictEqual(await poner({ manual: true }), null);
        await client.query(sinTransaccion(leer('036_asignar_costos.sql')));
        assert.strictEqual(await poner({ manual: true }), null);
        assert.strictEqual(await poner({ intervencion: d.intervencion }), 'ck_renglon_asignaciones_stock');
        await client.query(sinTransaccion(sql040));
        assert.strictEqual(await poner({}), null);
      });
    });

    // =========================================================================
    await t.test('M40-05: Reaplicar las que crearon las tablas no vuelve a pedir la intervención', async () => {
      await conDatos(async (d) => {
        await client.query(sinTransaccion(leer('034_solicitudes_compra.sql')));
        await client.query(sinTransaccion(leer('038_servicios_de_terceros.sql')));
        assert.strictEqual(await intentar(...(pedido(d) as [string, unknown[]])), null);
      });
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
