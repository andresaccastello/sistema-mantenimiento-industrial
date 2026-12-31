import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AuditoriaItem, CostoSolicitud, HistorialEstado, RequerimientoItem, SolicitudCompraItem } from '../api/tipos';
import { bloqueoPedidosAbiertos } from './compras';
import { formatCantidad, formatMoneda } from './formato';
import { eventosHistorial } from './intervenciones';
import { escribirFiltros, hayFiltros, leerFiltros, paramsListado } from './listado';
import { filaTiempos } from './reportes';
import { infoPedido } from './repuestos';
import {
  escribirFiltrosRequerimientos,
  estadoFactura,
  estadoMaterial,
  leerFiltrosRequerimientos,
  paramsRequerimientos,
  rutaRequerimiento,
  textoMasRenglones,
  textoRenglon,
  textoSinEnviar,
  textoSinRequerimientos,
} from './requerimientos';
import { borradorCorreccion, cuerpoCorreccion, preguntaTrabajoPropio, textoEjecucion } from './servicios';
import { nombreRequerimiento, observacionEsperaSolicitud, tituloPedido } from './solicitudesCompra';

// Etapa CO6 (D-052 y D-053): la pantalla de Requerimientos y quién hizo el trabajo

const persona = { id: 1, legajo: '1', nombre: 'Ana', apellido: 'Ejemplo' };
const costo = (extra: Partial<CostoSolicitud> = {}): CostoSolicitud => ({ comprobantes: [], total: 0, por_revisar: 0, ...extra });
const solicitud = (extra: Partial<SolicitudCompraItem> = {}): SolicitudCompraItem => ({
  id: 12,
  intervencion_id: 57,
  estado_envio: 'ENVIADO',
  intentos: 1,
  enviado_en: '2026-12-30T13:00:00.000Z',
  destino: 'compras@ejemplo.com',
  observacion: null,
  renglones: 5,
  cancelada: false,
  puede_reenviar: true,
  creado_por: { id: 1, nombre: 'Ana', apellido: 'Ejemplo' },
  creado_en: '2026-12-30T13:00:00.000Z',
  costo: costo(),
  ...extra,
});
const factura = { id: 1, tipo: 'FC' as const, letra: 'A', punto_venta: 3, numero: 1542, al_stock: false, importe: 12500 };

describe('FE-250: los filtros de Requerimientos, en la dirección (CO6, 1.2)', () => {
  it('la dirección vieja de "Pedidos" abre "Falta que llegue"', () => {
    const f = leerFiltrosRequerimientos(new URLSearchParams('vista=pedidos&cerrados=1'));
    assert.deepEqual(f, { filtro: 'FALTA_LLEGAR', buscar: '', pagina: 1, abierto: null });
    assert.equal(escribirFiltrosRequerimientos(f).toString(), 'vista=pedidos');
  });

  it('ida y vuelta, y un valor inválido vuelve al de siempre', () => {
    const f = { filtro: 'ATRASADOS' as const, buscar: 'rulemán', pagina: 3, abierto: 12 };
    assert.deepEqual(leerFiltrosRequerimientos(escribirFiltrosRequerimientos(f)), f);
    const roto = leerFiltrosRequerimientos(new URLSearchParams('filtro=OTRO&pagina=-1&req=abc'));
    assert.deepEqual(roto, { filtro: 'FALTA_LLEGAR', buscar: '', pagina: 1, abierto: null });
  });

  it('los parámetros de la API y el enlace a uno', () => {
    assert.deepEqual(paramsRequerimientos({ filtro: 'TODOS', buscar: ' PIN-01 ', pagina: 2, abierto: null }, 20), {
      filtro: 'TODOS',
      limit: 20,
      offset: 20,
      q: 'PIN-01',
    });
    assert.equal(leerFiltrosRequerimientos(new URLSearchParams(rutaRequerimiento(12).split('?')[1])).abierto, 12);
  });

  it('el listado vacío dice qué no hay', () => {
    assert.equal(textoSinRequerimientos({ filtro: 'FALTA_LLEGAR', buscar: '' }), 'No falta que llegue nada.');
    assert.equal(textoSinRequerimientos({ filtro: 'FALTA_LLEGAR', buscar: 'x' }), 'No hay requerimientos con esa búsqueda.');
  });
});

