import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LADO_MAXIMO, medidasDestino, nombreConExtension } from './imagenes';

describe('FE-194: las medidas de la foto achicada (MQ2, 5)', () => {
  it('una foto apaisada: el ancho queda en 1600 y el alto, en proporción', () => {
    assert.deepEqual(medidasDestino(4000, 3000), { ancho: 1600, alto: 1200 });
    assert.deepEqual(medidasDestino(4032, 3024), { ancho: 1600, alto: 1200 });
  });

  it('una foto vertical: el alto queda en 1600 y el ancho, en proporción', () => {
    assert.deepEqual(medidasDestino(3000, 4000), { ancho: 1200, alto: 1600 });
    assert.deepEqual(medidasDestino(1080, 2400), { ancho: 720, alto: 1600 });
  });

  it('una ya chica no se agranda', () => {
    assert.deepEqual(medidasDestino(800, 600), { ancho: 800, alto: 600 });
    assert.deepEqual(medidasDestino(1600, 900), { ancho: 1600, alto: 900 }, 'Justo 1600 queda igual');
  });

  it('un cuadrado queda cuadrado', () => {
    assert.deepEqual(medidasDestino(3000, 3000), { ancho: 1600, alto: 1600 });
  });

  it('el máximo es 1600 por omisión y se puede cambiar; nunca queda un lado en 0', () => {
    assert.equal(LADO_MAXIMO, 1600);
    assert.deepEqual(medidasDestino(1000, 500, 100), { ancho: 100, alto: 50 });
    assert.deepEqual(medidasDestino(10000, 2, 1600), { ancho: 1600, alto: 1 });
  });
});

describe('FE-195: el nombre de la foto convertida a JPEG (MQ2, 5)', () => {
  it('cambia la extensión, o la agrega si no tiene', () => {
    assert.equal(nombreConExtension('placa.png', 'jpg'), 'placa.jpg');
    assert.equal(nombreConExtension('foto.de.la.placa.webp', 'jpg'), 'foto.de.la.placa.jpg');
    assert.equal(nombreConExtension('IMG_1234', 'jpg'), 'IMG_1234.jpg');
    assert.equal(nombreConExtension('.oculto', 'jpg'), '.oculto.jpg');
  });
});
