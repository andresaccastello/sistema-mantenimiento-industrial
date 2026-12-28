import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { BorradorSolicitud, PedidoBorrador, PrevistoBorrador } from '../api/tipos';
import { formatCantidad } from './formato';
import { filtrarRepuestos } from './repuestos';
import {
  AVISO_CANCELAR_SOLICITADO,
  MOTIVOS_SIN_PEDIDO,
  accionReenvio,
  claveRenglon,
  errorMotivoSinPedido,
  pideMotivoSinPedido,
  proximoCambioReenvio,
  textoMotivoSinPedido,
  cuerpoSolicitud,
  marcaSolicitudPedido,
  nombreArchivoSolicitud,
  observacionEsperaSolicitud,
  pedidoYaSolicitado,
  previstoInvalido,
  renglonesMarcados,
  renglonesSinCodigo,
  textoBotonEnviar,
  textoEnvioSolicitud,
  textoReenvio,
  textoRenglones,
  textoSinCodigo,
  textoSolicitudEnviada,
  tituloPedido,
  type PrevistoEditado,
} from './solicitudesCompra';

function pedido(id: number, codigoExterno: string | null, extra: Partial<PedidoBorrador> = {}): PedidoBorrador {
  return {
    id,
    intervencion_id: 57,
    tipo: 'MATERIAL',
    repuesto: { id: 100 + id, codigo: `R-${id}`, nombre: `Repuesto ${id}`, unidad: 'unidad', lleva_stock: false },
    descripcion: null,
    cantidad: 2,
    proveedor: null,
    estado: 'PENDIENTE',
    pedido_en: null,
    esperado_para: null,
    recibido_en: null,
    observacion: null,
    motivo_cancelacion: null,
    ingreso_stock: false,
    costo_unitario: null,
    comprobante: null,
    consumo_id: null,
    solicitud: null,
    creado_por: null,
    creado_en: '2026-12-24T12:00:00.000Z',
    actualizado_en: '2026-12-24T12:00:00.000Z',
    codigo_externo: codigoExterno,
    ...extra,
  };
}

function previsto(repuestoId: number, codigoExterno: string | null, cantidad: number, proveedorId: number | null): PrevistoBorrador {
  return {
    repuesto: { id: repuestoId, codigo: null, codigo_externo: codigoExterno, nombre: `Previsto ${repuestoId}`, unidad: 'unidad', lleva_stock: true },
    cantidad,
    proveedor: proveedorId === null ? null : { id: proveedorId, nombre: `Proveedor ${proveedorId}` },
  };
}

describe('FE-214: la marca de un pedido con compras (CO1, 4.3)', () => {
  it('Sin enviar solo si está pendiente y habilitado; con solicitud, el número y el envío', () => {
    assert.deepEqual(marcaSolicitudPedido({ estado: 'PENDIENTE', solicitud: null }, true), { texto: 'Sin enviar', color: 'gray' });
    assert.equal(marcaSolicitudPedido({ estado: 'PENDIENTE', solicitud: null }, false), null, 'Apagado, como hoy');
    assert.equal(marcaSolicitudPedido({ estado: 'PEDIDO', solicitud: null }, true), null, 'Pedido a mano, sin marca');
    assert.deepEqual(
      marcaSolicitudPedido({ estado: 'PEDIDO', solicitud: { id: 12, estado_envio: 'ENVIADO', enviado_en: '2026-12-24T12:00:00.000Z' } }, true),
      { texto: 'Requerimiento N.º 12 · enviado', color: 'teal' }
    );
    assert.equal(
      marcaSolicitudPedido({ estado: 'PEDIDO', solicitud: { id: 12, estado_envio: 'PENDIENTE', enviado_en: null } }, true)?.texto,
      'Requerimiento N.º 12 · sin salir'
    );
    assert.deepEqual(
      marcaSolicitudPedido({ estado: 'RECIBIDO', solicitud: { id: 3, estado_envio: 'ERROR', enviado_en: null } }, false),
      { texto: 'Requerimiento N.º 3 · no se pudo mandar', color: 'red' },
      'Lo ya mandado se sigue viendo aunque se apague'
    );
  });

  it('el título: catálogo con unidad, texto libre sin unidad, y el servicio lo dice', () => {
    const base = { repuesto: null, descripcion: 'Rebobinado de motor', cantidad: 1 };
    assert.equal(tituloPedido({ ...base, tipo: 'SERVICIO' }, formatCantidad), 'Rebobinado de motor × 1 (servicio)');
    assert.equal(tituloPedido({ ...base, tipo: 'MATERIAL', cantidad: 2.5 }, formatCantidad), 'Rebobinado de motor × 2,5');
    assert.equal(
      tituloPedido(
        { tipo: 'MATERIAL', repuesto: { id: 1, codigo: null, nombre: 'Rulemán 6204', unidad: 'unidad', lleva_stock: true }, descripcion: null, cantidad: 4 },
        formatCantidad
      ),
      'Rulemán 6204 × 4 unidad'
    );
  });
});