describe('FE-251: los dos estados de una fila (CO6, 1.1; D-050)', () => {
  it('lo que se pidió', () => {
    assert.equal(estadoMaterial({ estado: 'ESPERANDO', recibidos: 0, total: 2 }).texto, 'Esperando');
    assert.equal(estadoMaterial({ estado: 'PARTE', recibidos: 2, total: 5 }).texto, 'Llegó una parte (2 de 5)');
    assert.equal(estadoMaterial({ estado: 'COMPLETO', recibidos: 5, total: 5 }).texto, 'Completo');
    assert.equal(estadoMaterial({ estado: 'CANCELADO', recibidos: 0, total: 0 }).texto, 'Cancelado');
  });

  it('la factura: no llegó, llegó con su importe, sin permiso para verlo y por revisar', () => {
    assert.equal(estadoFactura({ solicitud: solicitud() })?.texto, 'Todavía no llegó');
    const llego = estadoFactura({ solicitud: solicitud({ costo: costo({ comprobantes: [factura], total: 12500, por_revisar: 1 }) }) });
    assert.deepEqual(llego, { texto: 'Llegó', color: 'green', importe: formatMoneda(12500), porRevisar: '1 por revisar' });
    const sinPermiso = estadoFactura({ solicitud: solicitud({ costo: costo({ comprobantes: [{ ...factura, importe: null }], total: null }) }) });
    assert.equal(sinPermiso?.importe, null);
    assert.equal(estadoFactura({ solicitud: solicitud({ costo: costo({ por_revisar: 2 }) }) })?.texto, 'Por revisar');
  });

  it('no se espera ninguna si no salió, se canceló o es un pedido de antes', () => {
    assert.equal(estadoFactura({ solicitud: solicitud({ estado_envio: 'ERROR', enviado_en: null }) }), null);
    assert.equal(estadoFactura({ solicitud: solicitud({ cancelada: true }) }), null);
    assert.equal(estadoFactura({ solicitud: null }), null);
  });
});

describe('FE-252: qué se pidió y lo que falta enviar (CO6, 1.1 y 1.4)', () => {
  const primeros: RequerimientoItem['primeros'] = [
    { tipo: 'MATERIAL', descripcion: 'Rulemán 6204', cantidad: 4, unidad: 'unidad' },
    { tipo: 'SERVICIO', descripcion: 'Rebobinado', cantidad: 1, unidad: null },
  ];
  it('los primeros dos renglones y "y 3 más"', () => {
    assert.deepEqual(primeros.map(textoRenglon), ['Rulemán 6204 × 4 unidad', 'Rebobinado']);
    assert.equal(textoMasRenglones({ renglones: 5, primeros }), 'y 3 más');
    assert.equal(textoMasRenglones({ renglones: 2, primeros }), null);
  });
  it('"3 pedidos sin enviar", sumando las intervenciones', () => {
    assert.equal(textoSinEnviar([{ pedidos: 2 }, { pedidos: 1 }]), '3 pedidos sin enviar');
    assert.equal(textoSinEnviar([{ pedidos: 1 }]), '1 pedido sin enviar');
    assert.equal(textoSinEnviar([]), null);
  });
});

