# Formatos de intercambio con el sistema contable

El sistema de mantenimiento y el sistema contable no se conectan entre sí: se pasan **archivos CSV por mail**.

| N.º | Archivo | De → a | Estado |
|---|---|---|---|
| 1 | Requerimiento | Mantenimiento → sistema contable | Definido (etapa CO1) |
| 2 | Costos | Sistema contable → mantenimiento | Definido (etapa CO2) |

## 1. Requerimiento

Llega adjunto en el mail de la solicitud, con el nombre `requerimiento-<solicitud>.csv`. **Una fila por renglón**, con los datos de la solicitud repetidos.

### Reglas del archivo

- Codificación **Windows-1252** (la de Windows en castellano). Un carácter que no existe ahí se reemplaza por `?`.
- Separador **`;`**. Fin de línea `CRLF`, también en la última.
- La primera fila son los nombres de las columnas, siempre en este orden y todas presentes. Un dato que falta va vacío.
- **Sin comillas:** dentro de un texto, un `;` se cambia por `,`, una comilla doble por una simple, y un salto de línea o tabulación por un espacio. Cada `;` del archivo es siempre un separador.
- Fechas `DD/MM/AAAA`.
- Cantidades con **coma** decimal, sin separador de miles y hasta 3 decimales, sin ceros de más: `4`, `2,5`.
- Un texto más largo que el máximo se corta.
- Los códigos son **texto**: pueden tener ceros adelante y letras.
- En `descripcion`, `unidad`, `proveedor_nombre`, `maquina`, `solicitante` y las dos observaciones, si el texto empieza con `=`, `+`, `-` o `@`, lleva un `'` adelante, para que Excel no lo tome como fórmula.

### Columnas

| # | Columna | Obligatoria | Largo máx. | Qué es |
|---|---|---|---|---|
| 1 | `solicitud` | Sí | entero | Número de la solicitud. **No se repite entre solicitudes.** |
| 2 | `fecha` | Sí | 10 | Cuándo se pidió |
| 3 | `intervencion` | No | entero | Número de la intervención (orden de trabajo). **Tiene que volver en las facturas.** Vacía si es para reponer stock |
| 4 | `renglon` | Sí | entero | 1, 2, 3… dentro de la solicitud |
| 5 | `tipo` | Sí | 1 | `M` material, `S` servicio de un tercero |
| 6 | `articulo_codigo` | No | 40 | Código del artículo en el sistema contable |
| 7 | `descripcion` | Sí | 200 | Nombre del repuesto, o el texto libre. Si el pedido tiene los dos: `nombre - texto` |
| 8 | `cantidad` | Sí | número | Mayor que 0 |
| 9 | `unidad` | No | 20 | `unidad`, `litro`, `metro`… |
| 10 | `proveedor_codigo` | No | 40 | Código del proveedor **sugerido** en el sistema contable |
| 11 | `proveedor_nombre` | No | 150 | Nombre del proveedor sugerido. En un trabajo ya realizado, quien lo hizo |
| 12 | `necesario_para` | No | 10 | Para cuándo hace falta |
| 13 | `maquina` | No | 200 | Código y nombre de la máquina. Solo informativo. Vacía si es para reponer stock |
| 14 | `solicitante` | Sí | 200 | Quién lo pide. Solo informativo |
| 15 | `observacion` | No | 500 | La observación de ese renglón. En un trabajo ya realizado empieza con `YA REALIZADO` |
| 16 | `observacion_general` | No | 500 | La observación de toda la solicitud |

### Un trabajo ya realizado

Un renglón `S` puede ser un trabajo que un tercero **ya hizo**: no hay que contratarlo, solo esperar su factura. Las columnas son las mismas 16. Se reconoce por la `observacion`, que empieza con `YA REALIZADO`, la fecha y, si se cargaron, las horas; después de un punto va la observación del renglón, si tiene:

```
YA REALIZADO el 28/12/2026, 5 horas. De noche, con la máquina parada
```

En esos renglones, `proveedor_nombre` es quien vino, que puede no tener código. En una misma solicitud, primero van los renglones que hay que conseguir y después los ya realizados.

### Un requerimiento para stock

Si `intervencion` y `maquina` están vacías, el requerimiento es **para reponer stock**: no es de ninguna intervención. Las columnas son las mismas 16, y todos los renglones son `M`. En la factura no se inventa un número de intervención: se anota el del requerimiento, que es la `solicitud`.

```
400;28/12/2026;;1;M;004512;Rulemán 6204;10;unidad;0031;Rodamientos Ejemplo;;;Juan Pérez;;
```

### Qué tiene que hacer el sistema contable al importarlo

1. **Crear una orden de requerimiento por solicitud**, y guardar el número de `intervencion`.
2. **No importar dos veces la misma `solicitud`:** el mail se puede reenviar.
3. **Sin `articulo_codigo`,** o con uno que no existe: entrar igual, con la descripción, para que compras elija el artículo.
4. **El proveedor es una sugerencia:** compras puede cambiarlo o dejarlo vacío.
5. **No comprar nada solo:** el requerimiento queda para que lo revise una persona.
6. **Pasar el número de `intervencion` a la orden de compra y a la factura**, para que vuelva en el archivo 2. Si está vacío, pasar el de la `solicitud`.

