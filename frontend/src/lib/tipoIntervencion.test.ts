import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COLOR_CORRECTIVO, COLOR_PREVENTIVO } from './graficos';
import { colorTipoIntervencion } from './tipoIntervencion';

describe('FE-204: el color del distintivo de tipo de intervención (P2, 2)', () => {
  it('preventivo en --sm-preventivo y correctivo en --sm-correctivo, como los gráficos', () => {
    assert.equal(colorTipoIntervencion('PREVENTIVO'), 'var(--sm-preventivo)');
    assert.equal(colorTipoIntervencion('PREVENTIVO'), COLOR_PREVENTIVO);
    assert.equal(colorTipoIntervencion('CORRECTIVO'), 'var(--sm-correctivo)');
    assert.equal(colorTipoIntervencion('CORRECTIVO'), COLOR_CORRECTIVO);
  });
});
