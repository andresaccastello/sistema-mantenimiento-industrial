import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FILTROS_COSTOS_POR_DEFECTO,
  hayFiltrosCostos,
  importacionConErrores,
  infoEstadoImportacion,
  numeroComprobante,
  paramsComprobantes,
  puedeImportar,
  resumenImportacion,
  textoIntervencionRenglon,
  textoOrigenImportacion,
  textoProveedorComprobante,
  textoTipoComprobante,
} from './costosRecibidos';
import { escribirFiltrosRepuestos, leerFiltrosRepuestos, vistaRepuestosVisible } from './repuestos';

describe('FE-223: el comprobante en la tabla (CO2, 5.3)', () => {
  it('el tipo, con su nombre', () => {
    assert.deepEqual(
      (['FC', 'NC', 'ND', 'RI'] as const).map(textoTipoComprobante),
      ['Factura', 'Nota de crédito', 'Nota de débito', 'Remito interno']
    );
  });

  it('el número, con letra y sin ella', () => {
    assert.equal(numeroComprobante({ letra: 'A', punto_venta: 3, numero: 1542 }), 'A 0003-00001542');
    assert.equal(numeroComprobante({ letra: null, punto_venta: 0, numero: 215 }), '0000-00000215');
    assert.equal(numeroComprobante({ letra: 'B', punto_venta: 12345, numero: 123456789 }), 'B 12345-123456789');
  });

  it('el proveedor: "Depósito" en un remito; si no, el del sistema o el que vino', () => {
    const base = { proveedor: null, proveedor_nombre: null, proveedor_codigo: null };
    assert.equal(textoProveedorComprobante({ ...base, tipo: 'RI' }), 'Depósito');
    assert.equal(
      textoProveedorComprobante({ ...base, tipo: 'FC', proveedor: { id: 1, nombre: 'Rodamientos SRL' }, proveedor_nombre: 'RODAMIENTOS' }),
      'Rodamientos SRL'
    );
    assert.equal(textoProveedorComprobante({ ...base, tipo: 'NC', proveedor_nombre: 'Bobinados Ejemplo', proveedor_codigo: '0044' }), 'Bobinados Ejemplo');
    assert.equal(textoProveedorComprobante({ ...base, tipo: 'FC', proveedor_codigo: '0044' }), '0044');
    assert.equal(textoProveedorComprobante({ ...base, tipo: 'FC' }), '—');
  });
});

describe('FE-224: la intervención del renglón (CO2, 5.3)', () => {
  it('válida, sin número, inexistente y eliminada', () => {
    assert.equal(textoIntervencionRenglon({ intervencion_estado: 'VALIDA', intervencion_id: 57, intervencion_numero: 57 }), 'N.º 57');
    assert.equal(textoIntervencionRenglon({ intervencion_estado: 'SIN_NUMERO', intervencion_id: null, intervencion_numero: null }), 'Sin intervención');
    assert.equal(textoIntervencionRenglon({ intervencion_estado: 'NO_EXISTE', intervencion_id: null, intervencion_numero: 999 }), 'N.º 999: no existe');
    assert.equal(textoIntervencionRenglon({ intervencion_estado: 'ELIMINADA', intervencion_id: null, intervencion_numero: 58 }), 'Sin intervención');
  });
});