El archivo se importa como llega. Si se abre y se guarda con Excel, se pueden perder los ceros de los códigos.

### Ejemplo

```
solicitud;fecha;intervencion;renglon;tipo;articulo_codigo;descripcion;cantidad;unidad;proveedor_codigo;proveedor_nombre;necesario_para;maquina;solicitante;observacion;observacion_general
12;28/12/2026;57;1;M;004512;Rulemán 6204;4;unidad;0031;Rodamientos Ejemplo;30/12/2026;PIN-01 Pintadora 1;Juan Pérez;Con doble blindaje;La máquina está parada
12;28/12/2026;57;2;M;;Correa a medida según muestra;1;;;;30/12/2026;PIN-01 Pintadora 1;Juan Pérez;;La máquina está parada
12;28/12/2026;57;3;S;;Rebobinado de motor;1;;0044;Bobinados Ejemplo;;PIN-01 Pintadora 1;Juan Pérez;;La máquina está parada
```

## 2. Costos

Lo exporta el sistema contable, con las facturas de compra y los remitos internos de mantenimiento de un período. Nombre: `costos-AAAAMMDD-HHMM.csv`. **Una fila por renglón**, con los datos del comprobante repetidos.

### Reglas del archivo

Las mismas de la sección 1: Windows-1252, `;`, CRLF, sin comillas, fechas `DD/MM/AAAA`, coma decimal, sin separador de miles y códigos como texto. La regla del `'` adelante no se aplica.

### Columnas

| # | Columna | Obligatoria | Largo máx. | Qué es |
|---|---|---|---|---|
| 1 | `tipo` | Sí | 2 | `FC` factura, `ND` nota de débito, `NC` nota de crédito, `RI` remito interno |
| 2 | `letra` | No | 1 | A, B, C. Vacía en un remito interno si no lleva |
| 3 | `punto_venta` | Sí | entero | Punto de venta del comprobante. Si el remito no tiene, `0` |
| 4 | `numero` | Sí | entero | Número del comprobante |
| 5 | `fecha` | Sí | 10 | Fecha del comprobante |
| 6 | `proveedor_codigo` | No | 40 | Código del proveedor en el sistema contable. Vacío en un remito interno |
| 7 | `proveedor_cuit` | Sí en FC, ND y NC | 11 | Solo números, sin guiones. Vacío en un remito interno |
| 8 | `proveedor_nombre` | Sí en FC, ND y NC | 150 | Razón social. Vacío en un remito interno |
| 9 | `renglon` | Sí | entero | 1, 2, 3… dentro del comprobante |
| 10 | `intervencion` | No | entero | **El número de intervención que vino en el requerimiento.** Si está vacío, mantenimiento la elige a mano, salvo que sea para stock |
| 11 | `requerimiento` | No | entero | El número de `solicitud` del archivo 1, si se conserva. **Si era para reponer stock, hace falta:** es lo único que dice de qué es |
| 12 | `articulo_codigo` | No | 40 | Código del artículo en el sistema contable. Vacío si es un servicio o texto libre |
| 13 | `descripcion` | Sí | 200 | Nombre del artículo o detalle del renglón |
| 14 | `cantidad` | Sí | número | Negativa en una nota de crédito |
| 15 | `costo_unitario` | Sí | 2 decimales | **En pesos y sin IVA.** En un remito interno, el costo del artículo al exportar |
| 16 | `costo_total` | Sí | 2 decimales | Total del renglón, en pesos, sin IVA y con descuentos. Negativo en una nota de crédito |

### Qué comprobantes van

- Los que tienen número de intervención en algún renglón.
- Los que tienen el número de un requerimiento para stock, con `intervencion` vacía y `requerimiento` cargado.
- Si se puede reconocer que una compra es de mantenimiento aunque no tenga el número, también va, con `intervencion` vacía.
- **Un mismo material va una sola vez:** si se compró con factura para una intervención y además se entregó con remito interno, va la factura y no el remito.
- Los anulados no van.
- Se puede repetir un período: lo que ya se leyó se saltea. La clave es `tipo` + `letra` + `punto_venta` + `numero` + `proveedor_cuit`.

### Ejemplo

```
tipo;letra;punto_venta;numero;fecha;proveedor_codigo;proveedor_cuit;proveedor_nombre;renglon;intervencion;requerimiento;articulo_codigo;descripcion;cantidad;costo_unitario;costo_total
FC;A;3;1542;21/12/2026;0031;30111111118;Rodamientos Ejemplo;1;57;12;004512;Rulemán 6204;4;8500,00;34000,00
FC;A;3;1542;21/12/2026;0031;30111111118;Rodamientos Ejemplo;2;57;12;;Correa a medida según muestra;1;21000,00;21000,00
FC;A;1;880;22/12/2026;0044;30222222223;Bobinados Ejemplo;1;57;12;;Rebobinado de motor;1;185000,00;185000,00
RI;;0;215;22/12/2026;;;;1;57;12;000310;Grasa de litio;0,5;12000,00;6000,00
NC;A;3;97;28/12/2026;0031;30111111118;Rodamientos Ejemplo;1;57;12;004512;Rulemán 6204;-1;8500,00;-8500,00
```
