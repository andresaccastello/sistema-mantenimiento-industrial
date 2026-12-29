# Etapa CO4 — Que el circuito se entienda solo

## 0. Por qué

El 29/12 el circuito se probó completo con mails de verdad y funcionó. Lo que falta es que cada persona entienda, sin preguntar, **en qué está lo que pidió**. Son ajustes de lo que se ve: las reglas de los costos (D-047 a D-049) no cambian.

**Rama:** `feat/compras`. Sin migraciones: si hace falta una, frenar y avisar. Pruebas: prefijo **CL** (API); de front y del Worker, desde el primer número libre.

## 1. El pedido y su costo son dos cosas

**Que llegue la factura no quiere decir que haya llegado el material.** El costo nunca cambia el estado de un pedido ni reanuda una intervención: "Recibido" lo marca solo una persona.

1.1. **En cada renglón pedido** queda una sola etiqueta con su estado (Pedido, Recibido, Cancelado) y, en texto común, "Req. 216". Se saca la etiqueta "Requerimiento N.º 216 · Enviado". Si el mail falló o está saliendo, eso sí se avisa en el renglón.

1.2. **En la tarjeta del requerimiento,** una línea con lo que se sabe del costo, a partir de los renglones recibidos con ese número de requerimiento y asignados a esta intervención:

| Situación | Con `COSTOS_VER` | Sin ese permiso |
|---|---|---|
| No llegó nada | Todavía no llegó la factura | Lo mismo |
| Llegó | Llegó la factura A 0003-00001542: $34.000 | Llegó la factura |
| Llegaron varios | Llegaron 3 comprobantes: $60.000, y se pueden desplegar | Llegaron 3 comprobantes |
| Llegó, y además hay algo por revisar | Suma "Hay 1 costo por revisar" | No se muestra |
| Lo único que llegó está por revisar | Llegó un costo y está por revisar | Lo mismo |

- "Todavía no llegó la factura" queda solo para cuando no llegó nada. El enlace a lo que está por revisar, solo con `REPUESTOS_GESTIONAR`. Cuenta también lo que no coincide con la intervención.
- Lo que fue al stock también llegó: "Llegó la factura A 0003-00001542: $34.000 (fue al stock)".
- No decir "completo": con el número solo no se sabe si falta otra factura.
- Un remito interno se nombra "remito interno", y una nota de crédito, por su nombre.
- La tarjeta dice una sola vez cuándo y a quién se mandó.

1.3. **El historial** dice "Llegó un costo del sistema contable", con el detalle de siempre.

## 2. "Costo pendiente" cuando la factura ya llegó

**Es un error, visto en el ensayo:** la intervención 29607 tiene su factura de $34.000 sumada, y al recibir el pedido dice "Costo pendiente" y "Falta llegar el costo de 1 repuesto".

Hoy un uso deja de estar pendiente solo si el renglón recibido tiene el mismo repuesto, o sea, si hay código. Sin códigos quedaría pendiente para siempre.

2.1. Para cada requerimiento, de los usos que salieron de él y siguen sin su costo por repuesto (**U**), y los renglones asignados a la intervención con ese requerimiento, de tipo Repuestos, `FC` o `RI`, que no tienen un repuesto reconocido (**R**):
- **R ≥ U:** ninguno está pendiente. Cada uso dice "Incluido en los costos del requerimiento 216";
- **R < U:** quedan pendientes U − R. Como no se sabe cuáles, cada uso dice "Costo sin identificar", y el aviso cuenta U − R;
- **R = 0:** "Costo pendiente", como hoy.

2.2. Vale igual en `costos_pendientes` de la intervención y de los reportes: **una sola función o vista**, no la cuenta repetida.

2.3. No cambia ningún importe, y no une el uso con el renglón: solo cambia lo que se avisa. Unirlos sigue siendo "Es este repuesto", en "Revisar".

## 3. Los textos de la intervención

3.1. **"Repuestos usados" vacío, con costos ya recibidos:** "Todavía no cargaste qué repuestos usaste." El "Total en repuestos" se saca de esa tarjeta con el circuito activado: el total está en "Costos".

3.2. Los renglones de datos no empiezan con "·" cuando falta el primer dato (hoy: "· Para el 05/01/2027 · prueba").

3.3. Con el circuito apagado, todo queda como hoy.

## 4. La respuesta por mail a administración

4.1. **El remitente lleva nombre:** "Sistema de Mantenimiento".

4.2. **El asunto dice el resultado,** sin tener que abrir el mail: "Costos recibidos: 1 comprobante por $34.000", "Costos recibidos, con 2 errores para corregir", "Este archivo ya estaba cargado", "No se pudo leer el archivo". Si el cambio de asunto rompe la respuesta en hilo, dejar el "Re:" y avisar.

   > Se dejó el "Re:": Gmail junta la respuesta con el mail original solo si el asunto es el mismo. El resultado va en la primera línea del mail.

