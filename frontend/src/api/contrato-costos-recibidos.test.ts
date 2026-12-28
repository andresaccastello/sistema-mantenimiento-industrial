import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  ComprobantesCostoRespuesta,
  ImportacionCostosDetalle,
  ImportacionesCostosRespuesta,
  ResultadoImportacionCostos,
} from './tipos';
import {
  importacionConErrores,
  infoEstadoImportacion,
  numeroComprobante,
  puedeImportar,
  resumenImportacion,
  textoIntervencionRenglon,
  textoProveedorComprobante,
  textoTipoComprobante,
} from '../lib/costosRecibidos';

// Respuestas reales de la rama de pruebas (CO2): el ejemplo de docs/formatos-compras.md, sección 2,
// con el número de una intervención de prueba, y el mismo archivo con errores. Datos genéricos.

const vistaPrevia: ResultadoImportacionCostos = {
  "id": null,
  "simulada": true,
  "estado": "IMPORTADA",
  "nuevos": 4,
  "repetidos": 0,
  "distintos": 0,
  "con_error": 0,
  "renglones": 5,
  "sin_intervencion": 0,
  "total": 237500,
  "errores": [],
  "advertencias": [
    "El artículo 000310 no está en Repuestos (1 renglón, en la línea 5)"
  ]
};

const importado: ResultadoImportacionCostos = {
  "id": 44,
  "simulada": false,
  "estado": "IMPORTADA",
  "nuevos": 4,
  "repetidos": 0,
  "distintos": 0,
  "con_error": 0,
  "renglones": 5,
  "sin_intervencion": 0,
  "total": 237500,
  "errores": [],
  "advertencias": [
    "El artículo 000310 no está en Repuestos (1 renglón, en la línea 5)"
  ]
};

const conErrores: ResultadoImportacionCostos = {
  "id": 45,
  "simulada": false,
  "estado": "CON_ERRORES",
  "nuevos": 1,
  "repetidos": 0,
  "distintos": 0,
  "con_error": 3,
  "renglones": 1,
  "sin_intervencion": 1,
  "total": 6000,
  "errores": [
    "Línea 2, costo_total: «34.000,00» no puede llevar separador de miles",
    "Línea 4: tiene 17 campos y el encabezado tiene 16. Puede ser que un texto traiga un «;»",
    "Línea 6, cantidad: «1» tiene que ser negativa en una nota de crédito",
    "Línea 6, costo_total: «8500,00» tiene que ser negativo en una nota de crédito"
  ],
  "advertencias": [
    "Línea 5: la intervención N.º 999999999 no existe",
    "El artículo 000310 no está en Repuestos (1 renglón, en la línea 5)"
  ]
};

const archivos: ImportacionesCostosRespuesta = {
  "total": 2,
  "importaciones": [
    {
      "id": 45,
      "origen": "ARCHIVO",
      "nombre_archivo": "costos-con-errores.csv",
      "remitente": null,
      "estado": "CON_ERRORES",
      "nuevos": 1,
      "repetidos": 0,
      "distintos": 0,
      "con_error": 3,
      "renglones": 1,
      "sin_intervencion": 1,
      "total": 6000,
      "creado_en": "2026-12-28T16:15:00.120Z",
      "creado_por": {
        "id": 9130,
        "nombre": "Administrador",
        "apellido": "Prueba"
      }
    },
    {
      "id": 44,
      "origen": "ARCHIVO",
      "nombre_archivo": "costos-20261228-0940.csv",
      "remitente": null,
      "estado": "IMPORTADA",
      "nuevos": 4,
      "repetidos": 0,
      "distintos": 0,
      "con_error": 0,
      "renglones": 5,
      "sin_intervencion": 0,
      "total": 237500,
      "creado_en": "2026-12-28T16:14:54.431Z",
      "creado_por": {
        "id": 9130,
        "nombre": "Administrador",
        "apellido": "Prueba"
      }
    }
  ]
};

