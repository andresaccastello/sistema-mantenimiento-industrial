# Etapa CO3 — Cada costo a su intervención

## 0. Por qué

Tercera parte del circuito. Lo que llega del sistema contable ya se guarda (CO2), pero no cambia nada. Ahora cada renglón **se asigna a su intervención y ese es su costo**.

**No hay costos estimados.** Con el circuito activado, mantenimiento carga qué usó y cuánto, sin importe. El costo aparece cuando llega la factura o el remito interno, y es el real.

**Requisito previo:** la CO2 (`25c0835`) y la revisión del celular, commiteadas y en verde. **Rama:** `feat/compras`.

Decisión nueva: **D-048**. Migración nueva: **036**. Pruebas: prefijos **CNC** y **M36**; de front, desde el primer número FE libre. Si alguno ya está usado, frenar y avisar.

"Con el circuito activado" es `estadoCompras().habilitado`. **Apagado, todo sigue exactamente como hoy.**

## 1. Las reglas

1.1. **El costo de una intervención = lo que ya sumaba + los renglones recibidos asignados a ella.** Con el circuito activado, lo primero es 0, salvo los repuestos con stock y los ajustes.

1.2. **Un uso de un repuesto sin stock se registra sin costo:** `costo_unitario_aplicado` en 0 y la marca `costo_por_recibir`. Vale para todos los caminos: a mano, al recibir un pedido y al marcar una tarea. Mandar un costo da 422 `COSTO_DEL_SISTEMA_CONTABLE`.

1.3. **Un repuesto con stock sigue como hoy:** el uso lleva el último costo conocido, que es lo que se pagó al comprarlo. Su factura no suma en la intervención (2, regla 3).

1.4. **Los costos a mano:** con el circuito activado solo se cargan **horas** (internas o de un externo, sin importe) y **ajustes**, con su motivo, como hoy. Servicio externo, transporte, otro, o mano de obra con importe: 409 `COSTO_DEL_SISTEMA_CONTABLE`. Llegan por el sistema contable. Si la base no permite horas de un externo con importe 0, frenar y avisar.

1.5. **Lo que ya estaba cargado con importe no se toca** y sigue sumando.

1.6. **Se asigna también con la intervención `FINALIZADA` o `CANCELADA`, sin reabrirla** y sin pedir `INTERVENCIONES_CORREGIR`. Es una excepción que vale solo para lo que llega del sistema contable, y queda en el historial.

1.7. **El renglón se asigna entero,** a una sola intervención. **Lo recibido no se edita** (D-047, 10): la asignación va en una tabla aparte.

1.8. **El orden no importa:** la factura puede llegar antes o después de cargar el uso. Lo automático se vuelve a evaluar cuando algo cambia; lo que decidió una persona se conserva.

1.9. Si el circuito se apaga, lo ya asignado sigue contando.

## 2. Cómo se clasifica un renglón

Queda en un estado: `ASIGNADO`, `PENDIENTE` (con su motivo), `STOCK` o `DESCARTADO`. **Solo suma lo `ASIGNADO`.** Se aplica la primera regla que corresponda:

| # | Caso | Queda |
|---|---|---|
| 1 | Una persona ya decidió (sección 3) | Lo que decidió |
| 2 | Sin intervención válida. Antes de darlo por perdido: si `requerimiento` es una solicitud del sistema, vale la intervención de esa solicitud | `PENDIENTE`, `SIN_INTERVENCION` |
| 3 | El repuesto **lleva stock** | `STOCK`: no suma y no mueve stock |
| 4 | Es un `RI` y en la misma intervención hay una `FC` con el mismo repuesto o el mismo `articulo_codigo` | `PENDIENTE`, `FACTURA_Y_REMITO` |
| 5 | La intervención tiene algo **cargado con importe** que puede ser lo mismo (1.5): un uso del mismo repuesto sin stock, o un costo externo del mismo proveedor | `PENDIENTE`, `POSIBLE_REPETIDO` |
| 6 | Es una `NC` que dejaría el total en negativo, porque no llegó su factura | `PENDIENTE`, `ESPERA_FACTURA` |
| 7 | Cualquier otro | `ASIGNADO` |

2.1. **Un artículo que no está en Repuestos se asigna igual:** el gasto es de la intervención, se conozca o no el repuesto.

2.2. **Nada de esto hace fallar una importación.** Lo pendiente por `ESPERA_FACTURA` y `FACTURA_Y_REMITO` se vuelve a evaluar solo en la próxima.

