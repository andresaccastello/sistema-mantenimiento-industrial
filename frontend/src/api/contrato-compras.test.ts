import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  BorradorSolicitud,
  ConfiguracionCompras,
  IntervencionPedidosRespuesta,
  SolicitudEnviadaRespuesta,
  SolicitudesIntervencionRespuesta,
} from './tipos';
import {
  marcaSolicitudPedido,
  renglonesMarcados,
  renglonesSinCodigo,
  textoEnvioSolicitud,
  textoSolicitudEnviada,
} from '../lib/solicitudesCompra';

// Respuestas reales de la rama de pruebas (CO1), con datos genéricos

const configuracionCompras: ConfiguracionCompras = { "email": "compras@ejemplo.test", "correo_configurado": true, "remitentes": ["contable@ejemplo.test"], "direccion_costos": "costos@ejemplo.test" };

const solicitudCreada: SolicitudEnviadaRespuesta = {
  "id": 45,
  "intervencion_id": 28430,
  "estado_envio": "ENVIADO",
  "intentos": 0,
  "enviado_en": "2026-12-24T15:48:14.125Z",
  "destino": "compras@ejemplo.test",
  "observacion": "Máquina parada: urgente",
  "renglones": 3,
  "cancelada": false,
  "puede_reenviar": true,
  "creado_por": {
    "id": 9010,
    "nombre": "Responsable",
    "apellido": "Prueba"
  },
  "creado_en": "2026-12-24T15:48:11.315Z",
  "costo": { "comprobantes": [], "total": 0, "por_revisar": 0 },
  "enviado_ahora": true
};

const solicitudes: SolicitudesIntervencionRespuesta = {
  "habilitado": true,
  "puede_solicitar": true,
  "email_compras": "compras@ejemplo.test",
  "solicitudes": [
    {
      "id": 45,
      "intervencion_id": 28430,
      "estado_envio": "ENVIADO",
      "intentos": 0,
      "enviado_en": "2026-12-24T15:48:14.125Z",
      "destino": "compras@ejemplo.test",
      "observacion": "Máquina parada: urgente",
      "renglones": 3,
      "cancelada": false,
      "puede_reenviar": true,
      "creado_por": {
        "id": 9010,
        "nombre": "Responsable",
        "apellido": "Prueba"
      },
      "creado_en": "2026-12-24T15:48:11.315Z",
      "costo": { "comprobantes": [], "total": 0, "por_revisar": 0 }
    }
  ]
};

const borrador: BorradorSolicitud = {
  "pedidos": [
    {
      "id": 884,
      "intervencion_id": 28430,
      "tipo": "MATERIAL",
      "repuesto": {
        "id": 3992,
        "codigo": "ROD-72078",
        "nombre": "Rulemán 6204 2RS 72078",
        "unidad": "unidad",
        "lleva_stock": true
      },
      "descripcion": null,
      "cantidad": 4,
      "proveedor": {
        "id": 953,
        "nombre": "Rodamientos Ejemplo 72078"
      },
      "estado": "PENDIENTE",
      "pedido_en": null,
      "esperado_para": "2026-12-27",
      "recibido_en": null,
      "observacion": "Con doble blindaje",
      "motivo_cancelacion": null,
      "ingreso_stock": false,
      "costo_unitario": null,
      "comprobante": null,
      "consumo_id": null,
      "realizacion": null,
      "solicitud": null,
      "creado_por": {
        "id": 9010,
        "nombre": "Responsable",
        "apellido": "Prueba"
      },
      "creado_en": "2026-12-24T15:48:05.371Z",
      "actualizado_en": "2026-12-24T15:48:05.371Z",
      "codigo_externo": "00072078"
    },
    {
      "id": 885,
      "intervencion_id": 28430,
      "tipo": "SERVICIO",
      "repuesto": null,
      "descripcion": "Rebobinado del motor de la bomba",
      "cantidad": 1,
      "proveedor": {
        "id": 954,
        "nombre": "Bobinados Ejemplo 72078"
      },
      "estado": "PENDIENTE",
      "pedido_en": null,
      "esperado_para": null,
      "recibido_en": null,
      "observacion": null,
      "motivo_cancelacion": null,
      "ingreso_stock": false,
      "costo_unitario": null,
      "comprobante": null,
      "consumo_id": null,
      "realizacion": null,
      "solicitud": null,
      "creado_por": {
        "id": 9010,
        "nombre": "Responsable",
        "apellido": "Prueba"
      },
      "creado_en": "2026-12-24T15:48:07.252Z",
      "actualizado_en": "2026-12-24T15:48:07.252Z",
      "codigo_externo": null
    },
    {
      "id": 886,
      "intervencion_id": 28430,
      "tipo": "MATERIAL",
      "repuesto": null,
      "descripcion": "Correa dentada 150 XL 037",
      "cantidad": 2,
      "proveedor": null,
      "estado": "PENDIENTE",
      "pedido_en": null,
      "esperado_para": null,
      "recibido_en": null,
      "observacion": null,
      "motivo_cancelacion": null,
      "ingreso_stock": false,
      "costo_unitario": null,
      "comprobante": null,
      "consumo_id": null,
      "realizacion": null,
      "solicitud": null,
      "creado_por": {
        "id": 9010,
        "nombre": "Responsable",
        "apellido": "Prueba"
      },
      "creado_en": "2026-12-24T15:48:09.016Z",
      "actualizado_en": "2026-12-24T15:48:09.016Z",
      "codigo_externo": null
    }
  ],
  "previstos": []
};