describe('FE-215: el envío de una solicitud en la lista (CO1, 4.3)', () => {
  it('enviada, pendiente que se reintenta, error en rojo y cancelada', () => {
    const enviada = textoEnvioSolicitud({ estado_envio: 'ENVIADO', enviado_en: '2026-12-24T12:00:00.000Z', cancelada: false });
    assert.ok(enviada.texto.startsWith('Enviado el '), enviada.texto);
    assert.equal(enviada.resaltado, false);
    assert.deepEqual(textoEnvioSolicitud({ estado_envio: 'PENDIENTE', enviado_en: null, cancelada: false }), {
      texto: 'Todavía no salió; se reintenta solo', color: 'dimmed', resaltado: false,
    });
    assert.deepEqual(textoEnvioSolicitud({ estado_envio: 'ERROR', enviado_en: null, cancelada: false }), {
      texto: 'No se pudo mandar', color: 'red', resaltado: true,
    });
    assert.equal(
      textoEnvioSolicitud({ estado_envio: 'ERROR', enviado_en: null, cancelada: true }).texto,
      'No se mandó: se canceló antes de salir'
    );
  });

  it('renglones, archivo y avisos del envío y del reenvío', () => {
    assert.equal(textoRenglones(1), '1 renglón');
    assert.equal(textoRenglones(3), '3 renglones');
    assert.equal(nombreArchivoSolicitud(12), 'requerimiento-12.csv');
    assert.equal(textoSolicitudEnviada({ id: 12, enviado_ahora: true }).color, 'green');
    assert.match(textoSolicitudEnviada({ id: 12, enviado_ahora: false }).texto, /se reintenta solo/);
    assert.equal(textoReenvio({ id: 12, enviado_ahora: true, estado_envio: 'ENVIADO' }).texto, 'Requerimiento N.º 12 reenviado.');
    assert.equal(textoReenvio({ id: 12, enviado_ahora: false, estado_envio: 'ENVIADO' }).color, 'red');
  });
});

