// Las pruebas nunca mandan un mail de verdad
process.env.EMAIL_TRANSPORTE = 'simulado';

import { test } from 'node:test';
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { sign } from 'hono/jwt';
import { pool } from '../functions/db.ts';
import { clienteSano } from './conexion.ts';
import app from '../functions/api.ts';
import { JWT_SECRET } from '../functions/config.ts';
import { aWindows1252 } from '../functions/compras/csvSolicitud.ts';
import { COLUMNAS_COSTOS, type ColumnaCostos } from '../functions/compras/leerCostos.ts';

// Identificación estricta de la rama de Neon
const dbUrl = process.env.DATABASE_URL || '';
const testBranchId = process.env.NEON_TEST_BRANCH_ID;

if (!testBranchId || !dbUrl.includes(testBranchId) || dbUrl.includes('ep-broad-fog-b5p3znyl')) {
  console.error('===============================================================');
  console.error(' BLOQUEO DE SEGURIDAD (IMPORTAR COSTOS TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

async function tokenDe(u: { id: number; legajo: string }) {
  return sign(
    { sub: String(u.id), legajo: u.legajo, sv: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
    JWT_SECRET,
    'HS256'
  );
}

interface Respuesta {
  status: number;
  cuerpo: any;
}

async function pedir(method: string, path: string, token: string | null, body?: unknown): Promise<Respuesta> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await app.request(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const texto = await r.text();
  let cuerpo: any = texto;
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    // no es JSON
  }
  return { status: r.status, cuerpo };
}

type Fila = Partial<Record<ColumnaCostos, string>>;
/** Un CSV de costos en Windows-1252, con CRLF. */
const csv = (filas: Fila[], columnas: readonly string[] = COLUMNAS_COSTOS) =>
  aWindows1252(
    [columnas.join(';'), ...filas.map((f) => columnas.map((c) => f[c as ColumnaCostos] ?? '').join(';'))].join('\r\n') + '\r\n'
  );

test('Etapa CO2 — Importar los costos del sistema contable (IC-01 a IC-12)', async (t) => {
  let client = await pool.connect();

  const suf = Date.now();
  const createdPlantaIds: number[] = [];
  const createdSectorIds: number[] = [];
  const createdMaquinaIds: number[] = [];
  const createdUsuarioIds: number[] = [];
  const createdProveedorIds: number[] = [];
  const createdRepuestoIds: number[] = [];
  const createdIntervencionIds: number[] = [];

  const inicio = (await client.query(
    'SELECT compras_email, actualizado_en FROM configuracion_sistema WHERE id = 1'
  )).rows[0];

  try {
    const COMPRAS = `compras_${suf}@sistema.test`;
    const ponerCompras = (email: string | null) =>
      client.query('UPDATE configuracion_sistema SET compras_email = $1 WHERE id = 1', [email]);
    await ponerCompras(COMPRAS);

    const passHash = await bcrypt.hash('pass123', 10);
    const perfil = async (nombre: string) =>
      Number((await client.query('SELECT id FROM perfiles WHERE nombre = $1', [nombre])).rows[0].id);

    const plId = Number((await client.query('INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`IC_PL_${suf}`])).rows[0].id);
    createdPlantaIds.push(plId);
    const sId = Number((await client.query(
      'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`Sector IC ${suf}`, plId]
    )).rows[0].id);
    createdSectorIds.push(sId);
    const mId = Number((await client.query(
      'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
      [`IC-${suf}`, 'Pintadora de prueba', sId]
    )).rows[0].id);
    createdMaquinaIds.push(mId);

    async function crearUsuario(clave: string, perfilNombre: string) {
      const legajo = `IC_${clave}_${suf}`;
      const id = Number((await client.query(
        `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
         VALUES ($1, $2, 'Prueba', $3, $4, TRUE, 1) RETURNING id`,
        [legajo, clave, passHash, await perfil(perfilNombre)]
      )).rows[0].id);
      createdUsuarioIds.push(id);
      await client.query('INSERT INTO usuario_sector (usuario_id, sector_id) VALUES ($1, $2)', [id, sId]);
      return { id, legajo, token: await tokenDe({ id, legajo }) };
    }
    const A = await crearUsuario('Admin', 'ADMINISTRADOR');
    const R = await crearUsuario('Resp', 'RESPONSABLE_MANTENIMIENTO');
    const C = await crearUsuario('Consulta', 'CONSULTA');

    // Proveedores y repuestos con su código del sistema contable
    async function crearProveedor(nombre: string, codigoExterno: string) {
      const r = await pedir('POST', '/api/proveedores', A.token, { nombre: `${nombre} ${suf}`, codigo_externo: codigoExterno });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      createdProveedorIds.push(Number(r.cuerpo.id));
      return { id: Number(r.cuerpo.id), codigo: codigoExterno };
    }
    const provA = await crearProveedor('Rodamientos Ejemplo', `PA${suf}`);
    const provB = await crearProveedor('Bobinados Ejemplo', `PB${suf}`);
    async function crearRepuesto(nombre: string, codigoExterno: string) {
      const r = await pedir('POST', '/api/repuestos', A.token, {
        codigo: `IC${createdRepuestoIds.length}_${suf}`, nombre: `${nombre} ${suf}`, unidad: 'unidad', lleva_stock: true,
        stock_inicial: 5, costo_unitario: 100, codigo_externo: codigoExterno,
      });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      createdRepuestoIds.push(Number(r.cuerpo.id));
      return { id: Number(r.cuerpo.id), codigo: codigoExterno };
    }
    const artA = await crearRepuesto('Rulemán 6204', `A${suf}`);
    const artB = await crearRepuesto('Grasa de litio', `B${suf}`);

    // Intervenciones: una vigente y una eliminada; y un número que no existe
    async function crearIntervencion() {
      const r = await pedir('POST', '/api/intervenciones', A.token, { maquina_id: mId, descripcion: 'Falla prueba IC', detiene_maquina: false });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      const id = Number(r.cuerpo.id);
      createdIntervencionIds.push(id);
      return id;
    }
    const intVig = await crearIntervencion();
    const intEl = await crearIntervencion();
    await client.query(
      `UPDATE intervenciones SET eliminado_en = NOW(), eliminado_por_usuario_id = $1, motivo_eliminacion = 'Prueba IC' WHERE id = $2`,
      [A.id, intEl]
    );
    const intNoExiste = Number((await client.query('SELECT COALESCE(max(id), 0) + 1000000 AS n FROM intervenciones')).rows[0].n);

    const CUIT1 = `30${String(suf).slice(-9)}`;
    const CUIT2 = `33${String(suf).slice(-9)}`;
    const CUIT3 = `27${String(suf).slice(-9)}`;
    const N = Number(String(suf).slice(-7)) * 100; // números de comprobante de esta corrida
    const pad = (n: number) => String(n).padStart(8, '0');

    async function subir(bytes: Buffer, o: { simular?: boolean; token?: string; nombre?: string } = {}): Promise<Respuesta> {
      const formulario = new FormData();
      formulario.append('archivo', new File([new Uint8Array(bytes)], o.nombre ?? `costos-${suf}.csv`, { type: 'text/csv' }));
      const r = await app.request(`/api/costos-recibidos/importaciones${o.simular ? '?simular=true' : ''}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${o.token ?? A.token}` },
        body: formulario,
      });
      const texto = await r.text();
      return { status: r.status, cuerpo: JSON.parse(texto) };
    }
    const comprobantesDe = async (cuits: string[], numeros: number[]) =>
      (await client.query(
        `SELECT c.id, c.tipo, c.letra, c.punto_venta, c.numero::int AS numero, to_char(c.fecha, 'YYYY-MM-DD') AS fecha,
                c.proveedor_id::int AS proveedor_id, c.proveedor_codigo, c.proveedor_cuit, c.proveedor_nombre, c.importacion_id::int AS importacion_id
         FROM comprobantes_costo c WHERE c.proveedor_cuit = ANY($1) OR c.numero = ANY($2::bigint[]) ORDER BY c.numero, c.tipo`,
        [cuits, numeros]
      )).rows;
    const renglonesDe = async (comprobanteId: number) =>
      (await client.query(
        `SELECT orden, intervencion_numero::int AS intervencion_numero, intervencion_id::int AS intervencion_id,
                requerimiento::int AS requerimiento, repuesto_id::int AS repuesto_id, articulo_codigo, descripcion,
                cantidad::text AS cantidad, costo_unitario::text AS costo_unitario, costo_total::text AS costo_total
         FROM comprobante_renglones WHERE comprobante_id = $1 ORDER BY orden`,
        [comprobanteId]
      )).rows;
    const cuentaImportaciones = async () =>
      Number((await client.query('SELECT count(*)::int AS n FROM importaciones_costos WHERE creado_por_usuario_id = ANY($1)', [createdUsuarioIds])).rows[0].n);

    // IC-12: lo que no puede cambiar, antes de importar nada
    const foto = async () => ({
      intervenciones: (await client.query('SELECT row_to_json(i) AS f FROM intervenciones i WHERE id = ANY($1) ORDER BY id', [createdIntervencionIds])).rows.map((r) => r.f),
      repuestos: (await client.query('SELECT row_to_json(r) AS f FROM repuestos r WHERE id = ANY($1) ORDER BY id', [createdRepuestoIds])).rows.map((r) => r.f),
      proveedores: (await client.query('SELECT row_to_json(p) AS f FROM proveedores p WHERE id = ANY($1) ORDER BY id', [createdProveedorIds])).rows.map((r) => r.f),
      cuentas: (await client.query(
        `SELECT (SELECT count(*)::int FROM repuestos) AS repuestos,
                (SELECT count(*)::int FROM proveedores) AS proveedores,
                (SELECT count(*)::int FROM movimientos_stock WHERE repuesto_id = ANY($1) OR intervencion_id = ANY($2)) AS movimientos,
                (SELECT count(*)::int FROM repuesto_costos WHERE repuesto_id = ANY($1)) AS repuesto_costos,
                (SELECT count(*)::int FROM intervencion_repuestos WHERE intervencion_id = ANY($2)) AS usos,
                (SELECT count(*)::int FROM intervencion_costos WHERE intervencion_id = ANY($2)) AS costos`,
        [createdRepuestoIds, createdIntervencionIds]
      )).rows[0],
      reporteCostos: await reporte('costos'),
      reporteRepuestos: await reporte('repuestos'),
    });
    const desdeReporte = new Date(Date.now() - 30 * 86400000).toISOString();
    const hastaReporte = new Date(Date.now() + 86400000).toISOString();
    async function reporte(cual: string) {
      const r = await pedir('GET', `/api/reportes/${cual}?desde=${desdeReporte}&hasta=${hastaReporte}&sector_id=${sId}`, A.token);
      assert.strictEqual(r.status, 200, `reporte de ${cual}: ${JSON.stringify(r.cuerpo)}`);
      return r.cuerpo;
    }
    const fotoInicial = await foto();

    // El ejemplo de docs/formatos-compras.md, sección 2, con los datos de esta corrida
    const ejemplo: Fila[] = [
      { tipo: 'FC', letra: 'A', punto_venta: '3', numero: String(N + 1), fecha: '21/12/2026', proveedor_codigo: provA.codigo, proveedor_cuit: CUIT1, proveedor_nombre: 'Rodamientos Ejemplo', renglon: '1', intervencion: String(intVig), requerimiento: '12', articulo_codigo: artA.codigo, descripcion: 'Rulemán 6204', cantidad: '4', costo_unitario: '8500,00', costo_total: '34000,00' },
      { tipo: 'FC', letra: 'A', punto_venta: '3', numero: String(N + 1), fecha: '21/12/2026', proveedor_codigo: provA.codigo, proveedor_cuit: CUIT1, proveedor_nombre: 'Rodamientos Ejemplo', renglon: '2', intervencion: String(intVig), requerimiento: '12', descripcion: 'Correa a medida según muestra', cantidad: '1', costo_unitario: '21000,00', costo_total: '21000,00' },
      { tipo: 'FC', letra: 'A', punto_venta: '1', numero: String(N + 2), fecha: '22/12/2026', proveedor_codigo: provB.codigo, proveedor_cuit: CUIT2, proveedor_nombre: 'Bobinados Ejemplo', renglon: '1', intervencion: String(intVig), requerimiento: '12', descripcion: 'Rebobinado de motor', cantidad: '1', costo_unitario: '185000,00', costo_total: '185000,00' },
      { tipo: 'RI', punto_venta: '0', numero: String(N + 3), fecha: '22/12/2026', renglon: '1', intervencion: String(intVig), requerimiento: '12', articulo_codigo: artB.codigo, descripcion: 'Grasa de litio', cantidad: '0,5', costo_unitario: '12000,00', costo_total: '6000,00' },
      { tipo: 'NC', letra: 'A', punto_venta: '3', numero: String(N + 4), fecha: '28/12/2026', proveedor_codigo: provA.codigo, proveedor_cuit: CUIT1, proveedor_nombre: 'Rodamientos Ejemplo', renglon: '1', intervencion: String(intVig), requerimiento: '12', articulo_codigo: artA.codigo, descripcion: 'Rulemán 6204', cantidad: '-1', costo_unitario: '8500,00', costo_total: '-8500,00' },
    ];
    const archivoEjemplo = csv(ejemplo);
    const numerosEjemplo = [N + 1, N + 2, N + 3, N + 4];

    // =========================================================================
    await t.test('IC-01: Apagada, 409; sin permiso para subir o para ver, 403', async () => {
      try {
        await ponerCompras(null);
        for (const [metodo, ruta] of [
          ['GET', '/api/costos-recibidos/importaciones'],
          ['GET', '/api/costos-recibidos/importaciones/1'],
          ['GET', '/api/costos-recibidos/comprobantes'],
        ] as const) {
          const r = await pedir(metodo, ruta, A.token);
          assert.deepStrictEqual([r.status, r.cuerpo.codigo], [409, 'COMPRAS_NO_CONFIGURADO'], ruta);
        }
        const subida = await subir(archivoEjemplo);
        assert.deepStrictEqual([subida.status, subida.cuerpo.codigo], [409, 'COMPRAS_NO_CONFIGURADO']);
      } finally {
        await ponerCompras(COMPRAS);
      }
      // Subir: solo CONFIGURACION_GESTIONAR
      for (const [quien, token] of [['responsable', R.token], ['consulta', C.token]] as const) {
        assert.strictEqual((await subir(archivoEjemplo, { token })).status, 403, `${quien} no sube`);
        assert.strictEqual((await subir(archivoEjemplo, { token, simular: true })).status, 403, `${quien} no simula`);
      }
      // Ver: REPUESTOS_GESTIONAR
      for (const ruta of ['/api/costos-recibidos/importaciones', '/api/costos-recibidos/comprobantes']) {
        assert.strictEqual((await pedir('GET', ruta, C.token)).status, 403, `consulta no ve ${ruta}`);
        assert.strictEqual((await pedir('GET', ruta, R.token)).status, 200, `el responsable ve ${ruta}`);
      }
      assert.strictEqual((await pedir('GET', '/api/costos-recibidos/comprobantes', null)).status, 401);
      assert.strictEqual(await cuentaImportaciones(), 0, 'No quedó nada');
    });

    // =========================================================================
    let importacionEjemplo = 0;
    await t.test('IC-02: El ejemplo entra: cantidades, total, renglones, y repuesto y proveedor por su código', async () => {
      const r = await subir(archivoEjemplo, { nombre: 'costos-20261228-0940.csv' });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      importacionEjemplo = r.cuerpo.id;
      assert.ok(Number.isInteger(importacionEjemplo) && importacionEjemplo > 0);
      assert.deepStrictEqual(
        { ...r.cuerpo, id: 0 },
        {
          id: 0, simulada: false, estado: 'IMPORTADA', nuevos: 4, repetidos: 0, distintos: 0, con_error: 0,
          renglones: 5, sin_intervencion: 0, asignados: 2, por_revisar: 0, al_stock: 3, total: 237500, errores: [], advertencias: [],
          por_intervencion: [
            { intervencion: { id: intVig, maquina: { codigo: `IC-${suf}`, nombre: 'Pintadora de prueba' } }, importe: 206000 },
            { intervencion: null, importe: 31500 },
          ],
          comprobantes_distintos: [],
        }
      );

      const comps = await comprobantesDe([CUIT1, CUIT2], numerosEjemplo);
      assert.deepStrictEqual(
        comps.map((c) => [c.tipo, c.letra, c.punto_venta, c.numero, c.fecha, c.proveedor_id, c.proveedor_codigo, c.proveedor_cuit, c.proveedor_nombre, c.importacion_id]),
        [
          ['FC', 'A', 3, N + 1, '2026-12-21', provA.id, provA.codigo, CUIT1, 'Rodamientos Ejemplo', importacionEjemplo],
          ['FC', 'A', 1, N + 2, '2026-12-22', provB.id, provB.codigo, CUIT2, 'Bobinados Ejemplo', importacionEjemplo],
          ['RI', '', 0, N + 3, '2026-12-22', null, null, '', null, importacionEjemplo],
          ['NC', 'A', 3, N + 4, '2026-12-28', provA.id, provA.codigo, CUIT1, 'Rodamientos Ejemplo', importacionEjemplo],
        ]
      );
      assert.deepStrictEqual(await renglonesDe(comps[0].id), [
        { orden: 1, intervencion_numero: intVig, intervencion_id: intVig, requerimiento: 12, repuesto_id: artA.id, articulo_codigo: artA.codigo, descripcion: 'Rulemán 6204', cantidad: '4.000', costo_unitario: '8500.00', costo_total: '34000.00' },
        { orden: 2, intervencion_numero: intVig, intervencion_id: intVig, requerimiento: 12, repuesto_id: null, articulo_codigo: null, descripcion: 'Correa a medida según muestra', cantidad: '1.000', costo_unitario: '21000.00', costo_total: '21000.00' },
      ]);
      const [ri] = await renglonesDe(comps[2].id);
      assert.deepStrictEqual([ri.repuesto_id, ri.cantidad, ri.costo_total], [artB.id, '0.500', '6000.00']);
      const [nc] = await renglonesDe(comps[3].id);
      assert.deepStrictEqual([nc.cantidad, nc.costo_unitario, nc.costo_total], ['-1.000', '8500.00', '-8500.00']);

      // Lo guardado del archivo
      const fila = (await client.query(
        'SELECT origen, nombre_archivo, remitente, huella, contenido, estado, nuevos, creado_por_usuario_id::int AS por FROM importaciones_costos WHERE id = $1',
        [importacionEjemplo]
      )).rows[0];
      assert.deepStrictEqual(
        [fila.origen, fila.nombre_archivo, fila.remitente, fila.estado, fila.nuevos, fila.por],
        ['ARCHIVO', 'costos-20261228-0940.csv', null, 'IMPORTADA', 4, A.id]
      );
      assert.strictEqual(fila.huella, createHash('sha256').update(archivoEjemplo).digest('hex'));
      assert.ok(aWindows1252(fila.contenido).equals(archivoEjemplo), 'El contenido, como llegó');

      // La lista y el detalle
      const detalle = await pedir('GET', `/api/costos-recibidos/importaciones/${importacionEjemplo}`, R.token);
      assert.strictEqual(detalle.status, 200, JSON.stringify(detalle.cuerpo));
      assert.deepStrictEqual(
        [detalle.cuerpo.estado, detalle.cuerpo.nuevos, detalle.cuerpo.renglones, detalle.cuerpo.total, detalle.cuerpo.errores, detalle.cuerpo.advertencias, detalle.cuerpo.huella],
        ['IMPORTADA', 4, 5, 237500, [], [], fila.huella]
      );
      assert.deepStrictEqual(detalle.cuerpo.creado_por, { id: A.id, nombre: 'Admin', apellido: 'Prueba' });
      assert.ok(!('contenido' in detalle.cuerpo), 'Sin el contenido');
      const lista = await pedir('GET', '/api/costos-recibidos/importaciones?limit=100', R.token);
      const item = lista.cuerpo.importaciones.find((x: any) => x.id === importacionEjemplo);
      assert.ok(item, 'En la lista');
      assert.ok(!('contenido' in item) && !('errores' in item), 'La lista, sin el contenido ni el detalle');
      assert.strictEqual((await pedir('GET', '/api/costos-recibidos/importaciones/999999999', R.token)).cuerpo.codigo, 'IMPORTACION_NO_ENCONTRADA');
    });

    // =========================================================================
    await t.test('IC-03: simular da el mismo resultado y no guarda nada', async () => {
      const archivo = csv([
        { tipo: 'FC', letra: 'B', punto_venta: '5', numero: String(N + 5), fecha: '20/12/2026', proveedor_codigo: provB.codigo, proveedor_cuit: CUIT2, proveedor_nombre: 'Bobinados Ejemplo', renglon: '1', intervencion: String(intVig), articulo_codigo: `NUEVO${suf}`, descripcion: 'Bobina', cantidad: '2', costo_unitario: '100,50', costo_total: '201,00' },
        { tipo: 'FC', letra: 'B', punto_venta: '5', numero: String(N + 5), fecha: '20/12/2026', proveedor_codigo: provB.codigo, proveedor_cuit: CUIT2, proveedor_nombre: 'Bobinados Ejemplo', renglon: '2', descripcion: 'Flete', cantidad: '1', costo_unitario: '50', costo_total: '50' },
        { tipo: 'FC', letra: 'A', punto_venta: '3', numero: String(N + 1), fecha: '21/12/2026', proveedor_codigo: provA.codigo, proveedor_cuit: CUIT1, proveedor_nombre: 'Rodamientos Ejemplo', renglon: '1', intervencion: String(intVig), requerimiento: '12', articulo_codigo: artA.codigo, descripcion: 'Rulemán 6204', cantidad: '4', costo_unitario: '8500,00', costo_total: '34000,00' },
      ]);
      const antes = { importaciones: await cuentaImportaciones(), comprobantes: await comprobantesDe([CUIT1, CUIT2], []) };
      const simulada = await subir(archivo, { simular: true });
      assert.strictEqual(simulada.status, 200, JSON.stringify(simulada.cuerpo));
      assert.deepStrictEqual([simulada.cuerpo.id, simulada.cuerpo.simulada], [null, true]);
      assert.deepStrictEqual({ importaciones: await cuentaImportaciones(), comprobantes: await comprobantesDe([CUIT1, CUIT2], []) }, antes, 'No guardó nada');

      const real = await subir(archivo);
      assert.strictEqual(real.status, 201, JSON.stringify(real.cuerpo));
      assert.deepStrictEqual({ ...real.cuerpo, id: null, simulada: true }, simulada.cuerpo, 'El mismo resultado');
      assert.deepStrictEqual(
        [real.cuerpo.estado, real.cuerpo.nuevos, real.cuerpo.repetidos, real.cuerpo.distintos, real.cuerpo.renglones, real.cuerpo.sin_intervencion, real.cuerpo.total],
        ['IMPORTADA', 1, 0, 1, 2, 1, 251]
      );
    });

    // =========================================================================
    await t.test('IC-04: El mismo archivo dos veces: todo repetido, sin filas nuevas', async () => {
      const antes = { importaciones: await cuentaImportaciones(), comprobantes: await comprobantesDe([CUIT1, CUIT2], numerosEjemplo) };
      const r = await subir(archivoEjemplo);
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      assert.deepStrictEqual(
        { ...r.cuerpo, id: 0 },
        {
          id: 0, simulada: false, estado: 'IMPORTADA', nuevos: 0, repetidos: 4, distintos: 0, con_error: 0,
          renglones: 0, sin_intervencion: 0, asignados: 0, por_revisar: 0, al_stock: 0, total: 0, errores: [], advertencias: [],
          por_intervencion: [], comprobantes_distintos: [],
        }
      );
      assert.deepStrictEqual(await comprobantesDe([CUIT1, CUIT2], numerosEjemplo), antes.comprobantes, 'Sin filas nuevas');
      assert.strictEqual(await cuentaImportaciones(), antes.importaciones + 1, 'El archivo sí queda registrado');
    });

    // =========================================================================
    await t.test('IC-05: El mismo comprobante con otro importe: distinto, sin cambiar lo guardado', async () => {
      const cambiado = ejemplo.slice(0, 2).map((f, i) => (i === 1 ? { ...f, costo_unitario: '22000,00', costo_total: '22000,00' } : f));
      const [comp] = (await comprobantesDe([CUIT1], [N + 1])).filter((c) => c.numero === N + 1);
      const antes = await renglonesDe(comp.id);
      const r = await subir(csv(cambiado));
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      assert.deepStrictEqual(
        [r.cuerpo.estado, r.cuerpo.nuevos, r.cuerpo.repetidos, r.cuerpo.distintos, r.cuerpo.con_error],
        ['IMPORTADA', 0, 0, 1, 0]
      );
      assert.deepStrictEqual(r.cuerpo.advertencias, [`Línea 2: la factura A 0003-${pad(N + 1)} ya estaba, con datos distintos. No se cambió nada`]);
      assert.deepStrictEqual(await renglonesDe(comp.id), antes, 'Lo guardado no cambia');
    });

    // =========================================================================
    let importacionConErrores = 0;
    await t.test('IC-06: Un comprobante mal y dos bien: entran dos, con el error y su línea', async () => {
      const fc = (numero: number, renglon: string, cambios: Fila = {}): Fila => ({
        tipo: 'FC', letra: 'A', punto_venta: '7', numero: String(numero), fecha: '23/12/2026', proveedor_codigo: provA.codigo,
        proveedor_cuit: CUIT1, proveedor_nombre: 'Rodamientos Ejemplo', renglon, intervencion: String(intVig),
        descripcion: 'Rulemán', cantidad: '1', costo_unitario: '10,00', costo_total: '10,00', ...cambios,
      });
      const r = await subir(csv([fc(N + 10, '1'), fc(N + 11, '1'), fc(N + 11, '2', { costo_total: '1.000,00' }), fc(N + 12, '1')]));
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      importacionConErrores = r.cuerpo.id;
      assert.deepStrictEqual(
        [r.cuerpo.estado, r.cuerpo.nuevos, r.cuerpo.con_error, r.cuerpo.renglones, r.cuerpo.total],
        ['CON_ERRORES', 2, 1, 2, 20]
      );
      assert.deepStrictEqual(r.cuerpo.errores, ['Línea 4, costo_total: «1.000,00» no puede llevar separador de miles']);
      const numeros = (await comprobantesDe([], [N + 10, N + 11, N + 12])).map((c) => c.numero);
      assert.deepStrictEqual(numeros, [N + 10, N + 12], 'El 11 no entró, ni su renglón bueno');
      const detalle = await pedir('GET', `/api/costos-recibidos/importaciones/${importacionConErrores}`, R.token);
      assert.deepStrictEqual([detalle.cuerpo.estado, detalle.cuerpo.con_error, detalle.cuerpo.errores], ['CON_ERRORES', 1, r.cuerpo.errores]);
    });

    // =========================================================================
    await t.test('IC-07: Archivo rechazado: queda registrado y no entra nada', async () => {
      const sinColumna = csv(ejemplo, COLUMNAS_COSTOS.filter((c) => c !== 'costo_total'));
      const antes = await comprobantesDe([CUIT1, CUIT2], numerosEjemplo);
      for (const [caso, bytes, error] of [
        ['sin una columna', sinColumna, 'Falta la columna costo_total'],
        ['vacío', Buffer.alloc(0), 'El archivo está vacío'],
      ] as const) {
        const r = await subir(bytes);
        assert.strictEqual(r.status, 201, `${caso}: ${JSON.stringify(r.cuerpo)}`);
        assert.deepStrictEqual(
          { ...r.cuerpo, id: 0 },
          {
            id: 0, simulada: false, estado: 'RECHAZADA', nuevos: 0, repetidos: 0, distintos: 0, con_error: 0,
            renglones: 0, sin_intervencion: 0, asignados: 0, por_revisar: 0, al_stock: 0, total: 0, errores: [error], advertencias: [],
            por_intervencion: [], comprobantes_distintos: [],
          },
          caso
        );
        const fila = (await client.query(
          'SELECT estado, huella, contenido IS NOT NULL AS con_contenido, (SELECT count(*)::int FROM comprobantes_costo WHERE importacion_id = $1) AS comprobantes FROM importaciones_costos WHERE id = $1',
          [r.cuerpo.id]
        )).rows[0];
        assert.deepStrictEqual(
          [fila.estado, fila.huella, fila.con_contenido, fila.comprobantes],
          ['RECHAZADA', createHash('sha256').update(bytes).digest('hex'), true, 0],
          caso
        );
      }
      assert.deepStrictEqual(await comprobantesDe([CUIT1, CUIT2], numerosEjemplo), antes);

      // Sin el archivo: 422 y no queda nada
      const n = await cuentaImportaciones();
      const sinArchivo = await app.request('/api/costos-recibidos/importaciones', {
        method: 'POST', headers: { Authorization: `Bearer ${A.token}`, 'Content-Type': 'application/json' }, body: '{}',
      });
      assert.strictEqual(sinArchivo.status, 422);
      const simularMal = await app.request('/api/costos-recibidos/importaciones?simular=si', {
        method: 'POST', headers: { Authorization: `Bearer ${A.token}` }, body: new FormData(),
      });
      assert.strictEqual(simularMal.status, 422);
      assert.strictEqual(await cuentaImportaciones(), n);
    });

    // =========================================================================
    await t.test('IC-08: Intervención inexistente, eliminada y vacía: entra, con la advertencia que corresponde', async () => {
      const fc = (renglon: string, intervencion: string): Fila => ({
        tipo: 'FC', letra: 'A', punto_venta: '8', numero: String(N + 20), fecha: '24/12/2026', proveedor_codigo: provA.codigo,
        proveedor_cuit: CUIT1, proveedor_nombre: 'Rodamientos Ejemplo', renglon, intervencion, descripcion: 'Rulemán',
        cantidad: '1', costo_unitario: '10,00', costo_total: '10,00',
      });
      const r = await subir(csv([fc('1', String(intNoExiste)), fc('2', String(intEl)), fc('3', '')]));
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      assert.deepStrictEqual(
        [r.cuerpo.estado, r.cuerpo.nuevos, r.cuerpo.renglones, r.cuerpo.sin_intervencion, r.cuerpo.errores],
        ['IMPORTADA', 1, 3, 3, []]
      );
      assert.deepStrictEqual(r.cuerpo.advertencias, [
        `Línea 2: la intervención N.º ${intNoExiste} no existe`,
        `Línea 3: la intervención N.º ${intEl} está eliminada`,
        'Línea 4: sin número de intervención. Mantenimiento la elige a mano',
      ]);
      const [comp] = await comprobantesDe([], [N + 20]);
      assert.deepStrictEqual(
        (await renglonesDe(comp.id)).map((x) => [x.intervencion_numero, x.intervencion_id]),
        [[intNoExiste, null], [intEl, null], [null, null]],
        'El número, como vino; la intervención, vacía'
      );
      const lista = await pedir('GET', `/api/costos-recibidos/comprobantes?intervencion=${intEl}`, R.token);
      assert.strictEqual(lista.status, 200, JSON.stringify(lista.cuerpo));
      const item = lista.cuerpo.comprobantes.find((x: any) => x.id === Number(comp.id));
      assert.deepStrictEqual(
        item.renglones.map((x: any) => [x.intervencion_numero, x.intervencion_id, x.intervencion_estado]),
        [[intNoExiste, null, 'NO_EXISTE'], [intEl, null, 'ELIMINADA'], [null, null, 'SIN_NUMERO']]
      );
      assert.deepStrictEqual([item.intervenciones, item.sin_intervencion], [[], true]);
    });

    // =========================================================================
    await t.test('IC-09: Códigos sin coincidencia: no se crea ni se modifica ningún repuesto ni proveedor', async () => {
      const antes = await foto();
      const fc = (renglon: string, articulo: string): Fila => ({
        tipo: 'FC', letra: 'C', punto_venta: '9', numero: String(N + 30), fecha: '24/12/2026', proveedor_codigo: `PNO${suf}`,
        proveedor_cuit: CUIT3, proveedor_nombre: 'Proveedor sin código', renglon, intervencion: String(intVig), articulo_codigo: articulo,
        descripcion: 'Algo', cantidad: '1', costo_unitario: '10,00', costo_total: '10,00',
      });
      const r = await subir(csv([fc('1', `XNO${suf}`), fc('2', `YNO${suf}`), fc('3', `XNO${suf}`), fc('4', ` ${artA.codigo.toLowerCase()} `)]));
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      assert.deepStrictEqual([r.cuerpo.estado, r.cuerpo.nuevos, r.cuerpo.renglones], ['IMPORTADA', 1, 4]);
      assert.deepStrictEqual(r.cuerpo.advertencias, [
        `El artículo XNO${suf} no está en Repuestos (2 renglones, desde la línea 2)`,
        `El proveedor PNO${suf} no está en Proveedores (4 renglones, desde la línea 2)`,
        `El artículo YNO${suf} no está en Repuestos (1 renglón, en la línea 3)`,
      ]);
      const [comp] = await comprobantesDe([CUIT3], []);
      assert.deepStrictEqual([comp.proveedor_id, comp.proveedor_codigo, comp.proveedor_nombre], [null, `PNO${suf}`, 'Proveedor sin código']);
      assert.deepStrictEqual(
        (await renglonesDe(comp.id)).map((x) => [x.repuesto_id, x.articulo_codigo]),
        [[null, `XNO${suf}`], [null, `YNO${suf}`], [null, `XNO${suf}`], [artA.id, artA.codigo.toLowerCase()]],
        'Sin distinguir mayúsculas ni espacios; el texto se conserva'
      );
      const despues = await foto();
      // CO3, 2.5: esta factura es la más nueva del repuesto que sí se reconoce: cambia su último costo, y nada más
      assert.deepStrictEqual(despues.cuentas, { ...antes.cuentas, repuesto_costos: antes.cuentas.repuesto_costos + 1 });
      assert.deepStrictEqual(
        despues.repuestos,
        antes.repuestos.map((x: any, i: number) =>
          x.id === artA.id ? { ...x, costo_unitario: 10, actualizado_en: despues.repuestos[i].actualizado_en } : x
        )
      );
      assert.deepStrictEqual(despues.proveedores, antes.proveedores);
    });

    // =========================================================================
    await t.test('IC-10: Dos importaciones iguales a la vez: los comprobantes quedan una vez', async () => {
      const archivo = csv([
        { tipo: 'FC', letra: 'A', punto_venta: '4', numero: String(N + 40), fecha: '24/12/2026', proveedor_codigo: provA.codigo, proveedor_cuit: CUIT1, proveedor_nombre: 'Rodamientos Ejemplo', renglon: '1', intervencion: String(intVig), descripcion: 'Rulemán', cantidad: '1', costo_unitario: '10,00', costo_total: '10,00' },
        { tipo: 'FC', letra: 'A', punto_venta: '4', numero: String(N + 41), fecha: '24/12/2026', proveedor_codigo: provA.codigo, proveedor_cuit: CUIT1, proveedor_nombre: 'Rodamientos Ejemplo', renglon: '1', intervencion: String(intVig), descripcion: 'Rulemán', cantidad: '1', costo_unitario: '10,00', costo_total: '10,00' },
      ]);
      const [a, b] = await Promise.all([subir(archivo), subir(archivo)]);
      assert.deepStrictEqual([a.status, b.status], [201, 201], `${JSON.stringify(a.cuerpo)} ${JSON.stringify(b.cuerpo)}`);
      assert.deepStrictEqual(
        [a.cuerpo, b.cuerpo].map((x) => [x.nuevos, x.repetidos]).sort(),
        [[0, 2], [2, 0]],
        'Una entra y la otra los encuentra repetidos'
      );
      assert.strictEqual((await comprobantesDe([], [N + 40, N + 41])).length, 2);
    });

    // =========================================================================
    await t.test('IC-11: Los filtros y la paginación de comprobantes', async () => {
      // Fechas de 2001: solo están los de esta prueba
      const f = (tipo: string, numero: number, fecha: string, intervencion: string, cambios: Fila = {}): Fila => ({
        tipo, letra: 'A', punto_venta: '6', numero: String(numero), fecha, proveedor_codigo: provA.codigo, proveedor_cuit: CUIT1,
        proveedor_nombre: 'Rodamientos Ejemplo', renglon: '1', intervencion, descripcion: 'Rulemán', cantidad: '1',
        costo_unitario: '10,00', costo_total: '10,00', ...cambios,
      });
      const r = await subir(csv([
        f('FC', N + 50, '01/01/2001', String(intVig)),
        f('NC', N + 51, '02/01/2001', String(intVig), { cantidad: '-1', costo_total: '-10,00' }),
        f('RI', N + 52, '03/01/2001', '', { letra: '', punto_venta: '0', proveedor_codigo: '', proveedor_cuit: '', proveedor_nombre: '' }),
        f('FC', N + 53, '04/01/2001', String(intNoExiste)),
      ]));
      assert.deepStrictEqual([r.status, r.cuerpo.nuevos], [201, 4], JSON.stringify(r.cuerpo));

      const listar = async (q: string, hasta = '2001-01-31') => {
        const res = await pedir('GET', `/api/costos-recibidos/comprobantes?desde=2001-01-01&hasta=${hasta}${q}`, R.token);
        assert.strictEqual(res.status, 200, JSON.stringify(res.cuerpo));
        return { total: res.cuerpo.total, numeros: res.cuerpo.comprobantes.map((x: any) => x.numero), items: res.cuerpo.comprobantes };
      };
      const todos = await listar('');
      assert.deepStrictEqual([todos.total, todos.numeros], [4, [N + 53, N + 52, N + 51, N + 50]], 'De la más nueva a la más vieja');
      assert.deepStrictEqual(await listar('&limit=2&offset=1').then((x) => [x.total, x.numeros]), [4, [N + 52, N + 51]]);
      assert.deepStrictEqual((await listar('&tipo=FC')).numeros, [N + 53, N + 50]);
      assert.deepStrictEqual((await listar(`&intervencion=${intVig}`)).numeros, [N + 51, N + 50]);
      assert.deepStrictEqual((await listar('&sin_intervencion=true')).numeros, [N + 53, N + 52]);
      assert.deepStrictEqual((await listar('&sin_intervencion=false')).numeros, [N + 53, N + 52, N + 51, N + 50]);
      assert.deepStrictEqual((await listar('', '2001-01-02')).numeros, [N + 51, N + 50]);

      const fc = todos.items.find((x: any) => x.numero === N + 50);
      assert.deepStrictEqual(
        {
          ...fc, id: 0, importacion_id: 0, creado_en: '',
          renglones: fc.renglones.map((x: any) => ({ ...x, id: 0, asignacion: { ...x.asignacion, actualizado_en: '' } })),
        },
        {
          id: 0, importacion_id: 0, tipo: 'FC', letra: 'A', punto_venta: 6, numero: N + 50, fecha: '2001-01-01',
          proveedor: { id: provA.id, nombre: `Rodamientos Ejemplo ${suf}` }, proveedor_codigo: provA.codigo,
          proveedor_cuit: CUIT1, proveedor_nombre: 'Rodamientos Ejemplo', total: 10, intervenciones: [intVig],
          sin_intervencion: false, creado_en: '',
          renglones: [{
            id: 0, orden: 1, intervencion_numero: intVig, intervencion_id: intVig, intervencion_estado: 'VALIDA',
            requerimiento: null, repuesto: null, articulo_codigo: null, descripcion: 'Rulemán', cantidad: 1,
            costo_unitario: 10, costo_total: 10,
            asignacion: {
              estado: 'ASIGNADO', motivo_pendiente: null, intervencion: { id: intVig, eliminada: false }, repuesto: null,
              tipo_gasto: 'SERVICIO_EXTERNO', manual: false, motivo: null, usuario: null, actualizado_en: '',
            },
          }],
        }
      );
      const ri = todos.items.find((x: any) => x.numero === N + 52);
      assert.deepStrictEqual([ri.letra, ri.proveedor_cuit, ri.proveedor, ri.proveedor_nombre], [null, null, null, null]);
      assert.strictEqual(todos.items.find((x: any) => x.numero === N + 51).total, -10);

      for (const q of ['?sin_intervencion=si', '?tipo=XX', '?desde=2001-02-30', '?limit=0', '?limit=101', '?offset=-1', '?intervencion=abc', '?desde=2001-02-01&hasta=2001-01-01']) {
        const res = await pedir('GET', `/api/costos-recibidos/comprobantes${q}`, R.token);
        assert.deepStrictEqual([res.status, res.cuerpo.codigo], [422, 'DATOS_INVALIDOS'], q);
      }
    });

    // =========================================================================
    await t.test('IC-12: Lo recibido suma en su intervención (CO3, D-048); el stock, los usos y los costos a mano no cambian', async () => {
      const ahora = await foto();
      // CO3: cambian los costos de la intervención y el último costo del repuesto. Nada más
      const sin = (filas: any[], campos: string[]) =>
        filas.map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => !campos.includes(k))));
      const COSTOS = ['costo_repuestos', 'costo_total_estimado', 'actualizado_en'];
      assert.deepStrictEqual(sin(ahora.intervenciones, COSTOS), sin(fotoInicial.intervenciones, COSTOS), 'Las intervenciones, igual');
      const ULTIMO = ['costo_unitario', 'actualizado_en'];
      assert.deepStrictEqual(sin(ahora.repuestos, ULTIMO), sin(fotoInicial.repuestos, ULTIMO), 'Los repuestos y su stock, igual');
      assert.deepStrictEqual(ahora.proveedores, fotoInicial.proveedores);
      assert.deepStrictEqual(
        sin([ahora.cuentas], ['repuesto_costos']),
        sin([fotoInicial.cuentas], ['repuesto_costos']),
        'Sin movimientos, usos ni costos a mano'
      );

      const asignado = (await client.query(
        `SELECT COALESCE(SUM(r.costo_total), 0) AS total, count(*)::int AS cuantos
         FROM renglon_asignaciones a JOIN comprobante_renglones r ON r.id = a.renglon_id
         WHERE a.estado = 'ASIGNADO' AND a.intervencion_id = $1`,
        [intVig]
      )).rows[0];
      assert.ok(asignado.cuantos > 0);
      const deLa = (id: number) => ahora.intervenciones.find((i) => Number(i.id) === id);
      assert.strictEqual(Number(deLa(intVig).costo_total_estimado), Number(asignado.total), 'El total es lo asignado');
      assert.strictEqual(Number(deLa(intEl).costo_total_estimado), 0, 'La eliminada no suma');
      const enElPeriodo = Number((await client.query(
        `SELECT COALESCE(SUM(importe), 0) AS total FROM v_gastos_intervencion
         WHERE intervencion_id = $1 AND fecha >= $2 AND fecha < $3`,
        [intVig, desdeReporte, hastaReporte]
      )).rows[0].total);
      assert.strictEqual(ahora.reporteCostos.total, enElPeriodo, 'El reporte de costos, con lo recibido en el período');
      assert.strictEqual(ahora.reporteRepuestos.consumos, fotoInicial.reporteRepuestos.consumos, 'Sin usos nuevos');
    });
  } finally {
    client = await clienteSano(client);
    try {
      await client.query('UPDATE configuracion_sistema SET compras_email = $1, actualizado_en = $2 WHERE id = 1', [
        inicio.compras_email,
        inicio.actualizado_en,
      ]);
      if (createdUsuarioIds.length > 0) {
        const imps = (await client.query('SELECT id FROM importaciones_costos WHERE creado_por_usuario_id = ANY($1)', [createdUsuarioIds])).rows.map((r) => Number(r.id));
        await client.query(
          'DELETE FROM comprobante_renglones WHERE comprobante_id IN (SELECT id FROM comprobantes_costo WHERE importacion_id = ANY($1::bigint[]))',
          [imps]
        );
        await client.query('DELETE FROM comprobantes_costo WHERE importacion_id = ANY($1::bigint[])', [imps]);
        await client.query('DELETE FROM importaciones_costos WHERE id = ANY($1::bigint[])', [imps]);
      }
      if (createdRepuestoIds.length > 0) {
        await client.query('DELETE FROM movimientos_stock WHERE repuesto_id = ANY($1)', [createdRepuestoIds]);
        await client.query('DELETE FROM repuesto_costos WHERE repuesto_id = ANY($1)', [createdRepuestoIds]);
        await client.query('DELETE FROM repuestos WHERE id = ANY($1)', [createdRepuestoIds]);
      }
      if (createdProveedorIds.length > 0) {
        await client.query('DELETE FROM proveedores WHERE id = ANY($1)', [createdProveedorIds]);
      }
      if (createdIntervencionIds.length > 0) {
        await client.query('DELETE FROM pedidos_repuesto WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM solicitudes_compra WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM intervencion_repuestos WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE intervencion_id = ANY($1))', [createdIntervencionIds]);
        await client.query('DELETE FROM notificaciones WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM intervencion_auditoria WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM intervencion_costos WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM movimientos_stock WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM intervencion_periodos_detencion WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM historial_estados_intervencion WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM historial_estados_maquina WHERE intervencion_id = ANY($1)', [createdIntervencionIds]);
        await client.query('DELETE FROM intervenciones WHERE id = ANY($1)', [createdIntervencionIds]);
      }
      if (createdMaquinaIds.length > 0) {
        await client.query('DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE maquina_id = ANY($1))', [createdMaquinaIds]);
        await client.query('DELETE FROM notificaciones WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM intervencion_periodos_detencion WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM historial_estados_maquina WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM maquinas WHERE id = ANY($1)', [createdMaquinaIds]);
      }
      if (createdUsuarioIds.length > 0) {
        await client.query(
          'DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE usuario_id = ANY($1) OR generada_por_usuario_id = ANY($1))',
          [createdUsuarioIds]
        );
        await client.query('DELETE FROM notificaciones WHERE usuario_id = ANY($1) OR generada_por_usuario_id = ANY($1)', [createdUsuarioIds]);
        await client.query('DELETE FROM usuario_sector WHERE usuario_id = ANY($1)', [createdUsuarioIds]);
        await client.query('DELETE FROM auditoria_permisos WHERE sobre_usuario_id = ANY($1) OR realizado_por_usuario_id = ANY($1)', [createdUsuarioIds]);
        await client.query('DELETE FROM usuario_permiso WHERE usuario_id = ANY($1)', [createdUsuarioIds]);
        await client.query('DELETE FROM usuarios WHERE id = ANY($1)', [createdUsuarioIds]);
      }
      if (createdSectorIds.length > 0) await client.query('DELETE FROM sectores WHERE id = ANY($1)', [createdSectorIds]);
      if (createdPlantaIds.length > 0) await client.query('DELETE FROM plantas WHERE id = ANY($1)', [createdPlantaIds]);
    } finally {
      client.release();
    }
  }
});
