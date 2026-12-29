import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AsignacionCosto, ConsumoIntervencionItem, CostoRecibidoItem, RenglonComprobanteCosto } from '../api/tipos';
import {
  camposManoObra,
  borradorVacio,
  cuerposLote,
  textoImporteRenglon,
  validarBorrador,
} from './costos';
import { textoOrigenCompra } from './compras';
import {
  FILTROS_COSTOS_POR_DEFECTO,
  cuerpoDecision,
  decisionInicial,
  hayFiltrosCostos,
  paramsComprobantes,
  resumenAsignaciones,
  textoCambioTotal,
  textoComprobante,
  textoCostoUso,
  textoCostosPendientes,
  textoCostosPendientesReporte,
  textoEstadoRenglon,
  textoMotivosOpcion,
  textoNumeroRecibido,
  textoPorRevisar,
  textoReparto,
} from './costosRecibidos';
import { formatMoneda } from './formato';
import { rankingRepuestos } from './graficosReportes';
import { eventosHistorial } from './intervenciones';
import { filasReporteRepuestos } from './reportes';
import { etiquetaOrigenCosto } from './repuestos';

// CO3 (D-048): el costo real de cada intervención. Datos genéricos.

const asignacion = (parcial: Partial<AsignacionCosto> = {}): AsignacionCosto => ({
  estado: 'PENDIENTE',
  motivo_pendiente: 'SIN_INTERVENCION',
  intervencion: null,
  repuesto: null,
  tipo_gasto: 'SERVICIO_EXTERNO',
  manual: false,
  motivo: null,
  usuario: null,
  actualizado_en: '2026-12-28T12:00:00.000Z',
  ...parcial,
});

const uso = (parcial: Partial<ConsumoIntervencionItem> = {}): ConsumoIntervencionItem => ({
  id: 1,
  repuesto: { id: 10, codigo: 'RUL-1', nombre: 'Rulemán', unidad: 'unidad' },
  cantidad: 2,
  costo_unitario_aplicado: 0,
  importe: 0,
  observacion: null,
  registrado_por: null,
  registrado_en: '2026-12-28T12:00:00.000Z',
  movimiento_id: null,
  movio_stock: false,
  anulado: false,
  anulado_por: null,
  anulado_en: null,
  motivo_anulacion: null,
  motivo_sin_pedido: null,
  costo_por_recibir: true,
  costo_recibido: false,
  costo_requerimiento: null,
  ...parcial,
});

const recibido = (parcial: Partial<CostoRecibidoItem> = {}): CostoRecibidoItem => ({
  renglon_id: 1,
  comprobante: { id: 1, tipo: 'FC', letra: 'A', punto_venta: 3, numero: 1542, fecha: '2026-12-21', proveedor: null, proveedor_nombre: null },
  descripcion: 'Rulemán 6204',
  articulo_codigo: '004512',
  repuesto: { id: 10, codigo: 'RUL-1', nombre: 'Rulemán' },
  cantidad: 4,
  tipo_gasto: 'REPUESTOS',
  estado: 'ASIGNADO',
  motivo_pendiente: null,
  manual: false,
  importe: 34000,
  ...parcial,
});

// El importe dentro de una frase va con espacio duro
const enTexto = (n: number) => formatMoneda(n).replace(/ /g, '\u00a0');