describe('FE-216: los renglones del diálogo "Pedir a compras" (CO1, 4.4)', () => {
  const borrador: BorradorSolicitud = {
    pedidos: [pedido(1, '000123'), pedido(2, null)],
    previstos: [previsto(7, null, 4, 3), previsto(8, 'X-8', 1, null)],
  };

  it('todos marcados de entrada; un pedido nuevo aparece marcado', () => {
    const todos = renglonesMarcados(borrador, new Set());
    assert.deepEqual(todos.pedidos.map((p) => p.id), [1, 2]);
    assert.deepEqual(todos.previstos.map((p) => p.repuesto.id), [7, 8]);
    const conNuevo = renglonesMarcados({ ...borrador, pedidos: [...borrador.pedidos, pedido(3, null)] }, new Set([claveRenglon('pedido', 2)]));
    assert.deepEqual(conNuevo.pedidos.map((p) => p.id), [1, 3]);
    assert.deepEqual(renglonesMarcados(null, new Set()), { pedidos: [], previstos: [] });
  });

  it('el aviso de los que no tienen código, que no frena', () => {
    const todos = renglonesMarcados(borrador, new Set());
    assert.equal(renglonesSinCodigo(todos), 2);
    assert.equal(
      textoSinCodigo(2),
      '2 renglones no tienen código del sistema contable: administración los va a tener que elegir a mano'
    );
    assert.equal(textoSinCodigo(1), '1 renglón no tiene código del sistema contable: administración lo va a tener que elegir a mano');
    assert.equal(textoSinCodigo(0), null);
    const sinPedido2 = renglonesMarcados(borrador, new Set([claveRenglon('pedido', 2), claveRenglon('previsto', 7)]));
    assert.equal(renglonesSinCodigo(sinPedido2), 0);
    assert.equal(textoBotonEnviar(3), 'Enviar requerimiento (3)');
  });

  it('el cuerpo: los pedidos marcados, los previstos con lo editado y la observación', () => {
    const marcados = renglonesMarcados(borrador, new Set([claveRenglon('pedido', 1)]));
    const editados = new Map<number, PrevistoEditado>([[7, { cantidad: 6, proveedorId: null }]]);
    assert.deepEqual(cuerpoSolicitud(marcados, editados, '  Urgente  '), {
      pedido_ids: [2],
      previstos: [
        { repuesto_id: 7, cantidad: 6, proveedor_id: null },
        { repuesto_id: 8, cantidad: 1, proveedor_id: null },
      ],
      observacion: 'Urgente',
    });
    assert.equal(cuerpoSolicitud(marcados, new Map(), '   ').observacion, null);
    assert.equal(cuerpoSolicitud(marcados, new Map(), '').previstos[0].proveedor_id, 3, 'Sin editar, el del borrador');
  });

  it('un previsto con cantidad vacía o en cero no se manda', () => {
    const marcados = renglonesMarcados(borrador, new Set());
    assert.equal(previstoInvalido(marcados, new Map()), null);
    assert.equal(previstoInvalido(marcados, new Map([[8, { cantidad: '', proveedorId: null }]])), 8);
    assert.equal(previstoInvalido(marcados, new Map([[7, { cantidad: 0, proveedorId: 3 }]])), 7);
  });
});

describe('FE-217: la espera después de enviar y lo ya enviado (CO1, 1.7, 1.8 y 4.5)', () => {
  it('la observación de la espera, una por solicitud', () => {
    assert.equal(observacionEsperaSolicitud({ id: 12, renglones: 3 }), 'Esperando: requerimiento de materiales N.º 12 (3 renglones)');
  });

  it('un pedido solicitado y el aviso de cancelarlo', () => {
    assert.equal(pedidoYaSolicitado({ solicitud: null }), false);
    assert.equal(pedidoYaSolicitado(null), false);
    assert.equal(pedidoYaSolicitado({ solicitud: { id: 1, estado_envio: 'ENVIADO', enviado_en: null } }), true);
    assert.equal(AVISO_CANCELAR_SOLICITADO, 'Administración ya recibió este pedido. Avisales que no lo compren.');
  });
});

describe('FE-218: la búsqueda de repuestos mira el código del sistema contable (CO1, 3.2)', () => {
  it('encuentra por codigo_externo, sin mayúsculas ni ceros perdidos', () => {
    const lista = [
      { id: 1, codigo: 'ROD-01', codigo_externo: '000123', nombre: 'Rodamiento', ubicacion: null, activo: true, estado_stock: 'OK' },
      { id: 2, codigo: 'FIL-02', codigo_externo: 'AB-77', nombre: 'Filtro', ubicacion: null, activo: true, estado_stock: 'OK' },
      { id: 3, codigo: null, codigo_externo: null, nombre: 'Correa', ubicacion: null, activo: true, estado_stock: 'OK' },
    ];
    const filtros = { vista: 'repuestos' as const, estado: 'todos' as const, proveedor: null, inactivos: false, cerrados: false };
    assert.deepEqual(filtrarRepuestos(lista, { ...filtros, q: '000123' }).map((r) => r.id), [1]);
    assert.deepEqual(filtrarRepuestos(lista, { ...filtros, q: 'ab-77' }).map((r) => r.id), [2]);
    assert.deepEqual(filtrarRepuestos(lista, { ...filtros, q: 'correa' }).map((r) => r.id), [3]);
  });
});