describe('FE-253: los textos de un servicio (CO6, 4.1)', () => {
  it('de a uno no lleva cantidad, y es "Para hoy"', () => {
    const servicio = { tipo: 'SERVICIO' as const, repuesto: null, descripcion: 'Rebobinado' };
    assert.equal(tituloPedido({ ...servicio, cantidad: 1 }, formatCantidad), 'Rebobinado (servicio)');
    assert.equal(tituloPedido({ ...servicio, cantidad: 2 }, formatCantidad), 'Rebobinado × 2 (servicio)');
    const hoy = { estado: 'PEDIDO', esperado_para: '2026-12-30' };
    assert.equal(infoPedido({ ...hoy, tipo: 'SERVICIO' }, '2026-12-30').plazo, 'Para hoy');
    assert.equal(infoPedido({ ...hoy, tipo: 'MATERIAL' }, '2026-12-30').plazo, 'Llega hoy');
  });

  it('el requerimiento se nombra por lo que tiene', () => {
    assert.equal(nombreRequerimiento(['MATERIAL']), 'requerimiento de materiales');
    assert.equal(nombreRequerimiento(['SERVICIO', 'SERVICIO']), 'requerimiento de servicio');
    assert.equal(nombreRequerimiento(['SERVICIO', 'MATERIAL']), 'requerimiento de materiales y servicios');
    assert.equal(observacionEsperaSolicitud({ id: 375, renglones: 1 }, ['SERVICIO']), 'Esperando: requerimiento de servicio N.º 375 (1 renglón)');
  });

  it('el historial dice "Esperando un servicio" si era lo único que faltaba', () => {
    const espera: HistorialEstado = {
      id: 1,
      estado_anterior: 'EN_PROCESO',
      estado_nuevo: 'EN_ESPERA_REPUESTOS',
      observacion: null,
      cambiado_en: '2026-12-30T13:00:00.000Z',
      fecha_efectiva: null,
      cambiado_por: persona,
    };
    assert.equal(eventosHistorial({ historial_estados: [{ ...espera, espera: 'SERVICIO' }] })[0].titulo, 'Esperando un servicio');
    assert.notEqual(eventosHistorial({ historial_estados: [espera] })[0].titulo, 'Esperando un servicio');
  });

  it('con el circuito, lo que frena el cierre son renglones', () => {
    const p = { estado: 'PENDIENTE', cantidad: 2, descripcion: 'Correa', repuesto: null };
    assert.deepEqual(bloqueoPedidosAbiertos([p], true), { titulo: 'Hay 1 renglón sin recibir', pedidos: ['Correa · 2 · Sin enviar'] });
    assert.equal(bloqueoPedidosAbiertos([p, p], true)?.titulo, 'Hay 2 renglones sin recibir');
  });
});

