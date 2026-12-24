# Formatos de intercambio con el sistema contable

El sistema de mantenimiento y el sistema contable no se conectan entre sí: se pasan **archivos CSV por mail**.

| N.º | Archivo | De → a | Estado |
|---|---|---|---|
| 1 | Requerimiento | Mantenimiento → sistema contable | Definido (etapa CO1) |
| 2 | Facturas de compra | Sistema contable → mantenimiento | Se define en la etapa CO2 |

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
| 3 | `intervencion` | Sí | entero | Número de la intervención (orden de trabajo). **Tiene que volver en las facturas.** |
| 4 | `renglon` | Sí | entero | 1, 2, 3… dentro de la solicitud |
| 5 | `tipo` | Sí | 1 | `M` material, `S` servicio de un tercero |
| 6 | `articulo_codigo` | No | 40 | Código del artículo en el sistema contable |
| 7 | `descripcion` | Sí | 200 | Nombre del repuesto, o el texto libre. Si el pedido tiene los dos: `nombre - texto` |
| 8 | `cantidad` | Sí | número | Mayor que 0 |
| 9 | `unidad` | No | 20 | `unidad`, `litro`, `metro`… |
| 10 | `proveedor_codigo` | No | 40 | Código del proveedor **sugerido** en el sistema contable |
| 11 | `proveedor_nombre` | No | 150 | Nombre del proveedor sugerido |
| 12 | `necesario_para` | No | 10 | Para cuándo hace falta |
| 13 | `maquina` | Sí | 200 | Código y nombre de la máquina. Solo informativo |
| 14 | `solicitante` | Sí | 200 | Quién lo pide. Solo informativo |
| 15 | `observacion` | No | 500 | La observación de ese renglón |
| 16 | `observacion_general` | No | 500 | La observación de toda la solicitud |

### Qué tiene que hacer el sistema contable al importarlo

1. **Crear una orden de requerimiento por solicitud**, y guardar el número de `intervencion`.
2. **No importar dos veces la misma `solicitud`:** el mail se puede reenviar.
3. **Sin `articulo_codigo`,** o con uno que no existe: entrar igual, con la descripción, para que compras elija el artículo.
4. **El proveedor es una sugerencia:** compras puede cambiarlo o dejarlo vacío.
5. **No comprar nada solo:** el requerimiento queda para que lo revise una persona.
6. **Pasar el número de `intervencion` a la orden de compra y a la factura**, para que vuelva en el archivo 2.

El archivo se importa como llega. Si se abre y se guarda con Excel, se pueden perder los ceros de los códigos.

### Ejemplo

```
solicitud;fecha;intervencion;renglon;tipo;articulo_codigo;descripcion;cantidad;unidad;proveedor_codigo;proveedor_nombre;necesario_para;maquina;solicitante;observacion;observacion_general
12;28/12/2026;57;1;M;004512;Rulemán 6204;4;unidad;0031;Rodamientos Ejemplo;30/12/2026;PIN-01 Pintadora 1;Juan Pérez;Con doble blindaje;La máquina está parada
12;28/12/2026;57;2;M;;Correa a medida según muestra;1;;;;30/12/2026;PIN-01 Pintadora 1;Juan Pérez;;La máquina está parada
12;28/12/2026;57;3;S;;Rebobinado de motor;1;;0044;Bobinados Ejemplo;;PIN-01 Pintadora 1;Juan Pérez;;La máquina está parada
```
