import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ProveedorOpcion, SolicitudDePedido } from '../api/tipos';
import {
  cuerpoQuien,
  cuerpoTrabajo,
  datosRealizacion,
  errorHorasServicio,
  pedidosQueFrenan,
  preguntaTrabajoDeAfuera,
  proveedorEscrito,
  serviciosSinMarcar,
  textoEsperaServicio,
  textoRealizacion,
  textoServicioSinMarcar,
  textoTrabajoCargado,
  textoTrabajosSinEnviar,
  trabajoVacio,
  validarTrabajo,
  type BorradorTrabajo,
} from './servicios';

// Etapa CO5 (D-051): los trabajos de terceros van por requerimiento

const HOY = '2026-12-30';
const proveedores: ProveedorOpcion[] = [
  { id: 7, nombre: 'Electricidad Ejemplo' },
  { id: 8, nombre: 'Bobinados Ejemplo' },
];
const trabajo = (extra: Partial<BorradorTrabajo> = {}): BorradorTrabajo => ({
  descripcion: 'Cambio de contactor', quien: 'Electricidad Ejemplo', fecha: '2026-12-28', horas: 5, observacion: '', ...extra,
});
const enviada: SolicitudDePedido = { id: 12, estado_envio: 'ENVIADO', enviado_en: '2026-12-28T12:00:00.000Z' };
const servicio = { tipo: 'SERVICIO' as const, estado: 'PEDIDO' as const, solicitud: enviada };
const material = { tipo: 'MATERIAL' as const, estado: 'PEDIDO' as const, solicitud: enviada };

describe('FE-244: un trabajo ya hecho, al cargarlo (CO5, 1.1)', () => {
  it('nace con la fecha de hoy y sin nada más', () => {
    assert.deepEqual(trabajoVacio(HOY), { descripcion: '', quien: '', fecha: HOY, horas: '', observacion: '' });
  });

  it('pide qué se hizo, quién vino y la fecha; las horas son opcionales', () => {
    assert.deepEqual(Object.keys(validarTrabajo(trabajoVacio(HOY), HOY)).sort(), ['descripcion', 'quien']);
    assert.deepEqual(validarTrabajo(trabajo({ horas: '' }), HOY), {});
    assert.ok(validarTrabajo(trabajo({ quien: '   ' }), HOY).quien);
    assert.ok(validarTrabajo(trabajo({ fecha: null }), HOY).fecha);
    assert.equal(validarTrabajo(trabajo({ fecha: '2026-12-31' }), HOY).fecha, 'No puede ser posterior a hoy.');
    assert.equal(validarTrabajo(trabajo({ fecha: HOY }), HOY).fecha, undefined);
  });

  it('las horas, si van, con las reglas de siempre', () => {
    assert.equal(errorHorasServicio(''), null);
    assert.equal(errorHorasServicio(2.5), null);
    assert.ok(errorHorasServicio(0));
    assert.ok(errorHorasServicio(-1));
    assert.ok(errorHorasServicio(1.255));
    assert.ok(errorHorasServicio(1001));
  });
});

describe('FE-245: quién vino, de la lista o un nombre libre (CO5, 1.1)', () => {
  it('lo que coincide con la lista va con su id, sin importar las mayúsculas', () => {
    assert.equal(proveedorEscrito('  electricidad ejemplo ', proveedores)?.id, 7);
    assert.deepEqual(cuerpoQuien('ELECTRICIDAD EJEMPLO', proveedores), { realizado_por_id: 7 });
  });

  it('lo demás va con el nombre', () => {
    assert.equal(proveedorEscrito('Taller nuevo', proveedores), null);
    assert.equal(proveedorEscrito('', proveedores), null);
    assert.deepEqual(cuerpoQuien(' Taller nuevo ', proveedores), { realizado_por_nombre: 'Taller nuevo' });
  });

  it('el sugerido del pedido vale aunque ya no esté en la lista', () => {
    assert.deepEqual(cuerpoQuien('Taller inactivo', proveedores, { id: 9, nombre: 'Taller inactivo' }), { realizado_por_id: 9 });
  });
});

describe('FE-246: el cuerpo de un trabajo ya hecho y cómo se ve sin enviar (CO5, 1.1)', () => {
  it('lo opcional que quedó vacío no va', () => {
    assert.deepEqual(cuerpoTrabajo(trabajo({ horas: '' }), proveedores), {
      descripcion: 'Cambio de contactor', realizado_por_id: 7, fecha: '2026-12-28',
    });
    assert.deepEqual(cuerpoTrabajo(trabajo({ quien: 'Taller nuevo', horas: '2.5', observacion: ' de noche ' }), proveedores), {
      descripcion: 'Cambio de contactor', realizado_por_nombre: 'Taller nuevo', fecha: '2026-12-28', horas: 2.5, observacion: 'de noche',
    });
  });

  it('el renglón y el aviso al cerrar', () => {
    assert.equal(textoTrabajoCargado(trabajo(), HOY), 'Electricidad Ejemplo · 28/12 · 5 h');
    assert.equal(textoTrabajoCargado(trabajo({ horas: '' }), HOY), 'Electricidad Ejemplo · 28/12');
    assert.equal(textoTrabajosSinEnviar(1), 'Hay 1 trabajo ya realizado sin enviar. Si cerrás, se pierde.');
    assert.equal(textoTrabajosSinEnviar(2), 'Hay 2 trabajos ya realizados sin enviar. Si cerrás, se pierden.');
  });
});