describe('FE-254: quién hizo el trabajo sale de lo cargado (CO6, 4.2; D-053)', () => {
  const servicio = { tipo: 'SERVICIO' as const, estado: 'RECIBIDO' as const, solicitud: null };
  const base = { circuito: true, pedidos: [], vinoAlguien: false, horasPropias: false };

  it('se pregunta por la gente de la empresa si trabajó alguien de afuera', () => {
    assert.equal(preguntaTrabajoPropio(base), false);
    assert.equal(preguntaTrabajoPropio({ ...base, vinoAlguien: true }), true);
    assert.equal(preguntaTrabajoPropio({ ...base, pedidos: [servicio] }), true);
    const enviado = { ...servicio, estado: 'PEDIDO' as const, solicitud: { id: 12, estado_envio: 'ENVIADO' as const, enviado_en: null } };
    assert.equal(preguntaTrabajoPropio({ ...base, pedidos: [enviado] }), true, 'Enviado y sin marcar también cuenta');
    assert.equal(preguntaTrabajoPropio({ ...base, pedidos: [{ ...enviado, estado: 'CANCELADO' }] }), false);
  });

  it('con horas de la empresa ya se sabe, y con el circuito apagado se pregunta de otra forma', () => {
    assert.equal(preguntaTrabajoPropio({ ...base, pedidos: [servicio], horasPropias: true }), false);
    assert.equal(preguntaTrabajoPropio({ ...base, pedidos: [servicio], circuito: false }), false);
  });

  it('las tres se llaman igual en todos lados', () => {
    assert.equal(textoEjecucion('INTERNA'), 'Personal propio');
    assert.equal(textoEjecucion('EXTERNA'), 'Servicio externo');
    assert.equal(textoEjecucion('MIXTA'), 'Personal propio y externo');
    assert.equal(filaTiempos({ ejecucion: 'MIXTA', cantidad: 2 }, 'ejecucion').grupo, 'Personal propio y externo');
  });

  it('el historial dice el cambio con su motivo, y lo que se corrigió de un servicio', () => {
    const item: AuditoriaItem = {
      id: 1,
      tipo_evento: 'OTRO',
      campo_modificado: 'ejecucion',
      valor_anterior: 'INTERNA',
      valor_nuevo: 'MIXTA',
      motivo: 'Faltaba cargarlo',
      creado_en: '2026-12-30T13:00:00.000Z',
      realizado_por: persona,
      responsable_anterior: null,
      responsable_nuevo: null,
    };
    assert.equal(
      eventosHistorial({ auditoria: [item] })[0].detalle,
      'Antes: Personal propio. Ahora: Personal propio y externo. Motivo: Faltaba cargarlo'
    );
    const [servicios] = eventosHistorial({ auditoria: [{ ...item, campo_modificado: 'servicios', valor_nuevo: 'Se corrigió "Rebobinado".' }] });
    assert.equal(servicios.titulo, 'Corrección de servicios');
    assert.equal(servicios.detalle, 'Se corrigió "Rebobinado". Motivo: Faltaba cargarlo');
  });

  it('el filtro "¿Quién lo hizo?", solo en las cerradas', () => {
    const f = leerFiltros(new URLSearchParams('vista=cerradas&ejecucion=EXTERNA'), ['abiertas', 'cerradas']);
    assert.equal(f.ejecucion, 'EXTERNA');
    assert.equal(paramsListado(f, 25).ejecucion, 'EXTERNA');
    assert.equal(escribirFiltros(f).get('ejecucion'), 'EXTERNA');
    assert.equal(hayFiltros(f), true);
    assert.equal('ejecucion' in leerFiltros(new URLSearchParams('ejecucion=EXTERNA'), ['abiertas', 'cerradas']), false);
    assert.equal('ejecucion' in leerFiltros(new URLSearchParams('vista=cerradas&ejecucion=MIXTA'), ['abiertas', 'cerradas']), false);
  });
});

describe('FE-255: corregir un servicio manda solo lo que cambió (CO6, 4)', () => {
  const proveedores = [{ id: 7, nombre: 'Electricidad Ejemplo' }];
  const p = {
    proveedor: null,
    recibido_en: '2026-12-28T15:00:00.000Z',
    realizacion: { por: { id: null, nombre: 'Rodríguez' }, horas: 5 },
  } as unknown as Parameters<typeof cuerpoCorreccion>[0];
  const todo = { realizacion: true, horas: true };
  const b = borradorCorreccion(p);

  it('sin cambios, nada', () => {
    assert.deepEqual(b, { quien: 'Rodríguez', fecha: '2026-12-28', horas: 5 });
    assert.equal(cuerpoCorreccion(p, b, proveedores, todo), null);
  });

  it('quién vino, la fecha y las horas, cada uno por su lado', () => {
    assert.deepEqual(cuerpoCorreccion(p, { ...b, quien: 'electricidad ejemplo' }, proveedores, todo), { realizado_por_id: 7 });
    assert.deepEqual(cuerpoCorreccion(p, { ...b, quien: 'Otro' }, proveedores, todo), { realizado_por_nombre: 'Otro' });
    assert.deepEqual(cuerpoCorreccion(p, { ...b, fecha: '2026-12-27' }, proveedores, todo), { fecha: '2026-12-27' });
    assert.deepEqual(cuerpoCorreccion(p, { ...b, horas: 3 }, proveedores, todo), { horas: 3 });
    assert.deepEqual(cuerpoCorreccion(p, { ...b, horas: '' }, proveedores, todo), { horas: null });
  });

  it('sin el permiso de los costos, las horas no van', () => {
    assert.equal(cuerpoCorreccion(p, { ...b, horas: 3 }, proveedores, { realizacion: true, horas: false }), null);
  });
});