describe('FE-228: a dónde fue cada renglón (CO3, 6.3 y 6.6)', () => {
  it('el estado, con sus palabras', () => {
    assert.equal(textoEstadoRenglon(asignacion({ estado: 'ASIGNADO', motivo_pendiente: null, intervencion: { id: 57, eliminada: false } })), 'Intervención N.º 57');
    assert.equal(textoEstadoRenglon(asignacion()), 'Por revisar: no tiene intervención');
    assert.equal(textoEstadoRenglon(asignacion({ estado: 'STOCK', motivo_pendiente: null })), 'Al stock');
    assert.equal(textoEstadoRenglon(asignacion({ estado: 'DESCARTADO', motivo_pendiente: null })), 'No corresponde');
  });

  it('una eliminada dice que está eliminada; una que no existe, que no existe', () => {
    const r = (intervencion_estado: RenglonComprobanteCosto['intervencion_estado'], intervencion_numero: number | null) =>
      textoNumeroRecibido({ intervencion_estado, intervencion_numero });
    assert.equal(r('ELIMINADA', 58), 'N.º 58: eliminada');
    assert.equal(r('NO_EXISTE', 999), 'N.º 999: no existe');
    assert.equal(r('VALIDA', 57), null);
    assert.equal(r('SIN_NUMERO', null), null);
  });

  it('el comprobante y el resumen de sus renglones', () => {
    assert.equal(textoComprobante({ tipo: 'FC', letra: 'A', punto_venta: 3, numero: 1542 }), 'Factura A 0003-00001542');
    const en = (id: number) => ({ asignacion: asignacion({ estado: 'ASIGNADO', motivo_pendiente: null, intervencion: { id, eliminada: false } }) });
    assert.deepEqual(resumenAsignaciones([en(58), en(57), en(58), { asignacion: asignacion() }]), { intervenciones: [57, 58], porRevisar: 1 });
  });

  it('el filtro "Por revisar" pide lo pendiente', () => {
    const f = { ...FILTROS_COSTOS_POR_DEFECTO, soloPorRevisar: true };
    assert.deepEqual(paramsComprobantes(f, 1, 20), { limit: 20, offset: 0, estado: 'PENDIENTE' });
    assert.equal(hayFiltrosCostos(f), true);
  });

  it('a dónde va lo importado', () => {
    assert.equal(textoReparto({ asignados: 3, al_stock: 1, por_revisar: 1 }), '3 a su intervención, 1 al stock y 1 por revisar');
    assert.equal(textoReparto({ asignados: 2, al_stock: 0, por_revisar: 0 }), '2 a su intervención');
    assert.equal(textoReparto({ asignados: 0, al_stock: 0, por_revisar: 0 }), '');
  });
});

describe('FE-229: el costo de cada uso (CO3, 6.2)', () => {
  it('sin el circuito, su importe, como siempre', () => {
    const u = uso({ costo_por_recibir: false, costo_unitario_aplicado: 100, importe: 200 });
    assert.equal(textoCostoUso(u, [u], []), formatMoneda(200));
  });

  it('pendiente, sin costo o el importe que llegó', () => {
    const pendiente = uso();
    assert.equal(textoCostoUso(pendiente, [pendiente], []), 'Costo pendiente');
    const propio = uso({ motivo_sin_pedido: 'YA_DISPONIBLE' });
    assert.equal(textoCostoUso(propio, [propio], []), 'Sin costo');
    const llego = uso({ costo_recibido: true });
    const nc = recibido({ renglon_id: 2, importe: -8500 });
    const aparte = recibido({ renglon_id: 3, estado: 'PENDIENTE', motivo_pendiente: 'POSIBLE_REPETIDO', importe: 999 });
    assert.equal(textoCostoUso(llego, [llego], [recibido(), nc, aparte]), formatMoneda(25500), 'Solo lo asignado');
    assert.equal(textoCostoUso(uso({ anulado: true }), [], []), '—');
  });

  it('dos usos del mismo repuesto comparten lo que llegó', () => {
    const a = uso({ costo_recibido: true });
    const b = uso({ id: 2, costo_recibido: true });
    const anulado = uso({ id: 3, anulado: true });
    assert.equal(textoCostoUso(a, [a, b, anulado], [recibido()]), `${formatMoneda(34000)} entre 2 usos`);
  });
});

