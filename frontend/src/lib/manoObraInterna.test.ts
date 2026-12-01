import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  borradorVacio,
  camposDeBorrador,
  camposManoObra,
  conValorHora,
  cuerposLote,
  NOTA_MANO_OBRA_INTERNA,
  textoImporteRenglon,
  validarBorrador,
  type BorradorCosto,
} from './costos';
import type { TipoCosto } from '../api/tipos';

const con = (campos: Partial<BorradorCosto>): BorradorCosto => ({ ...borradorVacio(), ...campos });
const sinFinalizar = { finalizada: false };

describe('FE-202: la mano de obra interna registra solo horas (AJ1, D-040)', () => {
  it('qué pide cada una: la interna, solo horas con su nota; la externa, como hoy', () => {
    assert.deepEqual(camposManoObra(false), { valorHora: false, importe: false, nota: NOTA_MANO_OBRA_INTERNA });
    assert.deepEqual(camposManoObra(true), { valorHora: true, importe: true, nota: null });
    assert.equal(NOTA_MANO_OBRA_INTERNA, 'La mano de obra interna registra las horas; no suma al costo (es sueldo)');
  });

  it('la interna: solo persona y horas, aunque el borrador traiga valor hora o importe', () => {
    assert.deepEqual(validarBorrador('MANO_OBRA', con({ horas: '' }), sinFinalizar), {
      persona: 'Elegí la persona.',
      horas: 'Ingresá las horas.',
    });
    const conRestos = con({ usuarioId: '41', horas: 2.5, valorHora: -5, importe: 'abc' });
    assert.deepEqual(validarBorrador('MANO_OBRA', conRestos, sinFinalizar), {}, 'Valor hora e importe no se validan');
    assert.equal(conValorHora('MANO_OBRA', conRestos), false);

    const campos = camposDeBorrador('MANO_OBRA', conRestos, null);
    assert.deepEqual([campos.usuarioId, campos.horas, campos.valorHora, campos.importe], [41, 2.5, null, null]);

    const b: Record<TipoCosto, BorradorCosto> = {
      MANO_OBRA: con({ usuarioId: '41', horas: 2.5, valorHora: 1200, importe: 3000, descripcion: 'Cambio de correa' }),
      SERVICIO_EXTERNO: borradorVacio(),
      TRANSPORTE: borradorVacio(),
      OTRO: borradorVacio(),
      AJUSTE: borradorVacio(),
    };
    assert.deepEqual(cuerposLote(b, { finalizada: false, motivoCorreccion: '' }), [
      { tipo: 'MANO_OBRA', horas: 2.5, usuario_id: 41, descripcion: 'Cambio de correa' },
    ]);
  });

  it('la externa, como hoy: con valor hora calcula; sin valor hora pide el importe', () => {
    const externa = { externa: true, proveedorId: '7' };
    assert.deepEqual(validarBorrador('MANO_OBRA', con({ ...externa, horas: 4 }), sinFinalizar), {
      importe: 'Ingresá un importe.',
    });
    assert.equal(conValorHora('MANO_OBRA', con({ ...externa, horas: 2.5, valorHora: 1200 })), true);
    const b: Record<TipoCosto, BorradorCosto> = {
      MANO_OBRA: con({ ...externa, horas: 2.5, valorHora: 1200 }),
      SERVICIO_EXTERNO: borradorVacio(),
      TRANSPORTE: borradorVacio(),
      OTRO: borradorVacio(),
      AJUSTE: borradorVacio(),
    };
    assert.deepEqual(cuerposLote(b, { finalizada: false, motivoCorreccion: '' }), [
      { tipo: 'MANO_OBRA', horas: 2.5, proveedor_id: 7, valor_hora: 1200 },
    ]);
    b.MANO_OBRA = con({ ...externa, horas: 4, importe: 20000 });
    assert.deepEqual(cuerposLote(b, { finalizada: false, motivoCorreccion: '' }), [
      { tipo: 'MANO_OBRA', horas: 4, proveedor_id: 7, importe: 20000 },
    ]);
  });

  it('en el detalle, la interna dice "Sin costo"; lo demás, su importe', () => {
    const persona = { id: 41, nombre: 'Laura', apellido: 'Gómez' };
    assert.equal(textoImporteRenglon({ tipo: 'MANO_OBRA', persona, importe: 0 }), 'Sin costo');
    assert.equal(textoImporteRenglon({ tipo: 'MANO_OBRA', persona, importe: null }), 'Sin costo', 'También sin COSTOS_VER');
    assert.notEqual(textoImporteRenglon({ tipo: 'MANO_OBRA', persona: null, importe: 20000 }), 'Sin costo');
    assert.match(textoImporteRenglon({ tipo: 'MANO_OBRA', persona: null, importe: 20000 }), /20\.000,00/);
    assert.match(textoImporteRenglon({ tipo: 'OTRO', persona: null, importe: 150 }), /150,00/);
  });
});