2.3. **El tipo del gasto:** "Repuestos" si tiene repuesto o `articulo_codigo`, o si es un `RI`. Si no, el del pedido del `requerimiento` con la misma descripción (sin mayúsculas, tildes ni espacios de más), si se encuentra. Si no, servicio externo. Se puede cambiar a mano.

2.4. **La fecha del gasto** es la del comprobante.

2.5. **El último costo del repuesto:** al asignar o pasar a `STOCK` una `FC` o un `RI` con repuesto, su `costo_unitario` pasa a ser el del comprobante, si ninguno con fecha posterior ya lo cambió. Origen nuevo en `repuesto_costos`: `COMPROBANTE`. Es informativo: con el circuito activado no se usa para calcular el costo de un uso sin stock.

## 3. Las decisiones de una persona

**Quién:** `COSTOS_REGISTRAR` y `REPUESTOS_GESTIONAR`, sobre intervenciones que puede ver. Sin permisos nuevos.

| Decisión | Qué hace |
|---|---|
| **Es de la intervención N.º…** | La asigna, y suma. En un `POSIBLE_REPETIDO` o un `FACTURA_Y_REMITO`, elegir la misma intervención quiere decir "es otro gasto" |
| **Cambiar el tipo** | Repuestos, servicio externo, transporte u otro |
| **Es este repuesto** | Lo une a un repuesto del catálogo. Si el renglón tiene `articulo_codigo` y el repuesto no tiene código del sistema contable, **ofrece guardarlo**: la próxima vez se reconoce solo |
| **No corresponde** | `DESCARTADO`, con motivo (al menos 5 caracteres). No suma |
| **Volver a automático** | Borra la decisión y se aplican las reglas |

- **Guardar un código,** ahí o en la ficha del repuesto, vuelve a evaluar los renglones con ese `articulo_codigo` que no tengan una decisión, en todas las intervenciones. Lo mismo si cambia "lleva stock".
- Una decisión que dejaría un total negativo: 409 `TOTAL_NEGATIVO`.
- **Cada cambio queda en el historial** de la intervención, automático o a mano: "Factura A 0003-00001542, Rulemán 6204: $34.000". Lo automático, a nombre del usuario del sistema. Si no cambia nada, no se escribe.

## 4. Base de datos

`database/migrations/036_asignar_costos.sql`, reaplicable.

- **`renglon_asignaciones`**, una por renglón (`renglon_id` clave primaria): `estado`, `motivo_pendiente`, `intervencion_id`, `repuesto_id`, `tipo_gasto`, `manual`, `motivo` (del descarte), `usuario_id` y `actualizado_en`. Con sus `CHECK` de coherencia y los índices para "por revisar" y por intervención.
- **`intervencion_repuestos.costo_por_recibir`:** booleano, `false` por omisión.
- **`repuesto_costos`:** el origen `COMPROBANTE`.
- **`v_gastos_intervencion`:** una fila por cada cosa que suma (usos, costos y renglones asignados), con intervención, tipo, importe, fecha, repuesto, proveedor, persona y horas. **Es el único lugar donde se suma:** la usan `recalcularCostosIntervencion` y los reportes de costos, repuestos y evolución, que hoy repiten la cuenta.
- Los renglones que ya existan quedan `PENDIENTE`, `SIN_PROCESAR`, y salen con "Volver a automático". En producción no hay ninguno.

## 5. API

5.1. **Un módulo puro decide la clasificación** (`compras/asignarCostos.ts`), con sus pruebas. Lo llama `recalcularCostosIntervencion`, así lo usan todos los caminos que ya existen.

5.2. **La importación asigna** en la misma transacción, y con `simular` muestra el resultado. La respuesta suma `asignados`, `por_revisar` y `al_stock`. IC-12 decía que los costos no cambian: ahora sí.

5.3. **El orden de los bloqueos, siempre el mismo:** el de la importación, las intervenciones por id y los repuestos por id. Hoy la importación toma cada intervención en el orden del archivo: hay que juntarlas y ordenarlas primero, para que no se trabe con alguien que está cargando un uso.

5.4. **Rutas:**

| Ruta | Qué hace |
|---|---|
| `GET /api/costos-recibidos/comprobantes` | Cada renglón suma su `asignacion`. Filtro nuevo: `estado` |
| `GET /api/costos-recibidos/por-revisar` | La cantidad y el importe por revisar |
| `GET /api/costos-recibidos/renglones/:id/opciones` | Hasta 10 intervenciones sugeridas, con el porqué: mismo proveedor o repuesto, abiertas o cerradas hasta 60 días antes del comprobante |
| `PUT /api/costos-recibidos/renglones/:id/asignacion` | Una decisión de la sección 3 |
| `DELETE /api/costos-recibidos/renglones/:id/asignacion` | Volver a automático |