const pedidosSolicitados: IntervencionPedidosRespuesta = {
  "pedidos": [
    {
      "id": 884,
      "intervencion_id": 28430,
      "tipo": "MATERIAL",
      "repuesto": {
        "id": 3992,
        "codigo": "ROD-72078",
        "nombre": "Rulemán 6204 2RS 72078",
        "unidad": "unidad",
        "lleva_stock": true
      },
      "descripcion": null,
      "cantidad": 4,
      "proveedor": {
        "id": 953,
        "nombre": "Rodamientos Ejemplo 72078"
      },
      "estado": "PEDIDO",
      "pedido_en": "2026-12-24",
      "esperado_para": "2026-12-27",
      "recibido_en": null,
      "observacion": "Con doble blindaje",
      "motivo_cancelacion": null,
      "ingreso_stock": false,
      "costo_unitario": null,
      "comprobante": null,
      "consumo_id": null,
      "realizacion": null,
      "solicitud": {
        "id": 45,
        "estado_envio": "ENVIADO",
        "enviado_en": "2026-12-24T15:48:14.125Z"
      },
      "creado_por": {
        "id": 9010,
        "nombre": "Responsable",
        "apellido": "Prueba"
      },
      "creado_en": "2026-12-24T15:48:05.371Z",
      "actualizado_en": "2026-12-24T15:48:11.315Z"
    },
    {
      "id": 885,
      "intervencion_id": 28430,
      "tipo": "SERVICIO",
      "repuesto": null,
      "descripcion": "Rebobinado del motor de la bomba",
      "cantidad": 1,
      "proveedor": {
        "id": 954,
        "nombre": "Bobinados Ejemplo 72078"
      },
      "estado": "PEDIDO",
      "pedido_en": "2026-12-24",
      "esperado_para": null,
      "recibido_en": null,
      "observacion": null,
      "motivo_cancelacion": null,
      "ingreso_stock": false,
      "costo_unitario": null,
      "comprobante": null,
      "consumo_id": null,
      "realizacion": null,
      "solicitud": {
        "id": 45,
        "estado_envio": "ENVIADO",
        "enviado_en": "2026-12-24T15:48:14.125Z"
      },
      "creado_por": {
        "id": 9010,
        "nombre": "Responsable",
        "apellido": "Prueba"
      },
      "creado_en": "2026-12-24T15:48:07.252Z",
      "actualizado_en": "2026-12-24T15:48:11.315Z"
    },
    {
      "id": 886,
      "intervencion_id": 28430,
      "tipo": "MATERIAL",
      "repuesto": null,
      "descripcion": "Correa dentada 150 XL 037",
      "cantidad": 2,
      "proveedor": null,
      "estado": "PEDIDO",
      "pedido_en": "2026-12-24",
      "esperado_para": null,
      "recibido_en": null,
      "observacion": null,
      "motivo_cancelacion": null,
      "ingreso_stock": false,
      "costo_unitario": null,
      "comprobante": null,
      "consumo_id": null,
      "realizacion": null,
      "solicitud": {
        "id": 45,
        "estado_envio": "ENVIADO",
        "enviado_en": "2026-12-24T15:48:14.125Z"
      },
      "creado_por": {
        "id": 9010,
        "nombre": "Responsable",
        "apellido": "Prueba"
      },
      "creado_en": "2026-12-24T15:48:09.016Z",
      "actualizado_en": "2026-12-24T15:48:11.315Z"
    }
  ],
  "puede_crear": true,
  "puede_gestionar": true
};

describe('FE-219: contrato de la solicitud de compra (CO1)', () => {
  it('el borrador: tres sin enviar, dos sin código del sistema contable', () => {
    const marcados = renglonesMarcados(borrador, new Set());
    assert.equal(marcados.pedidos.length, 3);
    assert.equal(renglonesSinCodigo(marcados), 2);
  });

  it('los pedidos enviados dicen su solicitud, y la lista su envío', () => {
    const p = pedidosSolicitados.pedidos[0];
    assert.equal(marcaSolicitudPedido(p, true)?.texto, `Req. ${solicitudCreada.id}`);
    assert.equal(pedidosSolicitados.pedidos[1].tipo, 'SERVICIO');
    assert.ok(textoEnvioSolicitud(solicitudes.solicitudes[0]).texto.startsWith('Enviado el '));
    assert.equal(textoSolicitudEnviada(solicitudCreada).color, 'green');
    assert.equal(solicitudes.email_compras, configuracionCompras.email);
  });
});