4.3. **El mail va en HTML y en texto,** con el mismo aspecto que el del requerimiento. Primero una línea con lo que pasó, después el detalle:

> **Los costos se cargaron bien.**
>
> Archivo: costos-20261229-1000.csv
> 1 comprobante nuevo por $34.000
>
> | Intervención | Importe |
> |---|---|
> | N.º 29607, PRUEBA-01 prueba | $34.000 |
>
> No tenés que hacer nada más.

- Las intervenciones, para que se note un número mal puesto: solo lo que entró en ese archivo y quedó asignado. Hasta 10; si hay más, "y 4 intervenciones más". Lo que fue al stock, en su propia fila.
- La API suma `por_intervencion` a la respuesta de la importación. También se muestra al subir el archivo a mano.

4.4. **Siempre termina con qué tiene que hacer** quien lo mandó:

| Caso | Primera línea | Cierre |
|---|---|---|
| Todo bien | Los costos se cargaron bien. | No tenés que hacer nada más. |
| Ya estaba todo | Este archivo ya estaba cargado: no se cambió nada. | No tenés que hacer nada más. |
| Con errores | Se cargó una parte: hay 2 comprobantes para corregir. | Corregilos en el sistema contable y volvé a mandar el archivo. Lo que ya entró no se repite. |
| Rechazado | No se pudo leer el archivo. | Volvé a exportarlo del sistema contable, sin abrirlo en Excel. |
| Sin CSV, circuito apagado, muy grande | Lo de hoy | Lo de hoy |
| Algo por revisar | Se suma: "1 renglón lo va a revisar mantenimiento." | No cambia el cierre |
| Ya estaba con otros datos | Se suma, con el número del comprobante: "ya estaba cargada con otros datos y no se cambió" | Avisale a mantenimiento. |

- Con varios archivos en un mail, un bloque por archivo y un solo cierre: el del caso más grave.
- Al pie: "Este mail es automático: no lo respondas, porque nadie lo lee. Si algo no coincide, avisale a mantenimiento."
- **El mail del requerimiento dice a quién consultar,** antes de la firma. A dónde llega la respuesta y el CSV no cambian:
  - si quien hizo el pedido tiene email: "Si tenés una consulta, respondé este mail: le llega a Juan Pérez, que hizo el pedido.";
  - si no tiene: "No respondas este mail, porque nadie lo lee. Por consultas, hablá con Juan Pérez, que hizo el pedido."

4.5. **Todo lo que viene del mail o del archivo se escapa en el HTML:** nombre del archivo, máquina, proveedor y textos de error. Sin imágenes, sin links y sin scripts.

4.6. El rechazo a un remitente no autorizado sigue igual, con su texto general.

## 5. Pruebas

| ID | Caso |
|---|---|
| CL-01 | Un pedido sin código y su factura con otra descripción: al recibirlo y usarlo, cero pendientes y el mismo total |
| CL-02 | Dos usos y un renglón: 1 pendiente. Llega el otro: cero |
| CL-03 | Uno con código y uno sin código en el mismo requerimiento |
| CL-04 | Los reportes cuentan los mismos pendientes que la intervención |
| CL-05 | La factura antes de recibir: el pedido sigue "Pedido" y la intervención no cambia de estado |
| CL-06 | Sin `COSTOS_VER`, ningún importe en la respuesta de los requerimientos |
| CL-07 | `por_intervencion`: dos intervenciones, una por revisar y una al stock |
| CL-10 | Mail del requerimiento, si quien pidió tiene email: que se responda, y le llega |
| CL-11 | Si no tiene: que no se responda, y con quién hablar |

Del front, los textos de 1, 2 y 3. Del Worker, cada caso de 4.4 en HTML y en texto, el nombre del remitente, y un nombre de archivo con `<script>`, que tiene que salir escapado. Las pantallas a 390×844 y 1440×900, en claro y oscuro.

Suites: `test:costos-asignados`, `test:entrada-costos`, `test:importar-costos`, `test:solicitudes-compra`, `test:reportes`, `test:correo`, `test:front`, typecheck y build. **No se corre `test:todo`.** Si hay que cambiar una prueba existente, preguntar antes, por ID.

## 6. Documentación y entrega

- **D-050 — La factura no es la llegada del material**, con 1 y 2.
- Actualizar `docs/ensayo-circuito-compras.md` con las respuestas nuevas.

Tres commits: `feat(api): el estado del costo de cada requerimiento (D-050)`, `feat(correo): la respuesta dice a qué intervención fue cada costo` y `feat(front): el circuito de compras se entiende solo`.

No se empuja a `main`, no se mezcla con `feat/base-neon` y no se despliega.
