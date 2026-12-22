import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  limiteInferiorHoras,
  fallaAnteriorACarga,
  textoFallaYCarga,
  validarHoraFalla,
  minimoHoraFalla,
  maximoHoraFalla,
  corrigeInicioDeParada,
} from './horaFalla';
import { minimoNuevaDetencion } from './intervenciones';
import { fechaLocalTexto } from './fechas';

// Fechas armadas en hora local, para que las pruebas no dependan de la zona del equipo
const local = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString();

describe('FE-206: el límite inferior de las horas es la hora de la falla (HF1, 2)', () => {
  it('usa fecha_falla si está y fecha_creacion si no (preventivas)', () => {
    const creacion = local(21, 10);
    const falla = local(21, 8);
    assert.equal(limiteInferiorHoras({ fecha_creacion: creacion, fecha_falla: falla }), falla);
    assert.equal(limiteInferiorHoras({ fecha_creacion: creacion, fecha_falla: null }), creacion);
    assert.equal(limiteInferiorHoras({ fecha_creacion: creacion }), creacion);
  });

  it('reabrir con una detención nueva parte de la hora de la falla', () => {
    const creacion = local(21, 10);
    const falla = local(21, 8);
    assert.equal(minimoNuevaDetencion({ fecha_creacion: creacion, fecha_falla: falla }), falla);
    // un período cerrado posterior sigue mandando
    const hasta = local(21, 12);
    assert.equal(
      minimoNuevaDetencion({ fecha_creacion: creacion, fecha_falla: falla, periodos_detencion: [{ hasta }] }),
      hasta
    );
  });
});

describe('FE-207: las dos horas en el detalle (HF1, 4.2)', () => {
  it('muestra falla y carga solo si la falla es de un minuto anterior', () => {
    const creacion = local(21, 10);
    assert.equal(fallaAnteriorACarga(local(21, 8), creacion), true);
    assert.equal(fallaAnteriorACarga(creacion, creacion), false);
    assert.equal(fallaAnteriorACarga(null, creacion), false);
    // el mismo minuto, con segundos de diferencia, no cuenta
    const cargaConSegundos = new Date(new Date(creacion).getTime() + 40 * 1000).toISOString();
    assert.equal(fallaAnteriorACarga(creacion, cargaConSegundos), false);
  });

  it('"Falla: 8:00 · Cargada: 10:00", con el día si son de días distintos', () => {
    assert.equal(textoFallaYCarga(local(21, 8), local(21, 10)), 'Falla: 8:00 · Cargada: 10:00');
    assert.equal(textoFallaYCarga(local(19, 23, 5), local(21, 10)), 'Falla: 19/12 23:05 · Cargada: 21/12 10:00');
    assert.equal(textoFallaYCarga(local(21, 10), local(21, 10)), null);
    assert.equal(textoFallaYCarga(null, local(21, 10)), null);
  });
});

describe('FE-208: validarHoraFalla (HF1, 1.3 y 1.5)', () => {
  const ahora = new Date(2026, 11, 21, 10, 0);

  it('al reportar: entre 7 días atrás y ahora, con un minuto de tolerancia', () => {
    assert.equal(validarHoraFalla('2026-12-21 08:00', null, ahora), null);
    assert.equal(validarHoraFalla('2026-12-21 10:00:30', null, ahora), null);
    assert.equal(validarHoraFalla('2026-12-21 10:05', null, ahora), 'No puede ser posterior a este momento.');
    assert.equal(validarHoraFalla('2026-12-14 10:00', null, ahora), null);
    assert.equal(validarHoraFalla('2026-12-13 09:00', null, ahora), 'No puede ser de más de 7 días atrás.');
    assert.equal(validarHoraFalla('', null, ahora), 'Indicá la fecha y la hora.');
    assert.equal(validarHoraFalla('2026-02-30 10:00', null, ahora), 'La fecha no es válida.');
  });

  it('al corregir: el rango cuenta desde la carga, no desde ahora', () => {
    const carga = local(18, 10);
    const despues = new Date(2026, 11, 24, 10, 0);
    assert.equal(validarHoraFalla('2026-12-12 10:00', carga, despues), null);
    assert.equal(validarHoraFalla('2026-12-11 09:00', carga, despues), 'No puede ser de más de 7 días antes de la carga.');
    assert.equal(validarHoraFalla('2026-12-18 11:00', carga, despues), 'No puede ser posterior a la carga.');
  });

  it('minimoHoraFalla: 7 días antes de la carga o de ahora', () => {
    assert.equal(fechaLocalTexto(minimoHoraFalla(null, ahora)), '2026-12-14 10:00:00');
    assert.equal(fechaLocalTexto(minimoHoraFalla(local(18, 9))), '2026-12-11 09:00:00');
  });
});

describe('FE-209: maximoHoraFalla (HF1, 1.5)', () => {
  it('la carga, el inicio o la primera detención, la que sea antes', () => {
    const creacion = local(21, 10);
    assert.equal(maximoHoraFalla({ fecha_creacion: creacion }), creacion);
    assert.equal(maximoHoraFalla({ fecha_creacion: creacion, fecha_inicio: local(21, 9) }), local(21, 9));
    assert.equal(
      maximoHoraFalla({
        fecha_creacion: creacion,
        fecha_inicio: local(21, 9),
        periodos_detencion: [{ desde: local(21, 11) }, { desde: local(21, 8, 30) }],
      }),
      local(21, 8, 30)
    );
    // un inicio posterior a la carga no la mueve
    assert.equal(maximoHoraFalla({ fecha_creacion: creacion, fecha_inicio: local(21, 11) }), creacion);
  });
});

describe('FE-210: la parada que empezó con la falla se mueve con ella (D-043)', () => {
  it('no cuenta su comienzo sino su fin, y avisa que se corrige', () => {
    const creacion = local(21, 10);
    const falla = local(21, 8);
    // Abierta: el máximo es la carga
    const abierta = { fecha_creacion: creacion, fecha_falla: falla, periodos_detencion: [{ desde: falla, hasta: null }] };
    assert.equal(maximoHoraFalla(abierta), creacion);
    assert.equal(corrigeInicioDeParada(abierta), true);
    // Cerrada: el máximo es su fin
    const cerrada = { fecha_creacion: creacion, fecha_falla: falla, periodos_detencion: [{ desde: falla, hasta: local(21, 9) }] };
    assert.equal(maximoHoraFalla(cerrada), local(21, 9));
    // Registrada aparte: sigue siendo límite y no hay aviso
    const aparte = { fecha_creacion: creacion, fecha_falla: falla, periodos_detencion: [{ desde: local(21, 8, 30), hasta: null }] };
    assert.equal(maximoHoraFalla(aparte), local(21, 8, 30));
    assert.equal(corrigeInicioDeParada(aparte), false);
    assert.equal(corrigeInicioDeParada({ fecha_falla: falla, periodos_detencion: [] }), false);
  });
});
