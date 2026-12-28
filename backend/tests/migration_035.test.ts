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
  console.error(' BLOQUEO DE SEGURIDAD (MIGRATION 035 TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

test('Migración 035 — Costos recibidos (M35-01 a M35-04)', async (t) => {
  let client = await pool.connect();

  try {
    const sql035 = fs.readFileSync(path.resolve(__dirname, '../../database/migrations/035_costos_recibidos.sql'), 'utf-8');

    const columnas = async (tabla: string) =>
      (
        await client.query(
          `SELECT column_name, is_nullable, column_default, data_type, character_maximum_length, numeric_precision, numeric_scale
           FROM information_schema.columns
           WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position`,
          [tabla]
        )
      ).rows;
    const fks = async (tabla: string) =>
      (
        await client.query(
          `SELECT kcu.column_name AS columna, ccu.table_name AS destino
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name
           JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
           WHERE tc.table_name = $1 AND tc.constraint_type = 'FOREIGN KEY' ORDER BY 1`,
          [tabla]
        )
      ).rows.map((r) => `${r.columna} → ${r.destino}`);

    // =========================================================================
    await t.test('M35-01: Se aplica dos veces sin error', async () => {
      await client.query(sql035);
      await client.query(sql035);
      const r = await client.query(
        `SELECT to_regclass('public.importaciones_costos') IS NOT NULL AS a,
                to_regclass('public.comprobantes_costo') IS NOT NULL AS b,
                to_regclass('public.comprobante_renglones') IS NOT NULL AS c`
      );
      assert.deepStrictEqual(r.rows[0], { a: true, b: true, c: true });
    });

    // =========================================================================
    await t.test('M35-02: Las tablas, las columnas, las FK y los índices', async () => {
      const imp = await columnas('importaciones_costos');
      assert.deepStrictEqual(imp.map((c) => c.column_name), [
        'id', 'origen', 'nombre_archivo', 'remitente', 'huella', 'contenido', 'estado',
        'nuevos', 'repetidos', 'distintos', 'con_error', 'detalle', 'creado_por_usuario_id', 'creado_en',
      ]);
      assert.deepStrictEqual(
        imp.filter((c) => c.is_nullable === 'YES').map((c) => c.column_name).sort(),
        ['contenido', 'creado_por_usuario_id', 'remitente']
      );
      assert.strictEqual(imp.find((c) => c.column_name === 'detalle').data_type, 'jsonb');
      assert.deepStrictEqual(await fks('importaciones_costos'), ['creado_por_usuario_id → usuarios']);

      const comp = await columnas('comprobantes_costo');
      assert.deepStrictEqual(comp.map((c) => c.column_name), [
        'id', 'importacion_id', 'tipo', 'letra', 'punto_venta', 'numero', 'fecha', 'proveedor_id',
        'proveedor_codigo', 'proveedor_cuit', 'proveedor_nombre', 'creado_en',
      ]);
      for (const n of ['letra', 'proveedor_cuit']) {
        const col = comp.find((c) => c.column_name === n);
        assert.strictEqual(col.is_nullable, 'NO', `${n} no nula`);
        assert.match(col.column_default, /''/, `${n} con '' por omisión`);
      }
      assert.deepStrictEqual(
        comp.filter((c) => c.is_nullable === 'YES').map((c) => c.column_name).sort(),
        ['proveedor_codigo', 'proveedor_id', 'proveedor_nombre']
      );
      assert.deepStrictEqual(await fks('comprobantes_costo'), ['importacion_id → importaciones_costos', 'proveedor_id → proveedores']);

      const ren = await columnas('comprobante_renglones');
      assert.deepStrictEqual(ren.map((c) => c.column_name), [
        'id', 'comprobante_id', 'orden', 'intervencion_numero', 'intervencion_id', 'requerimiento', 'repuesto_id',
        'articulo_codigo', 'descripcion', 'cantidad', 'costo_unitario', 'costo_total',
      ]);
      const num = (n: string) => {
        const c = ren.find((x) => x.column_name === n);
        return [c.data_type, c.numeric_precision, c.numeric_scale];
      };
      assert.deepStrictEqual(num('cantidad'), ['numeric', 14, 3]);
      assert.deepStrictEqual(num('costo_unitario'), ['numeric', 14, 2]);
      assert.deepStrictEqual(num('costo_total'), ['numeric', 14, 2]);
      assert.deepStrictEqual(
        ren.filter((c) => c.is_nullable === 'YES').map((c) => c.column_name).sort(),
        ['articulo_codigo', 'intervencion_id', 'intervencion_numero', 'repuesto_id', 'requerimiento']
      );
      assert.deepStrictEqual(await fks('comprobante_renglones'), [
        'comprobante_id → comprobantes_costo', 'intervencion_id → intervenciones', 'repuesto_id → repuestos',
      ]);

      const idx = await client.query(
        `SELECT indexname FROM pg_indexes WHERE tablename IN ('importaciones_costos', 'comprobantes_costo', 'comprobante_renglones')`
      );
      const nombres = idx.rows.map((r) => r.indexname);
      for (const n of ['uq_comprobantes_costo_clave', 'uq_comprobante_renglones_orden', 'idx_comprobante_renglones_intervencion']) {
        assert.ok(nombres.includes(n), n);
      }
    });

    // =========================================================================
    /** Un INSERT en un SAVEPOINT: la fila o la restricción que lo frenó. */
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
    const HUELLA = 'a'.repeat(64);
    const importacion = (o: { origen?: string; estado?: string; huella?: string; nuevos?: number } = {}) =>
      intentar(
        `INSERT INTO importaciones_costos (origen, nombre_archivo, huella, estado, nuevos)
         VALUES ($1, 'costos.csv', $2, $3, $4) RETURNING id, repetidos, distintos, con_error, detalle`,
        [o.origen ?? 'ARCHIVO', o.huella ?? HUELLA, o.estado ?? 'IMPORTADA', o.nuevos ?? 0]
      );
    const comprobante = (imp: number, o: { tipo?: string; letra?: string; numero?: number; cuit?: string; pv?: number } = {}) =>
      intentar(
        `INSERT INTO comprobantes_costo (importacion_id, tipo, letra, punto_venta, numero, fecha, proveedor_cuit)
         VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, $6) RETURNING id, letra, proveedor_cuit`,
        [imp, o.tipo ?? 'FC', o.letra ?? 'A', o.pv ?? 3, o.numero ?? 1, o.cuit ?? '30111111118']
      );
    const renglon = (comp: number, o: { orden?: number; cantidad?: string } = {}) =>
      intentar(
        `INSERT INTO comprobante_renglones (comprobante_id, orden, descripcion, cantidad, costo_unitario, costo_total)
         VALUES ($1, $2, 'Rulemán', $3, 10, 10) RETURNING id`,
        [comp, o.orden ?? 1, o.cantidad ?? '1']
      );

    await t.test('M35-03: Los CHECK (en una transacción que se revierte)', async () => {
      await client.query('BEGIN');
      try {
        const base = await importacion();
        assert.strictEqual(base.ok, true);
        assert.deepStrictEqual(
          [base.fila.repetidos, base.fila.distintos, base.fila.con_error, base.fila.detalle],
          [0, 0, 0, {}],
          'Por omisión, 0 y {}'
        );
        assert.strictEqual((await importacion({ origen: 'MAIL', estado: 'RECHAZADA' })).ok, true);
        assert.strictEqual((await importacion({ estado: 'CON_ERRORES' })).ok, true);
        assert.strictEqual((await importacion({ origen: 'FTP' })).codigo, 'ck_importaciones_costos_origen');
        assert.strictEqual((await importacion({ estado: 'OTRO' })).codigo, 'ck_importaciones_costos_estado');
        assert.strictEqual((await importacion({ nuevos: -1 })).codigo, 'ck_importaciones_costos_cantidades');
        assert.strictEqual((await importacion({ huella: 'x'.repeat(64) })).codigo, 'ck_importaciones_costos_huella');

        const imp = Number(base.fila.id);
        const fc = await comprobante(imp, { numero: 10 });
        assert.strictEqual(fc.ok, true);
        assert.strictEqual((await comprobante(imp, { tipo: 'XX', numero: 11 })).codigo, 'ck_comprobantes_costo_tipo');
        assert.strictEqual((await comprobante(imp, { numero: -1 })).codigo, 'ck_comprobantes_costo_numeros');
        assert.strictEqual((await comprobante(imp, { pv: -1, numero: 12 })).codigo, 'ck_comprobantes_costo_numeros');
        assert.strictEqual((await comprobante(imp, { cuit: '30-11111118', numero: 13 })).codigo, 'ck_comprobantes_costo_cuit');
        assert.strictEqual((await comprobante(imp, { tipo: 'RI', letra: '', cuit: '', pv: 0, numero: 14 })).ok, true, 'Un remito, sin letra ni CUIT');

        const comp = Number(fc.fila.id);
        assert.strictEqual((await renglon(comp)).ok, true);
        assert.strictEqual((await renglon(comp, { orden: 2, cantidad: '-1' })).ok, true, 'Negativa, como en una NC');
        assert.strictEqual((await renglon(comp, { orden: 3, cantidad: '0' })).codigo, 'ck_comprobante_renglones_cantidad');
        assert.strictEqual((await renglon(comp, { orden: 0 })).codigo, 'ck_comprobante_renglones_orden');
      } finally {
        await client.query('ROLLBACK');
      }
    });

    // =========================================================================
    await t.test('M35-04: Las claves: un comprobante una vez, también sin letra ni CUIT; un renglón por orden (se revierte)', async () => {
      await client.query('BEGIN');
      try {
        const imp = Number((await importacion()).fila.id);
        assert.strictEqual((await comprobante(imp, { numero: 20 })).ok, true);
        assert.strictEqual((await comprobante(imp, { numero: 20 })).codigo, 'uq_comprobantes_costo_clave');
        assert.strictEqual((await comprobante(imp, { numero: 20, letra: 'B' })).ok, true, 'Otra letra, otro comprobante');
        assert.strictEqual((await comprobante(imp, { numero: 20, cuit: '30222222223' })).ok, true, 'Otro proveedor, otro comprobante');
        assert.strictEqual((await comprobante(imp, { numero: 20, tipo: 'NC' })).ok, true, 'Otro tipo, otro comprobante');

        // Sin letra ni CUIT: el '' por omisión hace que la clave los compare
        const sinDatos = (numero: number) =>
          intentar(
            `INSERT INTO comprobantes_costo (importacion_id, tipo, punto_venta, numero, fecha)
             VALUES ($1, 'RI', 0, $2, CURRENT_DATE) RETURNING id, letra, proveedor_cuit`,
            [imp, numero]
          );
        const ri = await sinDatos(21);
        assert.deepStrictEqual([ri.ok, ri.fila.letra, ri.fila.proveedor_cuit], [true, '', '']);
        assert.strictEqual((await sinDatos(21)).codigo, 'uq_comprobantes_costo_clave');

        const comp = Number(ri.fila.id);
        assert.strictEqual((await renglon(comp, { orden: 1 })).ok, true);
        assert.strictEqual((await renglon(comp, { orden: 1 })).codigo, 'uq_comprobante_renglones_orden');
      } finally {
        await client.query('ROLLBACK');
      }
    });
  } finally {
    client = await clienteSano(client);
    client.release();
  }
});
