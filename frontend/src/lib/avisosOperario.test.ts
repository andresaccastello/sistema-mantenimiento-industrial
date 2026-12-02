import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { destinoAviso, destinoAvisoRutinas } from './avisos';

describe('FE-205: el aviso de rutinas sin hacer para quien no consulta reportes (P2, 3)', () => {
  const creada = new Date(2025, 5, 26, 6, 0, 0).toISOString();
  const aviso = { tipo_evento: 'RUTINAS_NO_HECHAS', intervencion_id: null, maquina_id: null, creada_en: creada };

  it('con RUTINAS_REALIZAR y sin REPORTES_CONSULTAR, a Tareas de hoy', () => {
    assert.equal(destinoAviso(aviso, { realizaRutinas: true }), '/rutinas');
    assert.equal(destinoAviso(aviso, { consultaReportes: false, realizaRutinas: true }), '/rutinas');
    assert.equal(destinoAviso({ ...aviso, creada_en: undefined }, { realizaRutinas: true }), '/rutinas');
  });

  it('con REPORTES_CONSULTAR sigue yendo a Reportes → Rutinas, tenga o no RUTINAS_REALIZAR', () => {
    assert.equal(destinoAviso(aviso, { consultaReportes: true, realizaRutinas: true }), destinoAvisoRutinas(creada));
    assert.equal(destinoAviso(aviso, { consultaReportes: true, realizaRutinas: false }), destinoAvisoRutinas(creada));
  });

  it('sin ninguno de los dos permisos, sin enlace', () => {
    assert.equal(destinoAviso(aviso, { consultaReportes: false, realizaRutinas: false }), null);
  });
});
