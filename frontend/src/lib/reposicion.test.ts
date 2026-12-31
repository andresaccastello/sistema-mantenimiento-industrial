import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AsignacionCosto, PreventivoReposicion, RenglonComprobanteCosto, ReposicionItem } from '../api/tipos';
import { cuerpoDecision, decisionInicial, resumenAsignaciones, sinRepuesto, textoEstadoRenglon } from './costosRecibidos';
import {
  casoRecepcion,
  cuerpoRecepcionStock,
  cuerpoRequerimientoStock,
  erroresParaPedir,
  escribirFiltrosReposicion,
  faltaRecibir,
  filtrarReposicion,
  leerFiltrosReposicion,
  marcaReposicion,
  renglonInicial,
  textoMinimo,
  textoPedirMarcado,
  textoPlanesSinFecha,
  textoPreventivo,
  textoRecibido,
  textoSinReposicion,
} from './reposicion';
import { vistaRepuestos, vistaRepuestosVisible } from './repuestos';
import {
  escribirFiltrosRequerimientos,
  estadoMaterial,
  leerFiltrosRequerimientos,
  paramsRequerimientos,
  textoSinRequerimientos,
} from './requerimientos';
import { pideMotivoDelRepuesto, rutaApiPedido, rutaApiSolicitud } from './solicitudesCompra';

// Etapa CO7 (D-054): la reposición y los requerimientos para stock

const fila = (id: number, nombre: string, extra: Partial<ReposicionItem> = {}): ReposicionItem => ({
  repuesto: { id, codigo: `R-${id}`, nombre, unidad: 'unidad' },
  proveedor: null,
  hay: 10,
  minimo: 5,
  ya_pedido: 0,
  preventivos: 0,
  va_a_quedar: 10,
  pedir: 0,
  bajo_minimo: false,
  justo_en_minimo: false,
  quedan_justos: false,
  planes_sin_fecha: 0,
  detalle: { pedidos: [], preventivos: [] },
  ...extra,
});

describe('FE-256: la pestaña y sus filtros, en la dirección', () => {
  it('es una vista más, con el circuito o sin él', () => {
    assert.equal(vistaRepuestos('reposicion'), 'reposicion');
    assert.equal(vistaRepuestosVisible('reposicion', false), 'reposicion');
  });
  it('abre en "Hay que pedir" a 30 días, y no escribe lo que es por omisión', () => {
    const inicio = leerFiltrosReposicion(new URLSearchParams('vista=reposicion&filtro=OTRO&dias=45'));
    assert.deepEqual(inicio, { filtro: 'PEDIR', dias: 30, buscar: '' });
    assert.equal(escribirFiltrosReposicion(inicio).toString(), 'vista=reposicion');
    const otros = { filtro: 'JUSTOS', dias: 90, buscar: 'correa' } as const;
    assert.deepEqual(leerFiltrosReposicion(escribirFiltrosReposicion(otros)), otros);
  });
});

describe('FE-257: cada filtro y la búsqueda', () => {
  const lista = [
    fila(1, 'Rulemán', { pedir: 3, bajo_minimo: true, proveedor: { id: 9, nombre: 'Rodamientos Ejemplo' } }),
    fila(2, 'Correa', { justo_en_minimo: true }),
    fila(3, 'Retén', { pedir: 2, quedan_justos: true }),
    fila(4, 'Filtro'),
  ];
  const ids = (filtro: 'PEDIR' | 'BAJO' | 'JUSTOS' | 'TODOS', buscar = '') => filtrarReposicion(lista, { filtro, buscar }).map((r) => r.repuesto.id);
  it('lo que está justo en el mínimo aparece solo en "Todos"', () => {
    assert.deepEqual([ids('PEDIR'), ids('BAJO'), ids('JUSTOS'), ids('TODOS')], [[1, 3], [1], [3], [1, 2, 3, 4]]);
  });
  it('busca sin acentos por nombre, código o proveedor', () => {
    assert.deepEqual([ids('TODOS', 'ruleman'), ids('TODOS', 'r-4'), ids('TODOS', 'RODAMIENTOS')], [[1], [4], [1]]);
  });
  it('dice por qué no hay filas', () => {
    const vacio = (filtro: 'PEDIR' | 'BAJO' | 'JUSTOS', buscar = '') => textoSinReposicion({ filtro, buscar, dias: 60 });
    assert.equal(vacio('PEDIR'), 'No hay que pedir nada.');
    assert.equal(vacio('BAJO'), 'Ningún repuesto está bajo el mínimo.');
    assert.equal(vacio('JUSTOS'), 'Los preventivos de los próximos 60 días no dejan ningún repuesto bajo el mínimo.');
    assert.equal(vacio('PEDIR', 'x'), 'Ningún repuesto con esa búsqueda.');
  });
});

