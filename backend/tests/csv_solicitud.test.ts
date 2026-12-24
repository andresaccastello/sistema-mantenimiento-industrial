import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COLUMNAS_CSV,
  armarCsvSolicitud,
  aWindows1252,
  cantidadCsv,
  fechaCsv,
  nombreArchivoCsv,
  textoCsv,
  type SolicitudCsv,
} from '../functions/compras/csvSolicitud.ts';

/**
 * Etapa CO1, 3.9: el CSV de la solicitud de compra, puro (sin base). El formato es el de
 * docs/formatos-compras.md, sección 1.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** El ejemplo del documento, con sus fines de línea en CRLF. */
function ejemploDelDocumento(): string {
  const doc = fs.readFileSync(path.resolve(__dirname, '../../docs/formatos-compras.md'), 'utf-8').replace(/\r\n/g, '\n');
  const bloque = /### Ejemplo\n\n```\n([\s\S]*?)```/.exec(doc);
  assert.ok(bloque, 'El documento tiene el ejemplo');
  return bloque[1].split('\n').filter((l) => l.length > 0).map((l) => `${l}\r\n`).join('');
}

const ejemplo: SolicitudCsv = {
  solicitud: 12,
  fecha: '2026-12-28',
  intervencion: 57,
  maquina: 'PIN-01 Pintadora 1',
  solicitante: 'Juan Pérez',
  observacionGeneral: 'La máquina está parada',
  renglones: [
    {
      tipo: 'MATERIAL', articuloCodigo: '004512', descripcion: 'Rulemán 6204', cantidad: 4, unidad: 'unidad',
      proveedorCodigo: '0031', proveedorNombre: 'Rodamientos Ejemplo', necesarioPara: '2026-12-30', observacion: 'Con doble blindaje',
    },
    {
      tipo: 'MATERIAL', articuloCodigo: null, descripcion: 'Correa a medida según muestra', cantidad: 1, unidad: null,
      proveedorCodigo: null, proveedorNombre: null, necesarioPara: '2026-12-30', observacion: null,
    },
    {
      tipo: 'SERVICIO', articuloCodigo: null, descripcion: 'Rebobinado de motor', cantidad: 1, unidad: null,
      proveedorCodigo: '0044', proveedorNombre: 'Bobinados Ejemplo', necesarioPara: null, observacion: null,
    },
  ],
};