describe('FE-230: los avisos de lo que falta (CO3, 6.2 y 6.5)', () => {
  it('en la intervención', () => {
    assert.equal(textoCostosPendientes(0), '');
    assert.equal(textoCostosPendientes(1), 'Falta llegar el costo de 1 repuesto');
    assert.equal(textoCostosPendientes(2), 'Faltan llegar los costos de 2 repuestos');
    const pendiente = recibido({ estado: 'PENDIENTE', motivo_pendiente: 'POSIBLE_REPETIDO', importe: 6000 });
    assert.equal(textoPorRevisar([recibido()]), '');
    assert.equal(textoPorRevisar([recibido(), pendiente]), `Hay 1 costo por revisar (${enTexto(6000)}), que no está sumado`);
    assert.equal(textoPorRevisar([pendiente, pendiente]), `Hay 2 costos por revisar (${enTexto(12000)}), que no están sumados`);
  });

  it('en los reportes', () => {
    assert.equal(textoCostosPendientesReporte(0), '');
    assert.equal(textoCostosPendientesReporte(8), 'Faltan llegar los costos de 8 repuestos usados: el total puede subir.');
  });
});

describe('FE-231: "Revisar" (CO3, 6.4)', () => {
  const r = { asignacion: asignacion({ motivo_pendiente: 'POSIBLE_REPETIDO', intervencion: { id: 57, eliminada: false } }), intervencion_id: 57 };

  it('empieza con lo que el renglón ya tiene', () => {
    const b = decisionInicial(r);
    assert.deepEqual([b.decision, b.intervencionId, b.tipoGasto, b.repuestoId], ['ASIGNAR', 57, 'SERVICIO_EXTERNO', null]);
    const eliminada = { asignacion: asignacion({ intervencion: { id: 58, eliminada: true } }), intervencion_id: null };
    assert.equal(decisionInicial(eliminada).intervencionId, null);
  });

  it('el cuerpo, o null si falta algo', () => {
    const b = decisionInicial(r);
    assert.deepEqual(cuerpoDecision(b), { decision: 'ASIGNAR', intervencion_id: 57, tipo_gasto: 'SERVICIO_EXTERNO', repuesto_id: null });
    assert.deepEqual(cuerpoDecision({ ...b, repuestoId: 10, tipoGasto: 'REPUESTOS' }), {
      decision: 'ASIGNAR', intervencion_id: 57, tipo_gasto: 'REPUESTOS', repuesto_id: 10, guardar_codigo: true,
    });
    assert.equal(cuerpoDecision({ ...b, otra: true, numero: 'x' }), null);
    assert.deepEqual(cuerpoDecision({ ...b, otra: true, numero: ' 60 ' })?.decision, 'ASIGNAR');
    assert.equal(cuerpoDecision({ ...b, decision: 'DESCARTAR', motivo: ' no  ' }), null);
    assert.deepEqual(cuerpoDecision({ ...b, decision: 'DESCARTAR', motivo: ' Es de oficina ' }), { decision: 'DESCARTAR', motivo: 'Es de oficina' });
  });

  it('en el reporte de compras, uno por revisar todavía no tiene intervención', () => {
    assert.equal(textoOrigenCompra({ origen: { tipo: 'INTERVENCION', intervencion: null } }), 'Sin intervención');
  });

  it('cómo queda el total, y por qué se sugiere', () => {
    assert.equal(textoCambioTotal({ id: 57, total_antes: 52000, total_despues: 55000 }), `Intervención N.º 57: de ${enTexto(52000)} a ${enTexto(55000)}`);
    assert.equal(textoCambioTotal({ id: 57, total_antes: 52000, total_despues: 52000 }), `Intervención N.º 57: sigue en ${enTexto(52000)}`);
    assert.equal(textoCambioTotal({ id: 57, total_antes: null, total_despues: null }), 'Intervención N.º 57');
    assert.equal(textoMotivosOpcion(['COMPROBANTE', 'PROVEEDOR']), 'Vino en el comprobante · Tiene algo del mismo proveedor');
  });
});