describe('FE-258: la marca de la fila y de dónde sale cada número', () => {
  it('una sola marca, la que más importa', () => {
    const marca = (extra: Partial<ReposicionItem>) => marcaReposicion(fila(1, 'x', extra))?.texto ?? null;
    assert.equal(marca({ bajo_minimo: true, quedan_justos: true }), 'Bajo el mínimo');
    assert.equal(marca({ justo_en_minimo: true }), 'Justo en el mínimo');
    assert.equal(marca({ justo_en_minimo: true, quedan_justos: true }), 'Queda justo por los preventivos');
    assert.equal(marca({ minimo: null, quedan_justos: true }), 'No alcanza para los preventivos');
    assert.equal(marca({}), null);
    assert.deepEqual([textoMinimo(null), textoMinimo(0), textoMinimo(2.5)], ['Sin mínimo', '0', '2,5']);
  });
  it('cada preventivo, con su enlace si se puede ver', () => {
    const p = (extra: Partial<PreventivoReposicion>): PreventivoReposicion => ({
      tipo: 'PROYECTADA', fecha: '2027-01-05', estimada: false, cantidad: 2, previsto: null, pedido: null, intervencion_id: null,
      plan: { id: 4, nombre: 'Mensual' }, maquina: { id: 1, codigo: 'M-01', nombre: 'Prensa' }, ...extra,
    });
    assert.deepEqual(textoPreventivo(p({})), { enlace: { a: '/preventivos/planes/4', texto: 'Mensual' }, texto: ' · M-01 · Prensa · 05/01/2027' });
    assert.equal(textoPreventivo(p({ estimada: true })).texto, ' · M-01 · Prensa · fecha estimada, 05/01/2027');
    assert.equal(textoPreventivo(p({ tipo: 'VENCIDA' })).texto, ' · M-01 · Prensa · vencido el 05/01/2027');
    assert.equal(textoPreventivo(p({ tipo: 'VENCIDA', fecha: null })).texto, ' · M-01 · Prensa · vencido por uso');
    assert.deepEqual(textoPreventivo(p({ plan: null, maquina: null })), { enlace: null, texto: 'Un plan de otro sector · 05/01/2027' });
    const abierta = { tipo: 'ABIERTA', fecha: null, plan: null, previsto: 5, pedido: 3 } as const;
    assert.deepEqual(textoPreventivo(p({ ...abierta, intervencion_id: 57 })), {
      enlace: { a: '/intervenciones/57', texto: 'Intervención N.º 57' },
      texto: ' · M-01 · Prensa (previsto 5, ya pedido para ella 3)',
    });
    assert.equal(textoPreventivo(p({ ...abierta, pedido: 0, maquina: null })).texto, 'Una intervención abierta de otro sector');
  });
  it('avisa de los planes por uso sin fecha', () => {
    assert.equal(textoPlanesSinFecha(0), null);
    assert.match(textoPlanesSinFecha(1)!, /^Hay 1 plan por uso .* no está sumado\.$/);
    assert.match(textoPlanesSinFecha(2)!, /^Hay 2 planes por uso .* no están sumados\.$/);
  });
});

