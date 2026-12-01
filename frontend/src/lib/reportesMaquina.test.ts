import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  leerFiltrosReportes,
  escribirFiltrosReportes,
  maquinaTrasCambiar,
  maquinasDeLaSeleccion,
  opcionesMaquinaReportes,
  enlaceReportesMaquina,
  nombreArchivoReporte,
  FILTROS_REPORTES_POR_DEFECTO,
  type MaquinaFiltroReportes,
} from './reportes';

// Dos plantas: la 1 con los sectores 10 y 11, la 2 con el 20. Una máquina sin código.
const MAQUINAS: MaquinaFiltroReportes[] = [
  { id: 1, codigo: 'TOR-01', nombre: 'Torno', sector: { id: 10, planta: { id: 1 } } },
  { id: 2, codigo: 'FRE-02', nombre: 'Fresadora', sector: { id: 10, planta: { id: 1 } } },
  { id: 3, codigo: null, nombre: 'Prensa', sector: { id: 11, planta: { id: 1 } } },
  { id: 4, codigo: 'COM-04', nombre: 'Compresor', sector: { id: 20, planta: { id: 2 } } },
];

describe('FE-199: leerFiltrosReportes y escribirFiltrosReportes con maquina', () => {
  it('maquina= se lee y se escribe, ida y vuelta', () => {
    const f = leerFiltrosReportes('?planta=1&sector=10&maquina=2&vista=costos');
    assert.equal(f.maquina, 2);
    assert.equal(f.planta, 1);
    assert.equal(f.sector, 10);
    const p = escribirFiltrosReportes(f);
    assert.equal(p.get('maquina'), '2');
    assert.deepEqual(leerFiltrosReportes(p), f);
  });

  it('maquina_id también se entiende, como planta_id y sector_id', () => {
    assert.equal(leerFiltrosReportes('?maquina_id=7').maquina, 7);
  });

  it('sin maquina, la dirección se lee igual que antes: el objeto no tiene el campo', () => {
    const f = leerFiltrosReportes('?planta=1&sector=10&vista=inactividad');
    assert.equal('maquina' in f, false);
    assert.deepEqual(leerFiltrosReportes(''), FILTROS_REPORTES_POR_DEFECTO);
    assert.equal(escribirFiltrosReportes(f).toString(), 'planta=1&sector=10&vista=inactividad');
  });

  it('una maquina inválida se ignora, y null o 0 no se escriben', () => {
    for (const malo of ['abc', '0', '-3', '1.5', '']) {
      assert.equal('maquina' in leerFiltrosReportes(`?maquina=${malo}`), false, malo);
    }
    assert.equal(escribirFiltrosReportes({ ...FILTROS_REPORTES_POR_DEFECTO, maquina: null }).has('maquina'), false);
    assert.equal(escribirFiltrosReportes({ ...FILTROS_REPORTES_POR_DEFECTO, maquina: 0 }).has('maquina'), false);
  });
});

describe('FE-200: la máquina se borra al cambiar la planta o el sector si deja de pertenecer', () => {
  it('la lista del filtro sigue a la planta y el sector', () => {
    assert.deepEqual(maquinasDeLaSeleccion(MAQUINAS, null, null).map((m) => m.id), [1, 2, 3, 4]);
    assert.deepEqual(maquinasDeLaSeleccion(MAQUINAS, 1, null).map((m) => m.id), [1, 2, 3]);
    assert.deepEqual(maquinasDeLaSeleccion(MAQUINAS, 1, 10).map((m) => m.id), [1, 2]);
    assert.deepEqual(maquinasDeLaSeleccion(MAQUINAS, null, 20).map((m) => m.id), [4]);
    assert.deepEqual(
      opcionesMaquinaReportes(MAQUINAS, 1, null),
      [
        { value: '1', label: 'TOR-01 · Torno' },
        { value: '2', label: 'FRE-02 · Fresadora' },
        { value: '3', label: 'Prensa' },
      ]
    );
  });

  it('se queda si sigue perteneciendo', () => {
    assert.equal(maquinaTrasCambiar(1, MAQUINAS, 1, null), 1, 'Otra planta elegida: la 1, que es la suya');
    assert.equal(maquinaTrasCambiar(1, MAQUINAS, 1, 10), 1, 'Su sector');
    assert.equal(maquinaTrasCambiar(1, MAQUINAS, null, null), 1, 'Sin planta ni sector');
  });

  it('se borra si deja de pertenecer', () => {
    assert.equal(maquinaTrasCambiar(1, MAQUINAS, 2, null), null, 'Otra planta');
    assert.equal(maquinaTrasCambiar(1, MAQUINAS, 1, 11), null, 'Otro sector de la misma planta');
    assert.equal(maquinaTrasCambiar(4, MAQUINAS, null, 10), null);
  });

  it('sin máquina elegida queda null; sin la lista cargada, no se toca', () => {
    assert.equal(maquinaTrasCambiar(null, MAQUINAS, 2, null), null);
    assert.equal(maquinaTrasCambiar(undefined, MAQUINAS, 2, null), null);
    assert.equal(maquinaTrasCambiar(1, undefined, 2, null), 1);
  });
});

describe('FE-201: el enlace de la ficha y el nombre del CSV con la máquina', () => {
  it('Ver reportes abre Reportes con la máquina, su planta y su sector', () => {
    assert.equal(enlaceReportesMaquina(MAQUINAS[1]), '/reportes?planta=1&sector=10&maquina=2');
    const sinPlanta: MaquinaFiltroReportes = { id: 9, codigo: 'X', nombre: 'X', sector: { id: 30, planta: null } };
    assert.equal(enlaceReportesMaquina(sinPlanta), '/reportes?sector=30&maquina=9');
    const f = leerFiltrosReportes(enlaceReportesMaquina(MAQUINAS[1]).split('?')[1]);
    assert.deepEqual([f.planta, f.sector, f.maquina, f.vista], [1, 10, 2, 'indicadores']);
  });

  it('el CSV lleva el código de la máquina, o su nombre sin tildes ni espacios', () => {
    const desde = new Date(2026, 9, 6, 0, 0, 0).toISOString();
    const hasta = new Date(2026, 10, 6, 0, 0, 0).toISOString();
    assert.equal(nombreArchivoReporte('inactividad', desde, hasta), 'reporte-inactividad-2026-10-06-a-2026-11-05.csv');
    assert.equal(nombreArchivoReporte('inactividad', desde, hasta, null), 'reporte-inactividad-2026-10-06-a-2026-11-05.csv');
    assert.equal(
      nombreArchivoReporte('inactividad', desde, hasta, { codigo: 'TOR-01', nombre: 'Torno' }),
      'reporte-inactividad-TOR-01-2026-10-06-a-2026-11-05.csv'
    );
    assert.equal(
      nombreArchivoReporte('inactividad', desde, hasta, { codigo: null, nombre: 'Prensa hidráulica 2' }),
      'reporte-inactividad-Prensa-hidraulica-2-2026-10-06-a-2026-11-05.csv'
    );
  });
});
