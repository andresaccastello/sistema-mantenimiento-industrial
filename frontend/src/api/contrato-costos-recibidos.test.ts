import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type {
  ComprobantesCostoRespuesta,
  CostosPorRevisarRespuesta,
  DecisionCostoRespuesta,
  ImportacionCostosDetalle,
  ImportacionesCostosRespuesta,
  OpcionesRenglonRespuesta,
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

// Respuestas reales de la rama de pruebas (CO3): el ejemplo de docs/formatos-compras.md, sección 2,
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
  "asignados": 5,
  "por_revisar": 0,
  "al_stock": 0,
  "total": 237500,
  "por_intervencion": [{ "intervencion": { "id": 28431, "maquina": { "codigo": "MAQ-01", "nombre": "Máquina de prueba" } }, "importe": 237500 }],
  "comprobantes_distintos": [],
  "errores": [],
  "advertencias": []
};

const importado: ResultadoImportacionCostos = {
  "id": 191,
  "simulada": false,
  "estado": "IMPORTADA",
  "nuevos": 4,
  "repetidos": 0,
  "distintos": 0,
  "con_error": 0,
  "renglones": 5,
  "sin_intervencion": 0,
  "asignados": 5,
  "por_revisar": 0,
  "al_stock": 0,
  "total": 237500,
  "por_intervencion": [{ "intervencion": { "id": 28431, "maquina": { "codigo": "MAQ-01", "nombre": "Máquina de prueba" } }, "importe": 237500 }],
  "comprobantes_distintos": [],
  "errores": [],
  "advertencias": []
};

const conErrores: ResultadoImportacionCostos = {
  "id": 192,
  "simulada": false,
  "estado": "CON_ERRORES",
  "nuevos": 1,
  "repetidos": 0,
  "distintos": 0,
  "con_error": 3,
  "renglones": 1,
  "sin_intervencion": 1,
  "asignados": 0,
  "por_revisar": 1,
  "al_stock": 0,
  "total": 6000,
  "por_intervencion": [],
  "comprobantes_distintos": [],
  "errores": [
    "Línea 2, costo_total: «34.000,00» no puede llevar separador de miles",
    "Línea 4: tiene 17 campos y el encabezado tiene 16. Puede ser que un texto traiga un «;»",
    "Línea 6, cantidad: «1» tiene que ser negativa en una nota de crédito",
    "Línea 6, costo_total: «8500,00» tiene que ser negativo en una nota de crédito"
  ],
  "advertencias": [
    "Línea 5: la intervención N.º 999999999 no existe"
  ]
};

const archivos: ImportacionesCostosRespuesta = {
  "total": 2,
  "importaciones": [
    {
      "id": 192,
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
      "asignados": 0,
      "por_revisar": 1,
      "al_stock": 0,
      "total": 6000,
      "creado_en": "2026-12-28T20:54:40.674Z",
      "creado_por": {
        "id": 9232,
        "nombre": "Administrador",
        "apellido": "Prueba"
      }
    },
    {
      "id": 191,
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
      "asignados": 5,
      "por_revisar": 0,
      "al_stock": 0,
      "total": 237500,
      "creado_en": "2026-12-28T20:54:21.689Z",
      "creado_por": {
        "id": 9232,
        "nombre": "Administrador",
        "apellido": "Prueba"
      }
    }
  ]
};

const detalle: ImportacionCostosDetalle = {
  "id": 192,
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
  "asignados": 0,
  "por_revisar": 1,
  "al_stock": 0,
  "total": 6000,
  "creado_en": "2026-12-28T20:54:40.674Z",
  "creado_por": {
    "id": 9232,
    "nombre": "Administrador",
    "apellido": "Prueba"
  },
  "huella": "01f43acf6873a628e3baa6457b3500a6b147a69f78075489f886641ae033d0e7",
  "errores": [
    "Línea 2, costo_total: «34.000,00» no puede llevar separador de miles",
    "Línea 4: tiene 17 campos y el encabezado tiene 16. Puede ser que un texto traiga un «;»",
    "Línea 6, cantidad: «1» tiene que ser negativa en una nota de crédito",
    "Línea 6, costo_total: «8500,00» tiene que ser negativo en una nota de crédito"
  ],
  "advertencias": [
    "Línea 5: la intervención N.º 999999999 no existe"
  ]
};

