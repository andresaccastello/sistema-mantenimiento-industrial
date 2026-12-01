import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { destinoAviso, destinoAvisoRutinas } from './avisos';
import { leerFiltrosReportes } from './reportes';

/** Un instante local, como ISO: así la prueba no depende de la zona de la máquina. */
const local = (y: number, m: number, d: number, h = 6) => new Date(y, m - 1, d, h, 0, 0).toISOString();

describe('FE-203: adónde lleva el aviso de tareas de rutina sin hacer (AJ1, D-041)', () => {
  it('a Reportes → Rutinas con los 7 días anteriores al aviso', () => {
    // Jueves 26/6 a las 6: revisó hasta el miércoles 25/6
    assert.equal(
      destinoAvisoRutinas(local(2025, 6, 26)),
      '/reportes?periodo=personalizado&desde=2025-06-19&hasta=2025-06-25&vista=rutinas'
    );
    const f = leerFiltrosReportes(destinoAvisoRutinas(local(2025, 6, 26)).split('?')[1]);
    assert.deepEqual([f.vista, f.periodo, f.desde, f.hasta], ['rutinas', 'personalizado', '2025-06-19', '2025-06-25']);
  });

  it('el aviso de un lunes abre la semana anterior entera, de lunes a domingo', () => {
    assert.equal(
      destinoAvisoRutinas(local(2025, 6, 23, 0)),
      '/reportes?periodo=personalizado&desde=2025-06-16&hasta=2025-06-22&vista=rutinas'
    );
    // Con cambio de mes y de año
    assert.equal(
      destinoAvisoRutinas(local(2026, 1, 3, 23)),
      '/reportes?periodo=personalizado&desde=2025-12-27&hasta=2026-01-02&vista=rutinas'
    );
  });

  it('en destinoAviso: con REPORTES_CONSULTAR, ese enlace; sin el permiso, ninguno', () => {
    const aviso = { tipo_evento: 'RUTINAS_NO_HECHAS', intervencion_id: null, maquina_id: null, creada_en: local(2025, 6, 26) };
    assert.equal(destinoAviso(aviso, { consultaReportes: true }), destinoAvisoRutinas(aviso.creada_en));
    assert.equal(destinoAviso(aviso, { consultaReportes: false }), null);
    assert.equal(destinoAviso(aviso), null, 'Sin opciones, sin enlace');
    assert.equal(destinoAviso({ ...aviso, creada_en: undefined }, { consultaReportes: true }), null);
  });
});