describe('FE-225: el resultado de una importación (CO2, 5.2 y 5.5)', () => {
  const r = { estado: 'IMPORTADA' as const, nuevos: 4, repetidos: 0, distintos: 0, con_error: 0 };

  it('el resumen: los nuevos siempre, el resto si hay', () => {
    assert.equal(resumenImportacion(r), '4 nuevos');
    assert.equal(resumenImportacion({ ...r, nuevos: 1, repetidos: 1 }), '1 nuevo y 1 repetido');
    assert.equal(
      resumenImportacion({ ...r, estado: 'CON_ERRORES', repetidos: 2, distintos: 1, con_error: 3 }),
      '4 nuevos, 2 repetidos, 1 con datos distintos y 3 con errores'
    );
    assert.equal(resumenImportacion({ ...r, estado: 'CON_ERRORES', nuevos: 0, con_error: 1 }), '0 nuevos y 1 con error');
    assert.equal(resumenImportacion({ ...r, estado: 'RECHAZADA', nuevos: 0 }), 'Rechazado: no entró nada');
  });

  it('el estado, su color y si va en amarillo', () => {
    assert.deepEqual(infoEstadoImportacion('IMPORTADA'), { etiqueta: 'Importado', color: 'green' });
    assert.deepEqual(infoEstadoImportacion('CON_ERRORES'), { etiqueta: 'Con errores', color: 'yellow' });
    assert.deepEqual(infoEstadoImportacion('RECHAZADA'), { etiqueta: 'Rechazado', color: 'red' });
    assert.deepEqual(infoEstadoImportacion('IMPORTADA', true), { etiqueta: 'Sin errores', color: 'green' }, 'en la vista previa');
    assert.deepEqual(infoEstadoImportacion('CON_ERRORES', true), { etiqueta: 'Con errores', color: 'yellow' });
    assert.deepEqual(
      (['IMPORTADA', 'CON_ERRORES', 'RECHAZADA'] as const).map(importacionConErrores),
      [false, true, true]
    );
  });

  it('cómo llegó', () => {
    assert.equal(textoOrigenImportacion('ARCHIVO', null), 'Subido desde la pantalla');
    assert.equal(textoOrigenImportacion('MAIL', 'contable@ejemplo.test'), 'Por mail, de contable@ejemplo.test');
    assert.equal(textoOrigenImportacion('MAIL', null), 'Por mail');
  });

  it('"Importar" solo con algo nuevo', () => {
    assert.equal(puedeImportar(null), false);
    assert.equal(puedeImportar(undefined), false);
    assert.equal(puedeImportar(r), true);
    assert.equal(puedeImportar({ ...r, estado: 'CON_ERRORES', nuevos: 2 }), true);
    assert.equal(puedeImportar({ ...r, nuevos: 0 }), false, 'todo repetido');
    assert.equal(puedeImportar({ ...r, estado: 'RECHAZADA', nuevos: 0 }), false);
  });
});

describe('FE-226: los filtros de comprobantes (CO2, 5.4)', () => {
  it('por omisión, solo la página', () => {
    assert.deepEqual(paramsComprobantes(FILTROS_COSTOS_POR_DEFECTO, 1, 20), { limit: 20, offset: 0 });
    assert.equal(hayFiltrosCostos(FILTROS_COSTOS_POR_DEFECTO), false);
  });

  it('todos los filtros, y la página 3', () => {
    const f = { desde: '2026-12-01', hasta: '2026-12-31', tipo: 'NC' as const, intervencion: ' 57 ', soloSinIntervencion: true };
    assert.deepEqual(paramsComprobantes(f, 3, 20), {
      limit: 20, offset: 40, desde: '2026-12-01', hasta: '2026-12-31', tipo: 'NC', intervencion: 57, sin_intervencion: true,
    });
    assert.equal(hayFiltrosCostos(f), true);
  });

  it('una intervención que no es un número no se manda ni cuenta como filtro', () => {
    for (const intervencion of ['abc', '0', '-3', '1.5']) {
      const f = { ...FILTROS_COSTOS_POR_DEFECTO, intervencion };
      assert.deepEqual(paramsComprobantes(f, 1, 20), { limit: 20, offset: 0 }, intervencion);
      assert.equal(hayFiltrosCostos(f), false, intervencion);
    }
    assert.equal(hayFiltrosCostos({ ...FILTROS_COSTOS_POR_DEFECTO, soloSinIntervencion: true }), true);
  });
});

describe('FE-227: la pestaña "Costos recibidos" en Repuestos (CO2, 5.1)', () => {
  it('la vista se lee y se escribe en la dirección', () => {
    assert.equal(leerFiltrosRepuestos('?vista=costos').vista, 'costos');
    assert.equal(escribirFiltrosRepuestos({ ...leerFiltrosRepuestos(''), vista: 'costos' }).get('vista'), 'costos');
  });

  it('con la función apagada, se ve la lista de repuestos', () => {
    assert.equal(vistaRepuestosVisible('costos', true), 'costos');
    assert.equal(vistaRepuestosVisible('costos', false), 'repuestos');
    assert.equal(vistaRepuestosVisible('pedidos', false), 'pedidos');
  });
});