const comprobantes: ComprobantesCostoRespuesta = {
  "total": 5,
  "comprobantes": [
    {
      "id": 287,
      "importacion_id": 191,
      "tipo": "NC",
      "letra": "A",
      "punto_venta": 3,
      "numero": 97,
      "fecha": "2026-12-28",
      "proveedor": {
        "id": 1053,
        "nombre": "Rodamientos Ejemplo 1798491223630"
      },
      "proveedor_codigo": "0031",
      "proveedor_cuit": "30111111118",
      "proveedor_nombre": "Rodamientos Ejemplo",
      "total": -8500,
      "intervenciones": [
        29093
      ],
      "sin_intervencion": false,
      "renglones": [
        {
          "id": 325,
          "orden": 1,
          "intervencion_numero": 29093,
          "intervencion_id": 29093,
          "intervencion_estado": "VALIDA",
          "requerimiento": 12,
          "repuesto": {
            "id": 4373,
            "codigo": "CR0_1798491223630",
            "nombre": "Rulemán 6204 1798491223630"
          },
          "articulo_codigo": "004512",
          "descripcion": "Rulemán 6204",
          "cantidad": -1,
          "costo_unitario": 8500,
          "costo_total": -8500,
          "asignacion": {
            "estado": "ASIGNADO",
            "motivo_pendiente": null,
            "intervencion": {
              "id": 29093,
              "eliminada": false
            },
            "repuesto": {
              "id": 4373,
              "codigo": "CR0_1798491223630",
              "nombre": "Rulemán 6204 1798491223630",
              "lleva_stock": false,
              "codigo_externo": "004512"
            },
            "tipo_gasto": "REPUESTOS",
            "manual": false,
            "motivo": null,
            "usuario": null,
            "actualizado_en": "2026-12-28T20:54:21.689Z"
          }
        }
      ],
      "creado_en": "2026-12-28T20:54:21.689Z"
    },
    {
      "id": 288,
      "importacion_id": 192,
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
          "id": 326,
          "orden": 1,
          "intervencion_numero": 999999999,
          "intervencion_id": null,
          "intervencion_estado": "NO_EXISTE",
          "requerimiento": 12,
          "repuesto": {
            "id": 4374,
            "codigo": "CR1_1798491223630",
            "nombre": "Grasa de litio 1798491223630"
          },
          "articulo_codigo": "000310",
          "descripcion": "Grasa de litio",
          "cantidad": 0.5,
          "costo_unitario": 12000,
          "costo_total": 6000,
          "asignacion": {
            "estado": "PENDIENTE",
            "motivo_pendiente": "SIN_INTERVENCION",
            "intervencion": null,
            "repuesto": {
              "id": 4374,
              "codigo": "CR1_1798491223630",
              "nombre": "Grasa de litio 1798491223630",
              "lleva_stock": false,
              "codigo_externo": "000310"
            },
            "tipo_gasto": "REPUESTOS",
            "manual": false,
            "motivo": null,
            "usuario": null,
            "actualizado_en": "2026-12-28T20:54:40.674Z"
          }
        }
      ],
      "creado_en": "2026-12-28T20:54:40.674Z"
    },
    {
      "id": 286,
      "importacion_id": 191,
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
        29093
      ],
      "sin_intervencion": false,
      "renglones": [
        {
          "id": 324,
          "orden": 1,
          "intervencion_numero": 29093,
          "intervencion_id": 29093,
          "intervencion_estado": "VALIDA",
          "requerimiento": 12,
          "repuesto": {
            "id": 4374,
            "codigo": "CR1_1798491223630",
            "nombre": "Grasa de litio 1798491223630"
          },
          "articulo_codigo": "000310",
          "descripcion": "Grasa de litio",
          "cantidad": 0.5,
          "costo_unitario": 12000,
          "costo_total": 6000,
          "asignacion": {
            "estado": "ASIGNADO",
            "motivo_pendiente": null,
            "intervencion": {
              "id": 29093,
              "eliminada": false
            },
            "repuesto": {
              "id": 4374,
              "codigo": "CR1_1798491223630",
              "nombre": "Grasa de litio 1798491223630",
              "lleva_stock": false,
              "codigo_externo": "000310"
            },
            "tipo_gasto": "REPUESTOS",
            "manual": false,
            "motivo": null,
            "usuario": null,
            "actualizado_en": "2026-12-28T20:54:21.689Z"
          }
        }
      ],
      "creado_en": "2026-12-28T20:54:21.689Z"
    },
    {
      "id": 285,
      "importacion_id": 191,
      "tipo": "FC",
      "letra": "A",
      "punto_venta": 1,
      "numero": 880,
      "fecha": "2026-12-22",
      "proveedor": {
        "id": 1054,
        "nombre": "Bobinados Ejemplo 1798491223630"
      },
      "proveedor_codigo": "0044",
      "proveedor_cuit": "30222222223",
      "proveedor_nombre": "Bobinados Ejemplo",
      "total": 185000,
      "intervenciones": [
        29093
      ],
      "sin_intervencion": false,
      "renglones": [
        {
          "id": 323,
          "orden": 1,
          "intervencion_numero": 29093,
          "intervencion_id": 29093,
          "intervencion_estado": "VALIDA",
          "requerimiento": 12,
          "repuesto": null,
          "articulo_codigo": null,
          "descripcion": "Rebobinado de motor",
          "cantidad": 1,
          "costo_unitario": 185000,
          "costo_total": 185000,
          "asignacion": {
            "estado": "ASIGNADO",
            "motivo_pendiente": null,
            "intervencion": {
              "id": 29093,
              "eliminada": false
            },
            "repuesto": null,
            "tipo_gasto": "SERVICIO_EXTERNO",
            "manual": false,
            "motivo": null,
            "usuario": null,
            "actualizado_en": "2026-12-28T20:54:21.689Z"
          }
        }
      ],
      "creado_en": "2026-12-28T20:54:21.689Z"
    },
    {
      "id": 284,
      "importacion_id": 191,
      "tipo": "FC",
      "letra": "A",
      "punto_venta": 3,
      "numero": 1542,
      "fecha": "2026-12-21",
      "proveedor": {
        "id": 1053,
        "nombre": "Rodamientos Ejemplo 1798491223630"
      },
      "proveedor_codigo": "0031",
      "proveedor_cuit": "30111111118",
      "proveedor_nombre": "Rodamientos Ejemplo",
      "total": 55000,
      "intervenciones": [
        29093
      ],
      "sin_intervencion": false,
      "renglones": [
        {
          "id": 321,
          "orden": 1,
          "intervencion_numero": 29093,
          "intervencion_id": 29093,
          "intervencion_estado": "VALIDA",
          "requerimiento": 12,
          "repuesto": {
            "id": 4373,
            "codigo": "CR0_1798491223630",
            "nombre": "Rulemán 6204 1798491223630"
          },
          "articulo_codigo": "004512",
          "descripcion": "Rulemán 6204",
          "cantidad": 4,
          "costo_unitario": 8500,
          "costo_total": 34000,
          "asignacion": {
            "estado": "ASIGNADO",
            "motivo_pendiente": null,
            "intervencion": {
              "id": 29093,
              "eliminada": false
            },
            "repuesto": {
              "id": 4373,
              "codigo": "CR0_1798491223630",
              "nombre": "Rulemán 6204 1798491223630",
              "lleva_stock": false,
              "codigo_externo": "004512"
            },
            "tipo_gasto": "REPUESTOS",
            "manual": false,
            "motivo": null,
            "usuario": null,
            "actualizado_en": "2026-12-28T20:54:21.689Z"
          }
        },
        {
          "id": 322,
          "orden": 2,
          "intervencion_numero": 29093,
          "intervencion_id": 29093,
          "intervencion_estado": "VALIDA",
          "requerimiento": 12,
          "repuesto": null,
          "articulo_codigo": null,
          "descripcion": "Correa a medida según muestra",
          "cantidad": 1,
          "costo_unitario": 21000,
          "costo_total": 21000,
          "asignacion": {
            "estado": "ASIGNADO",
            "motivo_pendiente": null,
            "intervencion": {
              "id": 29093,
              "eliminada": false
            },
            "repuesto": null,
            "tipo_gasto": "SERVICIO_EXTERNO",
            "manual": false,
            "motivo": null,
            "usuario": null,
            "actualizado_en": "2026-12-28T20:54:21.689Z"
          }
        }
      ],
      "creado_en": "2026-12-28T20:54:21.689Z"
    }
  ]
};

