import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { tareaConPrevisto, textoRepuestoPrevisto } from './previstos';

function tarea(accion: string, hecha: boolean, repuestoIds: number[]) {
  return {
    accion,
    hecha,
    repuestos_previstos: repuestoIds.map((id, i) => ({
      id: i + 1,
      repuesto: { id, codigo: null, nombre: `Repuesto ${id}`, unidad: 'unidad', lleva_stock: true, cantidad_disponible: null },
      cantidad_prevista: 1,
      estado: hecha ? ('USADO' as const) : ('PREVISTO' as const),
      consumo: null,
    })),
  };
}

describe('FE-220: un repuesto previsto no se cuenta dos veces (CO1, 8.4)', () => {
  const tareas = [tarea('Engrase', true, [7]), tarea('Cambiar rodamiento', false, [5, 7]), tarea('Revisión', false, [7])];

  it('la primera tarea sin hacer que lo tiene previsto', () => {
    assert.equal(tareaConPrevisto(tareas, 7), 'Cambiar rodamiento');
    assert.equal(tareaConPrevisto(tareas, 5), 'Cambiar rodamiento');
  });

  it('en una tarea hecha, en ninguna, sin tareas o sin repuesto: null', () => {
    assert.equal(tareaConPrevisto([tarea('Engrase', true, [7])], 7), null);
    assert.equal(tareaConPrevisto(tareas, 99), null);
    assert.equal(tareaConPrevisto(undefined, 7), null);
    assert.equal(tareaConPrevisto([], 7), null);
    assert.equal(tareaConPrevisto(tareas, null), null);
  });

  it('el texto, el mismo que el de la API', () => {
    assert.equal(
      textoRepuestoPrevisto('Cambiar rodamiento'),
      'Está previsto en la tarea «Cambiar rodamiento»: se carga como usado cuando la marcás como hecha.'
    );
  });
});