const detalle: ImportacionCostosDetalle = {
  "id": 45,
  "origen": "ARCHIVO",
  "nombre_archivo": "costos-con-errores.csv",
  "remitente": null,
  "estado": "CON_ERRORES",
  "nuevos": 1,
  "repetidos": 0,
  "distintos": 0,
  "con_error": 3,
  "renglones": 1,
  "sin_intervencion": 1,
  "total": 6000,
  "creado_en": "2026-12-28T16:15:00.120Z",
  "creado_por": {
    "id": 9130,
    "nombre": "Administrador",
    "apellido": "Prueba"
  },
  "huella": "eb58e0b3ebccf4303fe2a960ee0a587a369eee18c434bf844782d83693ae58a6",
  "errores": [
    "Línea 2, costo_total: «34.000,00» no puede llevar separador de miles",
    "Línea 4: tiene 17 campos y el encabezado tiene 16. Puede ser que un texto traiga un «;»",
    "Línea 6, cantidad: «1» tiene que ser negativa en una nota de crédito",
    "Línea 6, costo_total: «8500,00» tiene que ser negativo en una nota de crédito"
  ],
  "advertencias": [
    "Línea 5: la intervención N.º 999999999 no existe",
    "El artículo 000310 no está en Repuestos (1 renglón, en la línea 5)"
  ]
};

const comprobantes: ComprobantesCostoRespuesta = {
  "total": 5,
  "comprobantes": [
    {
      "id": 64,
      "importacion_id": 44,
      "tipo": "NC",
      "letra": "A",
      "punto_venta": 3,
      "numero": 97,
      "fecha": "2026-12-28",
      "proveedor": {
        "id": 992,
        "nombre": "Rodamientos Ejemplo 1798474476810"
      },
      "proveedor_codigo": "0031",
      "proveedor_cuit": "30111111118",
      "proveedor_nombre": "Rodamientos Ejemplo",
      "total": -8500,
      "intervenciones": [
        28808
      ],
      "sin_intervencion": false,
      "renglones": [
        {
          "id": 66,
          "orden": 1,
          "intervencion_numero": 28808,
          "intervencion_id": 28808,
          "intervencion_estado": "VALIDA",
          "requerimiento": 12,
          "repuesto": {
            "id": 4192,
            "codigo": "CR_1798474476810",
            "nombre": "Rulemán 6204 1798474476810"
          },
          "articulo_codigo": "004512",
          "descripcion": "Rulemán 6204",
          "cantidad": -1,
          "costo_unitario": 8500,
          "costo_total": -8500
        }
      ],
      "creado_en": "2026-12-28T16:14:54.431Z"
    },
    {
      "id": 65,
      "importacion_id": 45,
      "tipo": "RI",
      "letra": null,
      "punto_venta": 0,
      "numero": 90215,
      "fecha": "2026-12-22",
      "proveedor": null,
      "proveedor_codigo": null,
      "proveedor_cuit": null,
      "proveedor_nombre": null,
      "total": 6000,
      "intervenciones": [],
      "sin_intervencion": true,
      "renglones": [
        {
          "id": 67,
          "orden": 1,
          "intervencion_numero": 999999999,
          "intervencion_id": null,
          "intervencion_estado": "NO_EXISTE",
          "requerimiento": 12,
          "repuesto": null,
          "articulo_codigo": "000310",
          "descripcion": "Grasa de litio",
          "cantidad": 0.5,
          "costo_unitario": 12000,
          "costo_total": 6000
        }
      ],
      "creado_en": "2026-12-28T16:15:00.120Z"
    },
    {
      "id": 63,
      "importacion_id": 44,
      "tipo": "RI",
      "letra": null,
      "punto_venta": 0,
      "numero": 215,
      "fecha": "2026-12-22",
      "proveedor": null,
      "proveedor_codigo": null,
      "proveedor_cuit": null,
      "proveedor_nombre": null,
      "total": 6000,
      "intervenciones": [
        28808
      ],
      "sin_intervencion": false,
      "renglones": [
        {
          "id": 65,
          "orden": 1,
          "intervencion_numero": 28808,
          "intervencion_id": 28808,
          "intervencion_estado": "VALIDA",
          "requerimiento": 12,
          "repuesto": null,
          "articulo_codigo": "000310",
          "descripcion": "Grasa de litio",
          "cantidad": 0.5,
          "costo_unitario": 12000,
          "costo_total": 6000
        }
      ],
      "creado_en": "2026-12-28T16:14:54.431Z"
    },
    {
      "id": 62,
      "importacion_id": 44,
      "tipo": "FC",
      "letra": "A",
      "punto_venta": 1,
      "numero": 880,
      "fecha": "2026-12-22",
      "proveedor": {
        "id": 993,
        "nombre": "Bobinados Ejemplo 1798474476810"
      },
      "proveedor_codigo": "0044",
      "proveedor_cuit": "30222222223",
      "proveedor_nombre": "Bobinados Ejemplo",
      "total": 185000,
      "intervenciones": [
        28808
      ],
      "sin_intervencion": false,
      "renglones": [
        {
          "id": 64,
          "orden": 1,
          "intervencion_numero": 28808,
          "intervencion_id": 28808,
          "intervencion_estado": "VALIDA",
          "requerimiento": 12,
          "repuesto": null,
          "articulo_codigo": null,
          "descripcion": "Rebobinado de motor",
          "cantidad": 1,
          "costo_unitario": 185000,
          "costo_total": 185000
        }
      ],
      "creado_en": "2026-12-28T16:14:54.431Z"
    },
    {
      "id": 61,
      "importacion_id": 44,
      "tipo": "FC",
      "letra": "A",
      "punto_venta": 3,
      "numero": 1542,
      "fecha": "2026-12-21",
      "proveedor": {
        "id": 992,
        "nombre": "Rodamientos Ejemplo 1798474476810"
      },
      "proveedor_codigo": "0031",
      "proveedor_cuit": "30111111118",
      "proveedor_nombre": "Rodamientos Ejemplo",
      "total": 55000,
      "intervenciones": [
        28808
      ],
      "sin_intervencion": false,
      "renglones": [
        {
          "id": 62,
          "orden": 1,
          "intervencion_numero": 28808,
          "intervencion_id": 28808,
          "intervencion_estado": "VALIDA",
          "requerimiento": 12,
          "repuesto": {
            "id": 4192,
            "codigo": "CR_1798474476810",
            "nombre": "Rulemán 6204 1798474476810"
          },
          "articulo_codigo": "004512",
          "descripcion": "Rulemán 6204",
          "cantidad": 4,
          "costo_unitario": 8500,
          "costo_total": 34000
        },
        {
          "id": 63,
          "orden": 2,
          "intervencion_numero": 28808,
          "intervencion_id": 28808,
          "intervencion_estado": "VALIDA",
          "requerimiento": 12,
          "repuesto": null,
          "articulo_codigo": null,
          "descripcion": "Correa a medida según muestra",
          "cantidad": 1,
          "costo_unitario": 21000,
          "costo_total": 21000
        }
      ],
      "creado_en": "2026-12-28T16:14:54.431Z"
    }
  ]
};