5.5. **`GET /:id/costos` y `GET /:id/repuestos`** suman, sin sacar nada:
- `recibidos`: los renglones asignados y los que están por revisar, con su comprobante;
- por cada uso con `costo_por_recibir`, si su costo ya llegó: hay un renglón asignado a esa intervención con el mismo repuesto;
- `costos_pendientes`: cuántos usos esperan su costo. Un uso cargado como "Mantenimiento ya lo tenía" (`YA_DISPONIBLE`) no cuenta como pendiente.

Los importes, solo con el permiso de siempre.

5.6. **El reporte de compras** (D-029):
- una `FC`, `ND` o `NC` recibida **es una compra**, con su fecha, su proveedor y su comprobante, esté asignada, en stock o por revisar. Si el proveedor no está en el catálogo, con el nombre que vino. La máquina, la de su intervención;
- un `RI` **no es una compra**, y lo `DESCARTADO` tampoco cuenta;
- **un pedido que fue en un requerimiento deja de contar,** aunque haya entrado al stock: su compra es la factura. Los demás pedidos e ingresos, como hoy.

## 6. Pantallas

6.1. **La palabra "estimado" no aparece** con el circuito activado: "Costo total estimado" pasa a "Costo total".

6.2. **En la intervención:**
- **Repuestos usados:** sin campo de costo al cargarlos. Cada uno dice "Costo pendiente", el importe cuando llega, o "Sin costo" si mantenimiento ya lo tenía;
- **Costos:** lo recibido, con su comprobante, proveedor e importe; las horas; los ajustes; y el total. En lugar de "Agregar costo", "Agregar horas" y "Agregar ajuste";
- si hay costos pendientes: "Faltan llegar los costos de 2 repuestos". Si hay por revisar: "Hay 1 costo por revisar ($Z), que no está sumado", con enlace. Se ve también en una finalizada.

6.3. **"Costos recibidos":** cada renglón muestra su estado ("Intervención N.º 57", "Por revisar: no tiene intervención", "Al stock", "No corresponde"). La pestaña lleva la cantidad por revisar, y el filtro "Por revisar" va primero.

6.4. **"Revisar"** abre un diálogo: de qué intervención es (las sugeridas con su porqué, o buscando por número), el tipo y, **opcional**, qué repuesto es. Antes de confirmar muestra cómo queda el total: "Intervención N.º 57: de $52.000 a $55.000".

6.5. **En los reportes de costos y repuestos,** si en la selección hay usos esperando su costo: "Faltan llegar los costos de 8 repuestos usados: el total puede subir."

6.6. Un renglón de una intervención eliminada dice "N.º 58: eliminada" (corrige la CO2).

6.7. Con el modo simple apagado, todo se usa a 390 px sin correrse de costado (D-031). En claro y en oscuro.

## 7. Pruebas

En la rama de pruebas de Neon, con datos propios y genéricos.

**Puras, `test:asignar-costos`:** cada regla de la sección 2 y el tipo del gasto. Y **la del orden**: con una factura de dos renglones, un remito, un uso y una nota de crédito, aplicar los pasos en **todos** los órdenes posibles da siempre las mismas asignaciones y el mismo total.

**De la API, `test:costos-asignados` (CNC):**

| ID | Caso |
|---|---|
| CNC-01 | Un uso y después la factura, y al revés: el uso sin costo, y el total es el de la factura |
| CNC-02 | Con el circuito activado: un uso con costo, 422; un servicio externo a mano, 409; horas internas y externas y un ajuste, bien. Apagado, todo como hoy |
| CNC-03 | Un servicio y un artículo que no está en Repuestos se asignan solos, con su tipo |
| CNC-04 | "Es este repuesto" guardando el código: se unen también los renglones de otra intervención |
| CNC-05 | Factura y remito del mismo artículo: el remito, por revisar, en los dos órdenes |
| CNC-06 | Repuesto con stock: no suma, no mueve stock y actualiza el último costo |
| CNC-07 | Nota de crédito antes que su factura: espera, y se asigna sola al llegar |
| CNC-08 | Algo cargado con importe antes de activar el circuito: sigue sumando, y lo que puede ser lo mismo queda por revisar |
| CNC-09 | Intervención finalizada y cancelada: se asigna sin reabrir, con su historial |
| CNC-10 | Sin número pero con requerimiento: encuentra la intervención |
| CNC-11 | Cada decisión a mano, volver a automático, y la decisión que se conserva después de otra importación |
| CNC-12 | Permisos y alcance |
| CNC-13 | Importar mientras se carga un uso en la misma intervención: sin trabarse y con el total correcto |
| CNC-14 | Los reportes de costos, repuestos y evolución suman lo mismo que las intervenciones |
| CNC-15 | Reporte de compras: la factura cuenta una vez, el pedido del requerimiento no, el remito no |
| CNC-16 | Una preventiva completa: previstos pedidos, recibidos, tarea marcada y factura; el costo, una vez |
| CNC-17 | Importar dos veces lo mismo no cambia nada ni escribe historial |
| CNC-18 | `costos_pendientes`: antes, después de la factura, y con `YA_DISPONIBLE` |

