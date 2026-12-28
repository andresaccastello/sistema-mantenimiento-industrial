// Etapa CO2, 3: el lector del archivo de costos. Puras, sin base.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COLUMNAS_COSTOS,
  leerCostos,
  numeroComprobante,
  textoComprobante,
  type ResultadoLectura,
} from '../functions/compras/leerCostos.ts';
import { aWindows1252 } from '../functions/compras/csvSolicitud.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOY = '2026-12-28';
const ENCABEZADO = COLUMNAS_COSTOS.join(';');

/** El ejemplo de docs/formatos-compras.md, sección 2, con CRLF. */
function ejemploDelDocumento(): string {
  const doc = fs.readFileSync(path.resolve(__dirname, '../../docs/formatos-compras.md'), 'utf-8').replace(/\r\n/g, '\n');
  const seccion = doc.slice(doc.indexOf('## 2. Costos'));
  const desde = seccion.indexOf('### Ejemplo');
  const inicio = seccion.indexOf('```\n', desde) + 4;
  const fin = seccion.indexOf('\n```', inicio);
  return seccion.slice(inicio, fin).split('\n').join('\r\n') + '\r\n';
}

const leer = (texto: string, hoy = HOY) => leerCostos(aWindows1252(texto), hoy);

/** Una fila con los valores de una factura buena, cambiando los que se pasen. */
function fila(cambios: Partial<Record<(typeof COLUMNAS_COSTOS)[number], string>> = {}): string {
  const base: Record<string, string> = {
    tipo: 'FC', letra: 'A', punto_venta: '3', numero: '1542', fecha: '21/12/2026', proveedor_codigo: '0031',
    proveedor_cuit: '30111111118', proveedor_nombre: 'Rodamientos Ejemplo', renglon: '1', intervencion: '57',
    requerimiento: '12', articulo_codigo: '004512', descripcion: 'Rulemán 6204', cantidad: '4', costo_unitario: '8500,00',
    costo_total: '34000,00',
  };
  return COLUMNAS_COSTOS.map((c) => (c in cambios ? cambios[c]! : base[c])).join(';');
}
const archivo = (...filas: string[]) => [ENCABEZADO, ...filas].join('\r\n') + '\r\n';

/** El resumen de lo leído, para comparar dos lecturas sin el contenido. */
const resumen = (r: ResultadoLectura) => ({ comprobantes: r.comprobantes, conError: r.conError, errores: r.errores });