describe('FE-221: reenviar sin duplicar (CO1, 8.2)', () => {
  // En hora local, para que no dependa del huso de la máquina
  const enviado = new Date(2026, 11, 28, 9, 40).toISOString();
  const base = { estado_envio: 'ENVIADO' as const, enviado_en: enviado, destino: 'admin@ejemplo.test', puede_reenviar: true };
  const minutos = (n: number) => new Date(2026, 11, 28, 9, 40 + n).getTime();

  it('antes de los 15 minutos, el texto en lugar del botón, hasta cuándo', () => {
    const a = accionReenvio(base, minutos(14));
    assert.deepEqual(a, { tipo: 'ESPERAR', texto: 'Enviado a las 9:40 a admin@ejemplo.test', hasta: minutos(15) });
    assert.equal(proximoCambioReenvio([a, null, { tipo: 'INTENTAR' }]), minutos(15));
    assert.equal(proximoCambioReenvio([null, { tipo: 'INTENTAR' }]), null);
  });

  it('a los 15 minutos, "Reenviar" con la confirmación', () => {
    assert.deepEqual(accionReenvio(base, minutos(15)), {
      tipo: 'REENVIAR',
      confirmacion: 'Ya se envió el 28/12 a las 9:40. Antes de repetirlo, preguntales si les llegó o si está en el correo no deseado.',
    });
  });

  it('si nunca salió, "Intentar ahora" sin esperar; sin poder reenviar, nada', () => {
    assert.deepEqual(accionReenvio({ ...base, estado_envio: 'PENDIENTE', enviado_en: null }, minutos(0)), { tipo: 'INTENTAR' });
    assert.deepEqual(accionReenvio({ ...base, estado_envio: 'ERROR', enviado_en: null }, minutos(0)), { tipo: 'INTENTAR' });
    assert.equal(accionReenvio({ ...base, puede_reenviar: false }, minutos(30)), null);
  });

  it('el aviso de "Intentar ahora" no dice reenviado', () => {
    assert.equal(textoReenvio({ id: 12, enviado_ahora: true, estado_envio: 'ENVIADO' }, false).texto, 'Requerimiento N.º 12 enviado.');
    assert.equal(
      textoReenvio({ id: 12, enviado_ahora: false, estado_envio: 'ERROR' }, false).texto,
      'No se pudo enviar el requerimiento N.º 12. Probá de nuevo más tarde.'
    );
  });
});

describe('FE-222: usos sin requerimiento (CO1, 8.3)', () => {
  it('se pide el motivo con la función habilitada y la intervención abierta', () => {
    assert.equal(pideMotivoSinPedido(true, 'EN_PROCESO'), true);
    assert.equal(pideMotivoSinPedido(true, 'EN_ESPERA_REPUESTOS'), true);
    assert.equal(pideMotivoSinPedido(true, 'FINALIZADA'), false, 'La corrección ya lleva su motivo');
    assert.equal(pideMotivoSinPedido(false, 'EN_PROCESO'), false, 'Apagada, como hoy');
  });

  it('sin motivo, o con "Otro" sin observación, no se carga', () => {
    assert.equal(errorMotivoSinPedido(null, ''), 'Elegí por qué se carga sin requerimiento.');
    assert.equal(errorMotivoSinPedido('OTRO', '   '), 'Con "Otro", contá en la observación por qué.');
    assert.equal(errorMotivoSinPedido('OTRO', 'Lo trajo el proveedor de muestra'), null);
    assert.equal(errorMotivoSinPedido('YA_DISPONIBLE', ''), null);
  });

  it('los motivos y su texto', () => {
    assert.deepEqual(MOTIVOS_SIN_PEDIDO.map((m) => m.value), ['YA_DISPONIBLE', 'COMPRA_URGENTE', 'OTRO']);
    assert.equal(textoMotivoSinPedido('YA_DISPONIBLE'), 'Mantenimiento ya lo tenía');
    assert.equal(textoMotivoSinPedido('COMPRA_URGENTE'), 'Se compró de urgencia');
  });
});