**Los totales de hoy no cambian:** antes de empezar, guardar los costos de todas las intervenciones de la rama y los reportes de un período; después de la 036, tienen que dar igual.

**En verde sin cambios,** con el circuito apagado: `test:costos`, `test:repuestos`, `test:repuestos-intervenciones`, `test:pedidos-compras`, `test:preventivos`, `test:reportes`, y los reportes de evolución y preventivos. **Se autoriza ajustar,** solo en lo que cambia por esta etapa: IC-12, las SC que cargan un uso o reciben con costo, y los contratos del front. Si falla otra, frenar y avisar.

Además `test:migration-036`, `test:solicitudes-compra`, `test:importar-costos`, `test:front`, typecheck y build. Sumar la tabla a `scripts/run-all-tests.mjs`: pasan a ser 34. **No se corre `test:todo`.**

## 8. Documentación y entrega

- **D-048 — El costo es el real, cuando llega del sistema contable**: las secciones 1 a 3, y el porqué: un estimado se confunde con un costo, y corregirlo después obliga a decidir si la factura es lo mismo o es otra cosa. Anotar en la D-018, la D-019 y la D-029 qué cambia con el circuito activado.
- `docs/modelo-datos.md`: la tabla, la columna y la vista.

Cuatro commits en `feat/compras`, cada uno con el typecheck en verde:

1. `refactor(costos): una sola vista para sumar los gastos` (sin cambiar ningún resultado)
2. `feat(api): asignar los costos recibidos a su intervención (D-048)`
3. `feat(api): revisar los costos recibidos y reporte de compras`
4. `feat(front): el costo real de cada intervención`

No se empuja a `main`, no se mezcla con `feat/base-neon` y no se despliega.

**Informe:** las salidas tal cual, los hashes, la comparación de los totales antes y después, y los desvíos y dudas. Y **un ejemplo completo con números**: una intervención con dos usos y un servicio, la importación del ejemplo de `formatos-compras.md` y cómo quedó.

## 9. Ajustes después del informe (28/12)

La etapa está aprobada (`d3e8203`, `3559a67`, `c19aefb`, `a0547fe`). Dos ajustes, porque lo que viene del sistema contable lo escribe una persona.

9.1. **El tipo del gasto (2.3), con un paso más.** Si el renglón no tiene repuesto ni código, no es un `RI` y no hay un pedido con la misma descripción: cuando **todos** los pedidos de su `requerimiento` son materiales, es "Repuestos"; cuando son servicios o hay de los dos, servicio externo, como ahora. La descripción de una factura casi nunca es igual a la que escribió mantenimiento.

9.2. **Si el número de intervención y el requerimiento no coinciden,** el renglón no se asigna solo. Regla nueva, entre la 2 y la 3: tiene una intervención válida, su `requerimiento` es una solicitud del sistema con otra intervención, también válida, y son distintas → `PENDIENTE`, con el motivo nuevo `NO_COINCIDE` y sin intervención.
- En la pantalla: "Por revisar: dice N.º 57, pero el requerimiento 12 es de la N.º 60".
- En "Revisar", las dos van primero entre las sugeridas, con su porqué.
- La importación lo avisa, con la línea.
- Si una de las dos está eliminada, vale la otra, como ahora.
- El motivo se suma al `CHECK` de la 036, que todavía no está en producción y es reaplicable.

Pruebas: en `test:asignar-costos`, los tipos de 9.1 y la regla nueva, también dentro de la prueba del orden; `CNC-34`, un requerimiento con solo materiales y otro mezclado; `CNC-35`, los que no coinciden: por revisar, sin sumar en ninguna, y asignado al elegir. Si alguna prueba existente cambia por esto, avisar antes de tocarla.