const porRevisar: CostosPorRevisarRespuesta = {
  "cantidad": 1,
  "importe": 6000
};

const opciones: OpcionesRenglonRespuesta = {
  "opciones": [
    {
      "id": 29093,
      "descripcion": "Falla prueba CR",
      "estado": "EN_PROCESO",
      "maquina": {
        "id": 9663,
        "codigo": "CR-1798491223630",
        "nombre": "Pintadora de prueba"
      },
      "motivos": [
        "REPUESTO"
      ],
      "total": 237500
    }
  ]
};

const decision: DecisionCostoRespuesta = {
  "renglon_id": 326,
  "simulada": true,
  "asignacion": {
    "estado": "ASIGNADO",
    "motivo_pendiente": null,
    "intervencion": {
      "id": 29093,
      "eliminada": false
    },
    "repuesto": {
      "id": 4374,
      "codigo": "CR1_1798491223630",
      "nombre": "Grasa de litio 1798491223630",
      "lleva_stock": false,
      "codigo_externo": "000310"
    },
    "tipo_gasto": "REPUESTOS",
    "manual": true,
    "motivo": null,
    "usuario": {
      "id": 9232,
      "nombre": "Administrador",
      "apellido": "Prueba"
    },
    "actualizado_en": "2026-12-28T20:54:49.944Z"
  },
  "intervenciones": [
    {
      "id": 29093,
      "total_antes": 237500,
      "total_despues": 243500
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

  it('a qué intervención fue cada renglón, y lo que quedó por revisar (CO3)', () => {
    assert.deepEqual([importado.asignados, importado.por_revisar, importado.al_stock], [5, 0, 0]);
    const renglones = comprobantes.comprobantes.flatMap((c) => c.renglones);
    const asignados = renglones.filter((r) => r.asignacion?.estado === 'ASIGNADO');
    assert.equal(asignados.reduce((suma, r) => suma + r.costo_total, 0), 237500);
    const pendientes = renglones.filter((r) => r.asignacion?.estado === 'PENDIENTE');
    assert.deepEqual(pendientes.map((r) => r.asignacion?.motivo_pendiente), ['SIN_INTERVENCION']);
    assert.deepEqual([porRevisar.cantidad, porRevisar.importe], [1, 6000]);
  });

  it('las intervenciones sugeridas y lo que cambiaría una decisión (CO3)', () => {
    assert.deepEqual(opciones.opciones.map((o) => o.motivos), [['REPUESTO']]);
    assert.equal(decision.simulada, true);
    assert.deepEqual(decision.intervenciones.map((i) => [i.total_antes, i.total_despues]), [[237500, 243500]]);
  });
});