test('Etapa CO1 — El CSV de la solicitud de compra (CSV-01 a CSV-06)', async (t) => {
  await t.test('CSV-01: Arma el ejemplo de docs/formatos-compras.md al pie de la letra', () => {
    const csv = armarCsvSolicitud(ejemplo);
    assert.strictEqual(csv, ejemploDelDocumento());
    assert.ok(csv.endsWith('\r\n'), 'CRLF también en la última línea');
    assert.strictEqual(csv.split('\r\n')[0], COLUMNAS_CSV.join(';'));
    assert.strictEqual(COLUMNAS_CSV.length, 16);
  });

  await t.test('CSV-02: Sin comillas: ; pasa a coma, comilla doble a simple, saltos y tabulaciones a espacio', () => {
    assert.strictEqual(textoCsv('A;B "C"\r\nD\nE\tF', 200, false), "A,B 'C' D E F");
    const csv = armarCsvSolicitud({
      ...ejemplo,
      observacionGeneral: 'Urgente; "parada"\nya',
      renglones: [{ ...ejemplo.renglones[0], descripcion: 'Rulemán; "6204"', observacion: 'Línea 1\nLínea 2' }],
    });
    const fila = csv.split('\r\n')[1].split(';');
    assert.strictEqual(fila.length, 16, 'Cada ; es un separador');
    assert.strictEqual(fila[6], "Rulemán, '6204'");
    assert.strictEqual(fila[14], 'Línea 1 Línea 2');
    assert.strictEqual(fila[15], "Urgente, 'parada' ya");
    assert.ok(!csv.includes('"'), 'Ninguna comilla doble');
  });

  await t.test('CSV-03: Lo que empieza con = + - @ lleva un apóstrofo, solo en las columnas de texto', () => {
    for (const inicio of ['=', '+', '-', '@']) {
      assert.strictEqual(textoCsv(`${inicio}SUMA(A1)`, 200, true), `'${inicio}SUMA(A1)`);
    }
    const csv = armarCsvSolicitud({
      ...ejemplo,
      maquina: '=M1',
      solicitante: '+Ana',
      observacionGeneral: '@todos',
      renglones: [
        {
          ...ejemplo.renglones[0],
          articuloCodigo: '-0045',
          descripcion: '=HIPERVINCULO("x")',
          unidad: '-m',
          proveedorCodigo: '+12',
          proveedorNombre: '=Prov',
          observacion: '-obs',
        },
      ],
    });
    const fila = csv.split('\r\n')[1].split(';');
    assert.strictEqual(fila[5], '-0045', 'El código del artículo no se toca');
    assert.strictEqual(fila[6], "'=HIPERVINCULO('x')");
    assert.strictEqual(fila[8], "'-m");
    assert.strictEqual(fila[9], '+12', 'El código del proveedor no se toca');
    assert.strictEqual(fila[10], "'=Prov");
    assert.strictEqual(fila[12], "'=M1");
    assert.strictEqual(fila[13], "'+Ana");
    assert.strictEqual(fila[14], "'-obs");
    assert.strictEqual(fila[15], "'@todos");
  });

  await t.test('CSV-04: Cantidades con coma, sin ceros de más; fechas DD/MM/AAAA; los largos se cortan', () => {
    assert.strictEqual(cantidadCsv(4), '4');
    assert.strictEqual(cantidadCsv(2.5), '2,5');
    assert.strictEqual(cantidadCsv(0.125), '0,125');
    assert.strictEqual(cantidadCsv(1500), '1500', 'Sin separador de miles');
    assert.strictEqual(cantidadCsv(10.1), '10,1');
    assert.strictEqual(fechaCsv('2026-01-05'), '05/01/2026');
    assert.strictEqual(fechaCsv(null), '');
    assert.strictEqual(textoCsv('x'.repeat(250), 200, true).length, 200);
    assert.strictEqual(textoCsv('=' + 'x'.repeat(250), 200, true), "'=" + 'x'.repeat(198), 'Con el apóstrofo, igual 200');
    const csv = armarCsvSolicitud({ ...ejemplo, renglones: [{ ...ejemplo.renglones[0], articuloCodigo: '0'.repeat(45) }] });
    assert.strictEqual(csv.split('\r\n')[1].split(';')[5], '0'.repeat(40), 'El código, a 40, con sus ceros');
  });

  await t.test('CSV-05: Windows-1252: los acentos y la ñ en un byte; lo que no existe, ?', () => {
    const bytes = aWindows1252('Rulemán ñ N.º €— “x” 😀');
    assert.deepStrictEqual(
      [...bytes],
      [
        0x52, 0x75, 0x6c, 0x65, 0x6d, 0xe1, 0x6e, 0x20, 0xf1, 0x20, 0x4e, 0x2e, 0xba, 0x20, 0x80, 0x97, 0x20,
        0x93, 0x78, 0x94, 0x20, 0x3f,
      ]
    );
    assert.deepStrictEqual([...aWindows1252('✓ Ω')], [0x3f, 0x20, 0x3f]);
    // Vuelve igual con el decodificador de Windows-1252
    const ida = armarCsvSolicitud(ejemplo);
    assert.strictEqual(new TextDecoder('windows-1252').decode(aWindows1252(ida)), ida);
  });

  await t.test('CSV-06: El nombre del adjunto, y las columnas y el tipo de cada renglón', () => {
    assert.strictEqual(nombreArchivoCsv(12), 'requerimiento-12.csv');
    const filas = armarCsvSolicitud(ejemplo).split('\r\n').filter(Boolean).slice(1).map((f) => f.split(';'));
    assert.deepStrictEqual(filas.map((f) => f[3]), ['1', '2', '3'], 'Renglón 1, 2, 3');
    assert.deepStrictEqual(filas.map((f) => f[4]), ['M', 'M', 'S']);
    assert.ok(filas.every((f) => f[0] === '12' && f[2] === '57' && f.length === 16));
  });
});
