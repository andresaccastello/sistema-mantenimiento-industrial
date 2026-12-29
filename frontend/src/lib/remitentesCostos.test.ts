import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { MAXIMO_REMITENTES, agregarRemitente, sacarRemitente } from './remitentesCostos';

describe('CO2b — Los remitentes de los costos', () => {
  test('FE-237: Agregar: en minúscula, sin repetir, con formato, hasta 5 y sin el de administración', () => {
    const ADMIN = 'administracion@ejemplo.test';
    const lista = ['uno@ejemplo.test'];
    assert.deepEqual(agregarRemitente(lista, '  Dos@Ejemplo.Test ', ADMIN), { lista: ['uno@ejemplo.test', 'dos@ejemplo.test'] });
    assert.deepEqual(lista, ['uno@ejemplo.test'], 'La lista de antes no cambia');
    assert.deepEqual(agregarRemitente([], 'uno@ejemplo.test', null), { lista: ['uno@ejemplo.test'] });

    const falla = (nuevo: string, de: string[] = lista) => {
      const r = agregarRemitente(de, nuevo, ADMIN);
      assert.ok('error' in r, `"${nuevo}" no se agrega`);
      return r.error;
    };
    assert.equal(falla('  '), 'Ingresá un email.');
    assert.equal(falla('sin-arroba'), 'El email no tiene un formato válido.');
    assert.match(falla(`${'x'.repeat(140)}@ejemplo.test`), /150/);
    assert.equal(falla('UNO@ejemplo.test'), 'Ese email ya está en la lista.');
    assert.equal(falla('Administracion@ejemplo.test'), 'Es el email de administración: ya está autorizado.');
    const llena = Array.from({ length: MAXIMO_REMITENTES }, (_, i) => `r${i}@ejemplo.test`);
    assert.equal(falla('otro@ejemplo.test', llena), 'Se pueden cargar hasta 5.');
  });

  test('FE-238: Sacar deja a los demás, en su orden', () => {
    assert.deepEqual(sacarRemitente(['a@x.test', 'b@x.test', 'c@x.test'], 'b@x.test'), ['a@x.test', 'c@x.test']);
    assert.deepEqual(sacarRemitente(['a@x.test'], 'b@x.test'), ['a@x.test']);
  });
});
