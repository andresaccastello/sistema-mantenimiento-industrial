import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ConsumoIntervencionItem, CostoSolicitud } from '../api/tipos';
import { textoCostoSolicitud, textoCostoUso, textoDestinoImporte } from './costosRecibidos';
import { formatFechaHora } from './formato';
import { eventosHistorial } from './intervenciones';
import { textoDatosEnvio } from './solicitudesCompra';

// Etapa CO4 (D-050): que el circuito se entienda solo

/** El espacio del importe no corta el renglón: acá, uno común. */
const plano = (t: string) => t.replace(/\u00a0/g, ' ');

type Comprobante = CostoSolicitud['comprobantes'][number];
const factura = (parcial: Partial<Comprobante> = {}): Comprobante => ({
  id: 1, tipo: 'FC', letra: 'A', punto_venta: 3, numero: 1542, al_stock: false, importe: 34000, ...parcial,
});
const costo = (comprobantes: Comprobante[], porRevisar = 0): CostoSolicitud => ({
  comprobantes,
  total: comprobantes.reduce((s, c) => s + (c.importe ?? 0), 0),
  por_revisar: porRevisar,
});
const sinPermiso = (c: CostoSolicitud): CostoSolicitud => ({
  ...c, total: null, comprobantes: c.comprobantes.map((x) => ({ ...x, importe: null })),
});
const textos = (c: CostoSolicitud) => {
  const t = textoCostoSolicitud(c);
  return [plano(t.texto), t.porRevisar, t.conEnlace];
};

describe('FE-239: lo que se sabe del costo de un requerimiento (CO4, 1.2)', () => {
  it('no llegó nada: lo mismo para todos', () => {
    for (const c of [costo([]), sinPermiso(costo([]))]) assert.deepEqual(textos(c), ['Todavía no llegó la factura', null, false]);
  });

  it('llegó uno: con su número y su importe, o solo que llegó', () => {
    assert.deepEqual(textos(costo([factura()])), ['Llegó la factura A 0003-00001542: $ 34.000,00', null, false]);
    assert.deepEqual(textos(sinPermiso(costo([factura()]))), ['Llegó la factura', null, false]);
    const alStock = costo([factura({ al_stock: true })]);
    assert.equal(textos(alStock)[0], 'Llegó la factura A 0003-00001542: $ 34.000,00 (fue al stock)');
    assert.equal(textos(sinPermiso(alStock))[0], 'Llegó la factura (fue al stock)');
    const remito = costo([factura({ tipo: 'RI', letra: null, punto_venta: 0, numero: 215, importe: 6000 })]);
    assert.equal(textos(remito)[0], 'Llegó el remito interno 0000-00000215: $ 6.000,00');
    assert.equal(textos(sinPermiso(remito))[0], 'Llegó el remito interno');
    assert.equal(textos(sinPermiso(costo([factura({ tipo: 'NC' })])))[0], 'Llegó la nota de crédito');
  });

  it('llegaron varios: el total, y cada uno para desplegar', () => {
    const c = costo([factura(), factura({ id: 2, numero: 1543, importe: 20000 }), factura({ id: 3, tipo: 'RI', letra: null, punto_venta: 0, numero: 9, importe: 6000, al_stock: true })]);
    const t = textoCostoSolicitud(c);
    assert.equal(plano(t.texto), 'Llegaron 3 comprobantes: $ 60.000,00');
    assert.deepEqual(t.detalle.map(plano), [
      'Factura A 0003-00001542: $ 34.000,00',
      'Factura A 0003-00001543: $ 20.000,00',
      'Remito interno 0000-00000009: $ 6.000,00 (fue al stock)',
    ]);
    const sin = textoCostoSolicitud(sinPermiso(c));
    assert.deepEqual([sin.texto, sin.detalle], ['Llegaron 3 comprobantes', []]);
  });

  it('además hay algo por revisar: solo con permiso', () => {
    assert.deepEqual(textos(costo([factura()], 1)).slice(1), ['Hay 1 costo por revisar', true]);
    assert.deepEqual(textos(costo([factura()], 2)).slice(1), ['Hay 2 costos por revisar', true]);
    assert.deepEqual(textos(sinPermiso(costo([factura()], 1))).slice(1), [null, false]);
  });

  it('lo único que llegó está por revisar: para todos, sin importe', () => {
    for (const c of [costo([], 1), sinPermiso(costo([], 1))]) assert.deepEqual(textos(c), ['Llegó un costo y está por revisar', null, true]);
    assert.equal(textos(costo([], 2))[0], 'Llegaron 2 costos y están por revisar');
  });
});