describe('FE-259: pedir lo marcado', () => {
  it('propone la cantidad y el proveedor; sin sugerencia, la cantidad queda vacía', () => {
    assert.deepEqual(renglonInicial(fila(1, 'a', { pedir: 3, proveedor: { id: 9, nombre: 'P' } })), { repuestoId: 1, cantidad: 3, proveedorId: 9 });
    const vacio = renglonInicial(fila(2, 'b'));
    assert.deepEqual(vacio, { repuestoId: 2, cantidad: '', proveedorId: null });
    assert.deepEqual([...erroresParaPedir([vacio]).keys()], [2]);
  });
  it('arma un solo cuerpo, con la coma decimal', () => {
    const renglones = [{ repuestoId: 1, cantidad: '2,5', proveedorId: 9 }, { repuestoId: 2, cantidad: 4, proveedorId: null }];
    assert.equal(erroresParaPedir(renglones).size, 0);
    assert.deepEqual(cuerpoRequerimientoStock(renglones, '  Urgente '), {
      renglones: [{ repuesto_id: 1, cantidad: 2.5, proveedor_id: 9 }, { repuesto_id: 2, cantidad: 4, proveedor_id: null }],
      observacion: 'Urgente',
    });
    assert.ok(!('observacion' in cuerpoRequerimientoStock(renglones, ' ')));
    assert.deepEqual([textoPedirMarcado(0), textoPedirMarcado(2)], ['Pedir lo marcado', 'Pedir lo marcado (2)']);
  });
});

describe('FE-260: recibir todo, una parte o de más', () => {
  const pedido = (recibida: number, resto_no_viene = false) => ({ cantidad: 10, recepcion: { recibida, resto_no_viene } });
  it('cuánto falta y qué se dice', () => {
    assert.deepEqual([faltaRecibir({ cantidad: 10 }), faltaRecibir(pedido(4)), faltaRecibir({ cantidad: 0.3, recepcion: { recibida: 0.1, resto_no_viene: false } })], [10, 6, 0.2]);
    assert.deepEqual([textoRecibido(pedido(0)), textoRecibido(pedido(10))], [null, null]);
    assert.equal(textoRecibido(pedido(4)), 'Llegaron 4 de 10');
    assert.equal(textoRecibido(pedido(1, true)), 'Llegó 1 de 10: el resto no viene');
  });
  it('manda el resto solo si llegó menos, y la confirmación solo si llegó más', () => {
    assert.deepEqual([casoRecepcion(6, 6), casoRecepcion('2,5', 6), casoRecepcion(7, 6), casoRecepcion('', 6)], ['JUSTO', 'MENOS', 'MAS', null]);
    const cuerpo = (cantidad: number) => cuerpoRecepcionStock({ cantidad, resto: 'NO_VIENE' }, 6);
    assert.deepEqual([cuerpo(6), cuerpo(2), cuerpo(7)], [{ cantidad: 6 }, { cantidad: 2, resto: 'NO_VIENE' }, { cantidad: 7, confirmar_de_mas: true }]);
  });
});

