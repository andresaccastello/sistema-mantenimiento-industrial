import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACEPTA_ARCHIVOS,
  TAMANO_MAXIMO,
  errorTamanoArchivo,
  errorTipoArchivo,
  esFoto,
  formatearTamano,
  nombreParaSubir,
  porcentajeUso,
  tituloDesdeNombre,
} from './archivos';

describe('FE-196: el formato del tamaño de un archivo (MQ2, 4)', () => {
  it('bytes, KB, MB y GB, con coma decimal y un decimal como mucho', () => {
    assert.equal(formatearTamano(0), '0 bytes');
    assert.equal(formatearTamano(1), '1 byte');
    assert.equal(formatearTamano(800), '800 bytes');
    assert.equal(formatearTamano(1024), '1 KB');
    assert.equal(formatearTamano(512 * 1024), '512 KB');
    assert.equal(formatearTamano(Math.round(2.4 * 1024 * 1024)), '2,4 MB');
    assert.equal(formatearTamano(25 * 1024 * 1024), '25 MB');
    assert.equal(formatearTamano(1288490188), '1,2 GB');
    assert.equal(formatearTamano(10737418240), '10 GB');
  });

  it('la barra de uso: de 0 a 100', () => {
    assert.equal(porcentajeUso(0, 10737418240), 0);
    assert.equal(porcentajeUso(5368709120, 10737418240), 50);
    assert.equal(porcentajeUso(20, 10), 100, 'Pasado el límite, la barra queda llena');
    assert.equal(porcentajeUso(5, 0), 0);
  });
});

describe('FE-197: el título que sale del nombre del archivo (MQ2, 4)', () => {
  it('el nombre sin la extensión', () => {
    assert.equal(tituloDesdeNombre('Manual de la prensa.pdf'), 'Manual de la prensa');
    assert.equal(tituloDesdeNombre('IMG_20261130_101500.jpg'), 'IMG_20261130_101500');
    assert.equal(tituloDesdeNombre('plano.v2.final.PDF'), 'plano.v2.final');
  });

  it('sin extensión, o un nombre que empieza con punto, queda como está; y hasta 150 caracteres', () => {
    assert.equal(tituloDesdeNombre('placa'), 'placa');
    assert.equal(tituloDesdeNombre('.pdf'), '.pdf');
    assert.equal(tituloDesdeNombre('  Despiece .pdf '), 'Despiece');
    assert.equal(tituloDesdeNombre(`${'a'.repeat(200)}.pdf`).length, 150);
  });
});

describe('FE-198: la validación de tipo y tamaño antes de subir (MQ2, 4)', () => {
  it('solo PDF y fotos JPEG, PNG o WEBP, como la API', () => {
    for (const tipo of ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']) {
      assert.equal(errorTipoArchivo(tipo), null, tipo);
    }
    for (const tipo of ['application/zip', 'text/html', 'image/svg+xml', 'image/heic', 'image/gif', 'video/mp4', '']) {
      assert.equal(errorTipoArchivo(tipo), 'Ese tipo de archivo no se puede subir: solo PDF o fotos JPEG, PNG o WEBP', tipo);
    }
    assert.equal(ACEPTA_ARCHIVOS, 'application/pdf,image/*', 'Con image/*, el celular ofrece la cámara');
    assert.equal(esFoto('image/png'), true);
    assert.equal(esFoto('application/pdf'), false);
    assert.equal(esFoto(null), false);
  });

  it('hasta 25 MB justos; vacío o más, con su mensaje', () => {
    assert.equal(TAMANO_MAXIMO, 26_214_400);
    assert.equal(errorTamanoArchivo(1), null);
    assert.equal(errorTamanoArchivo(TAMANO_MAXIMO), null);
    assert.equal(errorTamanoArchivo(TAMANO_MAXIMO + 1), 'El archivo pesa 25 MB: el máximo es 25 MB');
    assert.equal(errorTamanoArchivo(30 * 1024 * 1024), 'El archivo pesa 30 MB: el máximo es 25 MB');
    assert.equal(errorTamanoArchivo(0), 'El archivo está vacío');
  });

  it('el nombre que se manda no lleva "/", "\\", ".." ni caracteres de control', () => {
    assert.equal(nombreParaSubir('manual.pdf'), 'manual.pdf');
    assert.equal(nombreParaSubir('v1..2.pdf'), 'v1.2.pdf');
    assert.equal(nombreParaSubir('carpeta/manual.pdf'), 'carpeta_manual.pdf');
    assert.equal(nombreParaSubir('a\\b\u0007.pdf'), 'a_b_.pdf');
    assert.equal(nombreParaSubir('  '), 'archivo');
    const largo = nombreParaSubir(`${'a'.repeat(300)}.pdf`);
    assert.equal(largo.length, 255);
    assert.ok(largo.endsWith('.pdf'), 'Sin perder la extensión');
  });
});