describe('FE-240: la tarjeta dice una sola vez cuándo y a quién se mandó (CO4, 1.2)', () => {
  it('enviado; y si no salió, quién lo pidió y para quién', () => {
    const s = { enviado_en: '2026-12-29T13:00:00.000Z', creado_en: '2026-12-29T12:59:00.000Z', cancelada: false, destino: 'admin@ejemplo.test' };
    assert.equal(
      textoDatosEnvio({ ...s, estado_envio: 'ENVIADO' }, 'Juan Pérez'),
      `Enviado el ${formatFechaHora(s.enviado_en)} a admin@ejemplo.test por Juan Pérez`
    );
    assert.equal(
      textoDatosEnvio({ ...s, estado_envio: 'ERROR', enviado_en: null }, 'Juan Pérez'),
      `Juan Pérez · ${formatFechaHora(s.creado_en)} · a admin@ejemplo.test`
    );
  });
});

describe('FE-241: el costo de un uso, por su requerimiento (CO4, 2.1)', () => {
  const uso = (costoRequerimiento: ConsumoIntervencionItem['costo_requerimiento'], motivo: ConsumoIntervencionItem['motivo_sin_pedido'] = null) => {
    const u: ConsumoIntervencionItem = {
      id: 1, repuesto: { id: 10, codigo: null, nombre: 'Correa', unidad: 'unidad' }, cantidad: 1, costo_unitario_aplicado: 0, importe: 0,
      observacion: null, registrado_por: null, registrado_en: '2026-12-29T12:00:00.000Z', movimiento_id: null, movio_stock: false,
      anulado: false, anulado_por: null, anulado_en: null, motivo_anulacion: null, motivo_sin_pedido: motivo,
      costo_por_recibir: true, costo_recibido: false, costo_requerimiento: costoRequerimiento,
    };
    return textoCostoUso(u, [u], []);
  };

  it('incluido, sin identificar o pendiente', () => {
    assert.equal(uso({ id: 216, estado: 'INCLUIDO' }), 'Incluido en los costos del requerimiento 216');
    assert.equal(uso({ id: 216, estado: 'SIN_IDENTIFICAR' }), 'Costo sin identificar');
    assert.equal(uso(null), 'Costo pendiente');
    assert.equal(uso(null, 'YA_DISPONIBLE'), 'Sin costo');
  });
});

describe('FE-242: el historial dice que llegó un costo (CO4, 1.3)', () => {
  const titulo = (valor: string) =>
    eventosHistorial({
      historial_estados: [],
      auditoria: [
        {
          id: 1, tipo_evento: 'CORRECCION_COSTO', campo_modificado: 'costo_recibido', valor_anterior: null, valor_nuevo: valor, motivo: null,
          creado_en: '2026-12-29T12:00:00.000Z', realizado_por: { id: 1, legajo: 'X', nombre: 'Persona', apellido: 'Prueba' }, responsable_anterior: null, responsable_nuevo: null,
        },
      ],
    })[0].titulo;
  const que = 'Factura A 0003-00001542, Correa';

  it('salvo que se haya descartado o llevado a otra intervención', () => {
    for (const v of [`${que}: $34.000`, que, `${que}: no suma, fue al stock`, `${que}: no suma, por revisar (no tiene intervención)`]) {
      assert.equal(titulo(v), 'Llegó un costo del sistema contable', v);
    }
    for (const v of [`${que}: no suma, no corresponde`, `${que}: no suma, pasó a la intervención N.º 58`]) {
      assert.equal(titulo(v), 'Costo del sistema contable', v);
    }
  });
});

describe('FE-243: a qué intervención va cada importe al subir el archivo (CO4, 4.3)', () => {
  it('con la máquina, con código o sin él, y lo del stock', () => {
    const maquina = { codigo: 'PIN-01', nombre: 'Pintadora 1' };
    assert.equal(textoDestinoImporte({ intervencion: { id: 57, maquina }, importe: 1 }), 'N.º 57, PIN-01 Pintadora 1');
    assert.equal(textoDestinoImporte({ intervencion: { id: 57, maquina: { ...maquina, codigo: null } }, importe: 1 }), 'N.º 57, Pintadora 1');
    assert.equal(textoDestinoImporte({ intervencion: null, importe: 1 }), 'Al stock');
  });
});