describe('FE-261: un requerimiento para stock en la pantalla de Requerimientos', () => {
  it('tiene su filtro', () => {
    const f = leerFiltrosRequerimientos(new URLSearchParams('vista=pedidos&stock=1'));
    assert.equal(f.paraStock, true);
    assert.equal(escribirFiltrosRequerimientos(f).toString(), 'vista=pedidos&stock=1');
    assert.equal(paramsRequerimientos(f, 20).para_stock, 'true');
    assert.ok(!('para_stock' in paramsRequerimientos(leerFiltrosRequerimientos(new URLSearchParams()), 20)));
    assert.equal(textoSinRequerimientos({ ...f, filtro: 'TODOS' }), 'Todavía no hay requerimientos para stock.');
  });
  it('usa las rutas sin intervención', () => {
    assert.equal(rutaApiSolicitud({ id: 400, intervencion_id: null }), '/api/requerimientos/400');
    assert.equal(rutaApiSolicitud({ id: 12, intervencion_id: 57 }), '/api/intervenciones/57/solicitudes/12');
    const solicitud = { id: 400 } as Parameters<typeof rutaApiPedido>[0]['solicitud'];
    assert.equal(rutaApiPedido({ id: 9, intervencion_id: null, solicitud }), '/api/requerimientos/400/pedidos/9');
    assert.equal(rutaApiPedido({ id: 9, intervencion_id: 57, solicitud }), '/api/intervenciones/57/pedidos/9');
  });
  it('con una parte de su único renglón no dice "0 de 1"', () => {
    assert.equal(estadoMaterial({ estado: 'PARTE', recibidos: 0, total: 1 }).texto, 'Llegó una parte');
    assert.equal(estadoMaterial({ estado: 'PARTE', recibidos: 2, total: 5 }).texto, 'Llegó una parte (2 de 5)');
  });
});

describe('FE-262: la factura de un requerimiento para stock', () => {
  const asignacion = (extra: Partial<AsignacionCosto> = {}): AsignacionCosto => ({
    estado: 'STOCK', motivo_pendiente: null, intervencion: null, repuesto: null, tipo_gasto: 'REPUESTOS', manual: false, motivo: null,
    usuario: null, actualizado_en: '2026-12-30T00:00:00.000Z', ...extra,
  });
  const falta = asignacion({ falta_repuesto: true });
  it('dice qué falta', () => {
    assert.equal(textoEstadoRenglon(asignacion()), 'Al stock');
    assert.equal(textoEstadoRenglon(falta), 'Al stock, falta decir qué repuesto es');
    const no = asignacion({
      estado: 'PENDIENTE', motivo_pendiente: 'NO_COINCIDE', no_coincide: { intervencion: 57, requerimiento: 400, intervencion_requerimiento: null },
    });
    assert.equal(textoEstadoRenglon(no), 'Por revisar: dice N.º 57, pero el requerimiento 400 es para stock');
  });
  it('no suma en lo que está por revisar', () => {
    const renglones: Pick<RenglonComprobanteCosto, 'asignacion'>[] = [{ asignacion: falta }, { asignacion: asignacion() }];
    assert.deepEqual([resumenAsignaciones(renglones).porRevisar, sinRepuesto(renglones)], [0, 1]);
  });
  it('en "Revisar" pide el repuesto, salvo en un flete', () => {
    const b = decisionInicial({ asignacion: falta, intervencion_id: null });
    assert.equal(b.decision, 'STOCK');
    assert.equal(cuerpoDecision(b), null);
    assert.deepEqual(cuerpoDecision({ ...b, repuestoId: 3 }), { decision: 'STOCK', tipo_gasto: 'REPUESTOS', repuesto_id: 3, guardar_codigo: true });
    assert.deepEqual(cuerpoDecision({ ...b, repuestoId: 3, tipoGasto: 'TRANSPORTE' }), { decision: 'STOCK', tipo_gasto: 'TRANSPORTE', repuesto_id: null });
    // Al stock por una intervención: sigue abriendo como siempre
    assert.equal(decisionInicial({ asignacion: asignacion({ intervencion: { id: 57, eliminada: false } }), intervencion_id: 57 }).decision, 'ASIGNAR');
  });
});

describe('FE-263: usar un repuesto que lleva stock no pide el motivo', () => {
  it('sale del depósito; en los que no llevan stock sigue igual', () => {
    assert.equal(pideMotivoDelRepuesto(true, { lleva_stock: true }), false);
    assert.equal(pideMotivoDelRepuesto(true, { lleva_stock: false }), true);
    assert.equal(pideMotivoDelRepuesto(true, undefined), false, 'Todavía no se eligió');
    assert.equal(pideMotivoDelRepuesto(false, { lleva_stock: false }), false, 'Finalizada, o con el circuito apagado');
  });
});