describe('FE-232: con el circuito, a mano solo horas y ajustes (CO3, 6.2)', () => {
  const externa = { ...borradorVacio(), externa: true, proveedorId: '7', horas: 3 };
  const vacios = { MANO_OBRA: externa, SERVICIO_EXTERNO: borradorVacio(), TRANSPORTE: borradorVacio(), OTRO: borradorVacio(), AJUSTE: borradorVacio() };

  it('las horas de un externo van sin importe', () => {
    assert.deepEqual([camposManoObra(true, true).valorHora, camposManoObra(true, true).importe], [false, false]);
    assert.deepEqual(validarBorrador('MANO_OBRA', externa, { finalizada: false, circuito: true }), {});
    assert.deepEqual(cuerposLote(vacios, { finalizada: false, motivoCorreccion: '', circuito: true }), [{ tipo: 'MANO_OBRA', horas: 3, proveedor_id: 7 }]);
    assert.equal(textoImporteRenglon({ tipo: 'MANO_OBRA', persona: null, importe: 0 }, true), 'Con la factura');
  });

  it('apagado, como siempre: pide el importe', () => {
    assert.ok(validarBorrador('MANO_OBRA', externa, { finalizada: false }).importe);
    assert.equal(textoImporteRenglon({ tipo: 'MANO_OBRA', persona: null, importe: 0 }), formatMoneda(0));
  });
});

describe('FE-233: lo recibido en los reportes y en el historial (CO3)', () => {
  it('lo que no está en Repuestos va en un renglón aparte', () => {
    const datos = { ve_costos: true, por_repuesto: [{ repuesto: null, cantidad: 0, consumos: 0, intervenciones: 1, importe: 21000 }] };
    assert.deepEqual(filasReporteRepuestos(datos).filas, [['Fuera del catálogo', '', '', 0, 1, 21000]]);
    assert.deepEqual(rankingRepuestos(datos, 10).items.map((i) => [i.clave, i.etiqueta, i.valor]), [['sin', 'Fuera del catálogo', 21000]]);
  });

  it('el historial y el último costo dicen de dónde vino', () => {
    const [e] = eventosHistorial({
      historial_estados: [],
      auditoria: [
        {
          id: 1, tipo_evento: 'CORRECCION_COSTO', campo_modificado: 'costo_recibido', valor_anterior: null,
          valor_nuevo: 'Factura A 0003-00001542, Rulemán 6204: no suma, no corresponde', motivo: 'Es de oficina',
          creado_en: '2026-12-28T12:00:00.000Z', realizado_por: { id: 1, legajo: 'X', nombre: 'Persona', apellido: 'Prueba' },
          responsable_anterior: null, responsable_nuevo: null,
        },
      ],
    });
    assert.equal(e.titulo, 'Costo del sistema contable');
    assert.equal(e.detalle, 'Factura A 0003-00001542, Rulemán 6204: no suma, no corresponde. Motivo: Es de oficina');
    assert.equal(etiquetaOrigenCosto('COMPROBANTE'), 'Comprobante');
  });
});

describe('FE-234: el número y el requerimiento no coinciden (CO3, 9.2)', () => {
  const a = asignacion({
    motivo_pendiente: 'NO_COINCIDE',
    no_coincide: { intervencion: 57, requerimiento: 12, intervencion_requerimiento: 60 },
  });

  it('dice los dos números', () => {
    assert.equal(textoEstadoRenglon(a), 'Por revisar: dice N.º 57, pero el requerimiento 12 es de la N.º 60');
  });

  it('en "Revisar", el porqué de cada una, y ninguna viene elegida', () => {
    assert.equal(textoMotivosOpcion(['REQUERIMIENTO', 'PROVEEDOR']), 'Es la del requerimiento · Tiene algo del mismo proveedor');
    assert.equal(decisionInicial({ asignacion: a, intervencion_id: 57 }).intervencionId, null);
    assert.equal(cuerpoDecision(decisionInicial({ asignacion: a, intervencion_id: 57 })), null, 'Falta elegir');
  });
});