test('Etapa CO2 — Leer el archivo de costos (LC-01 a LC-08)', async (t) => {
  await t.test('LC-01: El ejemplo de docs/formatos-compras.md, sección 2, entero y con sus importes', () => {
    const r = leer(ejemploDelDocumento());
    assert.strictEqual(r.rechazado, false);
    assert.deepStrictEqual([r.errores, r.conError], [[], 0]);
    assert.strictEqual(r.comprobantes.length, 4, 'FC 1542 (2 renglones), FC 880, RI 215 y NC 97');
    const [fc, fc2, ri, nc] = r.comprobantes;
    assert.deepStrictEqual(
      { tipo: fc.tipo, letra: fc.letra, pv: fc.puntoVenta, numero: fc.numero, fecha: fc.fecha, codigo: fc.proveedorCodigo, cuit: fc.proveedorCuit, nombre: fc.proveedorNombre, linea: fc.linea },
      { tipo: 'FC', letra: 'A', pv: 3, numero: 1542, fecha: '2026-12-21', codigo: '0031', cuit: '30111111118', nombre: 'Rodamientos Ejemplo', linea: 2 }
    );
    assert.deepStrictEqual(
      fc.renglones.map((x) => [x.orden, x.intervencion, x.requerimiento, x.articuloCodigo, x.descripcion, x.cantidad, x.costoUnitario, x.costoTotal]),
      [
        [1, 57, 12, '004512', 'Rulemán 6204', '4.000', '8500.00', '34000.00'],
        [2, 57, 12, null, 'Correa a medida según muestra', '1.000', '21000.00', '21000.00'],
      ]
    );
    assert.deepStrictEqual([fc2.numero, fc2.renglones[0].costoTotal, fc2.renglones[0].articuloCodigo], [880, '185000.00', null]);
    assert.deepStrictEqual(
      [ri.tipo, ri.letra, ri.puntoVenta, ri.proveedorCuit, ri.proveedorCodigo, ri.proveedorNombre, ri.renglones[0].cantidad, ri.renglones[0].costoTotal],
      ['RI', '', 0, '', null, null, '0.500', '6000.00']
    );
    assert.deepStrictEqual([nc.tipo, nc.renglones[0].cantidad, nc.renglones[0].costoUnitario, nc.renglones[0].costoTotal], ['NC', '-1.000', '8500.00', '-8500.00']);
    assert.strictEqual(numeroComprobante(fc), 'A 0003-00001542');
    assert.strictEqual(numeroComprobante(ri), '0000-00000215');
    assert.strictEqual(textoComprobante(nc), 'la nota de crédito A 0003-00000097');
  });

  await t.test('LC-02: Windows-1252 y UTF-8 con BOM se leen igual; sin BOM es Windows-1252', () => {
    const texto = archivo(fila({ descripcion: 'Ñandú € «x»' }));
    const w = leerCostos(aWindows1252(texto), HOY);
    assert.strictEqual(w.comprobantes[0].renglones[0].descripcion, 'Ñandú € «x»');
    const utf8 = Buffer.from(texto, 'utf-8');
    const conBom = leerCostos(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8]), HOY);
    assert.deepStrictEqual(resumen(conBom), resumen(w));
    assert.strictEqual(conBom.contenido, texto, 'El contenido, sin el BOM');
    const sinBom = leerCostos(utf8, HOY);
    assert.notStrictEqual(sinBom.comprobantes[0].renglones[0].descripcion, 'Ñandú € «x»', 'UTF-8 sin BOM se lee como Windows-1252');
  });

  await t.test('LC-03: Las columnas en otro orden y las de más se ignoran', () => {
    const original = leer(ejemploDelDocumento());
    const lineas = ejemploDelDocumento().trimEnd().split('\r\n').map((l) => l.split(';'));
    const orden = [...COLUMNAS_COSTOS.keys()].reverse();
    const otro = lineas
      .map((campos, i) => [...orden.map((j) => campos[j]), i === 0 ? 'columna_extra' : 'algo'].join(';'))
      .join('\r\n');
    const r = leer(` ${otro.split('\r\n')[0].toUpperCase()}\r\n${otro.split('\r\n').slice(1).join('\r\n')}\r\n`);
    assert.deepStrictEqual(resumen(r), resumen(original));
  });

  await t.test('LC-04: Se rechaza entero: más de 1 MB, más de 5.000 renglones, vacío, sin una columna o con una repetida', () => {
    const grande = Buffer.alloc(1024 * 1024 + 1, 0x41);
    const r1 = leerCostos(grande, HOY);
    assert.deepStrictEqual([r1.rechazado, r1.contenido, r1.comprobantes], [true, null, []]);
    assert.match(r1.errores[0], /máximo es 1 MB/);
    assert.strictEqual(leerCostos(Buffer.alloc(1024 * 1024, 0x0a), HOY).errores[0], 'El archivo está vacío', 'Justo 1 MB, de líneas vacías');

    const muchos = archivo(...Array.from({ length: 5001 }, (_, i) => fila({ numero: String(i + 1) })));
    const r2 = leer(muchos);
    assert.deepStrictEqual([r2.rechazado, r2.errores], [true, ['El archivo tiene 5.001 renglones y el máximo es 5.000']]);
    assert.strictEqual(leer(archivo(...Array.from({ length: 5000 }, (_, i) => fila({ numero: String(i + 1) })))).comprobantes.length, 5000);

    assert.deepStrictEqual(leerCostos(new Uint8Array(0), HOY).errores, ['El archivo está vacío']);
    assert.deepStrictEqual(leer('\r\n\r\n').errores, ['El archivo está vacío']);
    assert.deepStrictEqual(leer(`${ENCABEZADO}\r\n`).errores, ['El archivo está vacío: tiene el encabezado y ningún renglón']);

    const sinColumna = archivo(fila()).replace(';costo_unitario;', ';');
    const r3 = leer(sinColumna);
    assert.deepStrictEqual([r3.rechazado, r3.errores], [true, ['Falta la columna costo_unitario']]);
    const repetida = leer(archivo(fila()).replace('descripcion;', 'descripcion;descripcion;'));
    assert.deepStrictEqual([repetida.rechazado, repetida.errores], [true, ['La columna descripcion está repetida']]);
  });

  await t.test('LC-05: Cada renglón mal, con su línea, su columna y qué pasó', () => {
    const casos: Array<[string, string, string]> = [
      ['campos de más', fila({ descripcion: 'Rulemán; 6204' }), 'Línea 2: tiene 17 campos y el encabezado tiene 16. Puede ser que un texto traiga un «;»'],
      ['falta un dato', fila({ descripcion: '' }), 'Línea 2, descripcion: falta el dato'],
      ['tipo que no existe', fila({ tipo: 'FX' }), 'Línea 2, tipo: «FX» no es FC, ND, NC ni RI'],
      ['fecha que no existe', fila({ fecha: '31/02/2026' }), 'Línea 2, fecha: «31/02/2026» no es una fecha que exista'],
      ['fecha con otro formato', fila({ fecha: '2026-12-21' }), 'Línea 2, fecha: «2026-12-21» no es una fecha DD/MM/AAAA'],
      ['fecha después de mañana', fila({ fecha: '30/12/2026' }), 'Línea 2, fecha: «30/12/2026» es posterior a mañana'],
      ['entero con signo', fila({ numero: '-1542' }), 'Línea 2, numero: «-1542» no puede ser negativo'],
      ['entero con decimales', fila({ punto_venta: '3,5' }), 'Línea 2, punto_venta: «3,5» tiene que ser un número entero'],
      ['renglón 0', fila({ renglon: '0' }), 'Línea 2, renglon: «0» tiene que ser 1 o más'],
      ['separador de miles', fila({ costo_total: '1.500,00' }), 'Línea 2, costo_total: «1.500,00» no puede llevar separador de miles'],
      ['decimales con punto', fila({ costo_unitario: '8500.50' }), 'Línea 2, costo_unitario: «8500.50» los decimales van con coma'],
      ['más decimales', fila({ costo_total: '34000,005' }), 'Línea 2, costo_total: «34000,005» tiene más de 2 decimales'],
      ['no es un número', fila({ cantidad: 'cuatro' }), 'Línea 2, cantidad: «cuatro» no es un número'],
      ['cantidad 0', fila({ cantidad: '0,000' }), 'Línea 2, cantidad: «0,000» no puede ser 0'],
      ['CUIT corto', fila({ proveedor_cuit: '3011111111' }), 'Línea 2, proveedor_cuit: «3011111111» tiene que tener 11 dígitos, sin guiones'],
      ['CUIT con guiones', fila({ proveedor_cuit: '30-11111111-8' }), 'Línea 2, proveedor_cuit: «30-11111111-8» tiene que tener 11 dígitos, sin guiones'],
      ['factura sin CUIT', fila({ proveedor_cuit: '' }), 'Línea 2, proveedor_cuit: falta el dato'],
      ['factura sin proveedor', fila({ proveedor_nombre: '' }), 'Línea 2, proveedor_nombre: falta el dato'],
      ['NC con cantidad positiva', fila({ tipo: 'NC', cantidad: '1', costo_total: '-8500,00' }), 'Línea 2, cantidad: «1» tiene que ser negativa en una nota de crédito'],
      ['NC con total positivo', fila({ tipo: 'NC', cantidad: '-1', costo_total: '8500,00' }), 'Línea 2, costo_total: «8500,00» tiene que ser negativo en una nota de crédito'],
      ['texto largo', fila({ descripcion: 'x'.repeat(201) }), 'Línea 2, descripcion: tiene 201 caracteres y el máximo es 200'],
      ['letra larga', fila({ letra: 'AB' }), 'Línea 2, letra: tiene 2 caracteres y el máximo es 1'],
    ];
    for (const [caso, f, mensaje] of casos) {
      const r = leer(archivo(f));
      assert.strictEqual(r.rechazado, false, caso);
      assert.deepStrictEqual([r.comprobantes.length, r.conError], [0, 1], caso);
      assert.deepStrictEqual(r.errores, [mensaje], caso);
    }
    // Lo que está bien
    const bien = leer(archivo(
      fila({ fecha: '29/12/2026', numero: '1' }), // mañana
      fila({ tipo: 'RI', letra: '', punto_venta: '0', numero: '2', proveedor_codigo: '', proveedor_cuit: '', proveedor_nombre: '', cantidad: '0,5', costo_total: '4250' }),
      fila({ tipo: 'NC', numero: '3', cantidad: '-1', costo_total: '-8500,00' }),
      fila({ numero: '4', punto_venta: '0003', cantidad: '1234567,125' }),
    ));
    assert.deepStrictEqual([bien.errores, bien.comprobantes.length], [[], 4]);
    assert.strictEqual(bien.comprobantes[1].renglones[0].costoTotal, '4250.00');
    assert.deepStrictEqual([bien.comprobantes[3].puntoVenta, bien.comprobantes[3].renglones[0].cantidad], [3, '1234567.125']);
  });

  await t.test('LC-06: El comprobante entra entero o no entra; sus filas pueden estar separadas', () => {
    const r = leer(archivo(
      fila({ numero: '10', renglon: '1' }),
      fila({ numero: '20', renglon: '1' }),
      fila({ numero: '10', renglon: '2', costo_total: '1.000,00' }), // mal: frena al 10 entero
      fila({ numero: '20', renglon: '2' }), // separada de su primera fila
      fila({ numero: '30', renglon: '1' }),
      fila({ numero: '30', renglon: '1' }), // renglón repetido
      fila({ numero: '40', renglon: '1' }),
      fila({ numero: '40', renglon: '2', fecha: '22/12/2026' }), // encabezado distinto
      fila({ numero: '50', renglon: '2' }),
      fila({ numero: '50', renglon: '1', descripcion: 'Rulemán; 6204' }), // corrida: frena al 50
    ));
    assert.deepStrictEqual(r.comprobantes.map((c) => [c.numero, c.renglones.map((x) => x.orden)]), [[20, [1, 2]]]);
    assert.strictEqual(r.conError, 4);
    assert.deepStrictEqual(r.errores, [
      'Línea 4, costo_total: «1.000,00» no puede llevar separador de miles',
      'Línea 7, renglon: el renglón 1 ya está en la línea 6 del mismo comprobante',
      'Línea 9, fecha: «22/12/2026» no coincide con la línea 8 del mismo comprobante («21/12/2026»)',
      'Línea 11: tiene 17 campos y el encabezado tiene 16. Puede ser que un texto traiga un «;»',
    ]);
    // Los renglones se ordenan por número
    const desordenado = leer(archivo(fila({ renglon: '2' }), fila({ renglon: '1' })));
    assert.deepStrictEqual(desordenado.comprobantes[0].renglones.map((x) => [x.orden, x.linea]), [[1, 3], [2, 2]]);
  });

  await t.test('LC-07: Hasta 200 errores; después, "y N más"', () => {
    const r = leer(archivo(...Array.from({ length: 250 }, (_, i) => fila({ numero: String(i + 1), costo_total: '1.000,00' }))));
    assert.strictEqual(r.errores.length, 201);
    assert.strictEqual(r.errores[0], 'Línea 2, costo_total: «1.000,00» no puede llevar separador de miles');
    assert.strictEqual(r.errores[199], 'Línea 201, costo_total: «1.000,00» no puede llevar separador de miles');
    assert.strictEqual(r.errores[200], 'y 50 más');
    assert.strictEqual(r.conError, 250);
  });

  await t.test('LC-08: Las líneas vacías del final se ignoran; una en el medio es un error', () => {
    const r = leer(archivo(fila()) + '\r\n\r\n  \r\n');
    assert.deepStrictEqual([r.errores, r.comprobantes.length], [[], 1]);
    const lf = leer(archivo(fila()).replace(/\r\n/g, '\n'));
    assert.deepStrictEqual([lf.errores, lf.comprobantes.length], [[], 1], 'También con LF');
    const medio = leer(archivo(fila({ numero: '1' }), '', fila({ numero: '2' })));
    assert.deepStrictEqual([medio.errores, medio.comprobantes.length, medio.conError], [['Línea 3: está vacía'], 2, 1]);
  });
});