describe('Contrato: costos recibidos (CO2)', () => {
  it('la vista previa y la importación del ejemplo', () => {
    assert.equal(puedeImportar(vistaPrevia), true);
    assert.equal(vistaPrevia.id, null);
    assert.equal(resumenImportacion(importado), '4 nuevos');
    assert.equal(importado.total, 237500);
    assert.equal(importacionConErrores(importado.estado), false);
  });

  it('el archivo con errores', () => {
    assert.equal(resumenImportacion(conErrores), '1 nuevo y 3 con errores');
    assert.equal(infoEstadoImportacion(conErrores.estado).color, 'yellow');
    assert.equal(detalle.errores.length, conErrores.errores.length);
    assert.equal(archivos.importaciones[0].id, detalle.id);
  });

  it('los comprobantes en la tabla', () => {
    const textos = comprobantes.comprobantes.map(
      (c) => `${textoTipoComprobante(c.tipo)} ${numeroComprobante(c)} · ${textoProveedorComprobante(c)}`
    );
    assert.equal(textos.length, comprobantes.total);
    assert.ok(textos.includes('Remito interno 0000-00000215 · Depósito'));
    assert.ok(textos.some((t) => t.startsWith('Factura A 0003-00001542 · Rodamientos Ejemplo')));
    const renglones = comprobantes.comprobantes.flatMap((c) => c.renglones);
    assert.deepEqual(
      renglones.filter((r) => r.intervencion_estado !== 'VALIDA').map(textoIntervencionRenglon),
      ['N.º 999999999: no existe'],
      'El remito del archivo con errores'
    );
    assert.ok(
      renglones.filter((r) => r.intervencion_estado === 'VALIDA').every((r) => textoIntervencionRenglon(r) === `N.º ${r.intervencion_id}`)
    );
  });
});