describe('FE-247: "Realizado el 28/12 por …, 5 h" (CO5, 4)', () => {
  const recibido_en = new Date(2026, 11, 28, 12).toISOString();
  const pedido = { tipo: 'SERVICIO' as const, estado: 'RECIBIDO' as const, recibido_en, realizacion: { por: { id: 7, nombre: 'Electricidad Ejemplo' }, horas: 5 } };
  const texto = (p: Parameters<typeof datosRealizacion>[0], hoy = HOY) => {
    const d = datosRealizacion(p, hoy);
    return d && textoRealizacion(d);
  };

  it('con quién y con horas, o sin lo que falte', () => {
    assert.equal(texto(pedido), 'Realizado el 28/12 por Electricidad Ejemplo, 5 h');
    assert.equal(texto({ ...pedido, realizacion: { por: { id: null, nombre: 'Taller nuevo' }, horas: null } }), 'Realizado el 28/12 por Taller nuevo');
    assert.equal(texto({ ...pedido, realizacion: { por: null, horas: null } }), 'Realizado el 28/12');
  });

  it('de otro año, con el año', () => {
    assert.equal(texto(pedido, '2027-01-04'), 'Realizado el 28/12/2026 por Electricidad Ejemplo, 5 h');
  });

  it('un material, o un servicio sin realizar, no lo dicen', () => {
    assert.equal(texto({ ...pedido, tipo: 'MATERIAL', realizacion: null }), null);
    assert.equal(texto({ ...pedido, estado: 'PEDIDO', recibido_en: null, realizacion: null }), null);
  });
});

describe('FE-248: el cierre de la intervención (CO5, 3)', () => {
  it('un servicio ya mandado no frena; uno sin enviar y un material, sí', () => {
    const sinEnviar = { ...servicio, estado: 'PENDIENTE' as const, solicitud: null };
    assert.deepEqual(pedidosQueFrenan([servicio, sinEnviar, material], true), [sinEnviar, material]);
    assert.deepEqual(serviciosSinMarcar([servicio, sinEnviar, material], true), [servicio]);
  });

  it('sin el circuito, como siempre', () => {
    assert.deepEqual(pedidosQueFrenan([servicio, material], false), [servicio, material]);
    assert.deepEqual(serviciosSinMarcar([servicio], false), []);
    assert.equal(preguntaTrabajoDeAfuera([], false), false);
  });

  it('se pregunta solo si no hay ningún servicio; los cancelados no cuentan', () => {
    assert.equal(preguntaTrabajoDeAfuera([], true), true);
    assert.equal(preguntaTrabajoDeAfuera([material], true), true);
    assert.equal(preguntaTrabajoDeAfuera([servicio], true), false);
    assert.equal(preguntaTrabajoDeAfuera([{ ...servicio, estado: 'RECIBIDO' }], true), false);
    assert.equal(preguntaTrabajoDeAfuera([{ ...servicio, estado: 'CANCELADO' }], true), true);
  });

  it('el servicio que falta se nombra con su requerimiento', () => {
    assert.equal(textoServicioSinMarcar({ descripcion: 'Rebobinado del motor', cantidad: 1, solicitud: enviada }), 'Rebobinado del motor (Req. 12)');
    assert.equal(textoServicioSinMarcar({ descripcion: 'Rebobinado', cantidad: 2, solicitud: enviada }), 'Rebobinado × 2 (Req. 12)');
  });
});

describe('FE-249: "Esperando un servicio" (CO5, 4)', () => {
  const recibido = { ...material, estado: 'RECIBIDO' as const };

  it('si lo único abierto es un servicio', () => {
    assert.equal(textoEsperaServicio('EN_ESPERA_REPUESTOS', [servicio], true), 'Esperando un servicio');
    assert.equal(textoEsperaServicio('EN_ESPERA_REPUESTOS', [servicio, recibido], true), 'Esperando un servicio');
  });

  it('con un material abierto, sin nada abierto, en otro estado o sin el circuito, el texto de siempre', () => {
    assert.equal(textoEsperaServicio('EN_ESPERA_REPUESTOS', [servicio, material], true), null);
    assert.equal(textoEsperaServicio('EN_ESPERA_REPUESTOS', [], true), null);
    assert.equal(textoEsperaServicio('EN_ESPERA_REPUESTOS', [recibido], true), null);
    assert.equal(textoEsperaServicio('EN_PROCESO', [servicio], true), null);
    assert.equal(textoEsperaServicio('EN_ESPERA_REPUESTOS', [servicio], false), null);
  });
});
