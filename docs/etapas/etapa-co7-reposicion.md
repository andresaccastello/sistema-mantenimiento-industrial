# Etapa CO7 — Reponer stock

## 0. Por qué

Para la empresa que tiene un depósito de repuestos: ver **qué falta y qué va a faltar**, y pedirlo sin que haya una intervención. GI-RE no maneja stock: para ella no tiene que cambiar nada.

**La regla (D-054): el stock de los repuestos de mantenimiento lo lleva este sistema.** El contable solo ve compras. Lo que ya está en stock se usa sin requerimiento y descuenta acá.

**Rama:** `feat/compras`. Migración: **040**. Pruebas: prefijos **ST** (API) y **M40**; de front, desde el primer número libre. Vale con el circuito activado; apagado, se ve la pantalla de reposición, sin "Pedir", y se puede recibir o cancelar lo que quedó.

## 1. La pantalla "Reposición"

1.1. **Una pestaña en Repuestos,** con los repuestos activos que llevan stock:

| Columna | Qué es |
|---|---|
| Hay | El disponible |
| Mínimo | El de la ficha |
| Ya pedido | Lo que falta recibir de requerimientos **para stock**, no cancelado. Lo pedido para una intervención no va acá |
| Próximos preventivos | Lo previsto y todavía sin usar en los próximos 30 días (se puede elegir 60 o 90) |
| Va a quedar | Hay + Ya pedido − Próximos preventivos |
| Pedir | Mínimo − Va a quedar, si es mayor que 0 |

1.2. **Próximos preventivos** suma las preventivas abiertas, con sus tareas sin hacer, y las que los planes activos van a generar en el período, **con la misma proyección del calendario**, que no se reescribe. No cuenta dos veces: una tarea con su preventiva abierta no se proyecta otra vez, y lo ya pedido para esa intervención se resta de lo previsto en ella, sin bajar de 0. Las preventivas vencidas que todavía no tienen su intervención cuentan.

- **Planes por uso:** cuenta solo la próxima vez. La fecha es estimada y se dice, y también cuántos planes todavía no tienen fecha.
- **Sectores:** se suman los de todos; el enlace aparece solo si la persona puede ver ese sector.

1.3. **Filtros:** Hay que pedir (el que abre: "Pedir" mayor que 0), Bajo el mínimo, Quedan justos por los preventivos (hoy bien, pero van a quedar bajo el mínimo), Todos. Con búsqueda, y al abrir una fila, de dónde sale cada número, con enlaces.

- **Bajo el mínimo es tener menos.** Con exactamente el mínimo dice "Justo en el mínimo" y aparece en "Todos". La ficha del repuesto no cambia.

1.4. **"Pedir lo marcado":** se eligen filas, se corrige la cantidad y el proveedor sugerido, y sale **un solo requerimiento**. Los que se dejan sin mínimo en la ficha se muestran con "Sin mínimo", y no se sugiere cantidad salvo que falte para los preventivos.

## 2. Un requerimiento sin intervención

2.1. **Migración 040:** `intervencion_id` puede ser nulo en `solicitudes_compra` y en `pedidos_repuesto`. Sin intervención, un renglón solo puede ser `MATERIAL`, con un repuesto del catálogo que lleve stock. La base también lo controla.

- **Rutas:** la consulta, en `/api/repuestos/reposicion`; pedir, reenviar, recibir y cancelar, en `/api/requerimientos`.
- **Permiso:** `REPUESTOS_GESTIONAR` para todo. Quien no tiene `INTERVENCIONES_VER` ve en Requerimientos solo los que son para stock.
- **Un repuesto con un pedido para stock abierto** no puede dejar de llevar stock: 409.

2.2. **El mail** se titula "Requerimiento para stock N.º 400". En lugar de máquina y falla: "Es para reponer stock: no lleva número de intervención. Al cargar la factura, anotá el requerimiento 400."

2.3. **El CSV conserva las 16 columnas,** con `intervencion` y `maquina` vacías. En `docs/formatos-compras.md`, las dos dejan de ser obligatorias.

2.4. En "Requerimientos" dice "Para stock" donde va la intervención, y tiene su filtro.

## 3. Recibir

3.1. **El stock sube solo cuando una persona recibe el material.** Ni la factura ni un remito lo mueven (D-050).

3.2. **Si llega menos,** se carga cuánto llegó y se elige: "El resto sigue pendiente" (por omisión) o "El resto no viene". **Solo para stock:** en una intervención obligaría a cambiar cómo se recibe hoy.

- **Cada parte es un ingreso,** en una tabla de recepciones de la 040. El renglón no se parte.
- **"El resto no viene"** lo cierra como recibido con lo que llegó. Guarda quién y cuándo, y no pide motivo.
- **Si llega de más,** se acepta con una confirmación.

3.3. El ingreso usa el movimiento de stock que ya existe, unido a su renglón. Con el circuito activado no se pide costo.

## 4. La factura

4.1. Un renglón con un `requerimiento` para stock y sin `intervencion` queda en estado `STOCK`, aunque no traiga código. No suma en ninguna intervención.

4.2. **El último costo** se actualiza si se reconoce el repuesto: por código o, si el requerimiento tiene un solo renglón y la factura también, por ser el único. Si no se reconoce, queda "Al stock, falta decir qué repuesto es", y se elige en "Revisar". No frena nada.

- **Es una marca nueva.** Aparece en el filtro "Por revisar", pero no suma en la cantidad pendiente. La restricción también va en la 036.
- **Un flete o un servicio** de esa factura va a `STOCK` con su tipo de gasto, sin cambiar ningún costo y sin pedir un repuesto.
- **El código de un repuesto que no lleva stock** también queda en "falta decir qué repuesto es".
- **"El único renglón"** cuenta solo los de material, y no vale para una nota de crédito.

4.3. Si trae un número de intervención y su requerimiento es para stock: `NO_COINCIDE`. En "Revisar" se elige entre esa intervención y "Es para stock".

4.4. La respuesta por mail lo muestra en su fila, "Para stock". En la aplicación sigue diciendo "Al stock".

4.5. **El uso toma el último costo que haya al usarlo.** Si se usa antes de que llegue la factura, lleva el anterior: no se recalcula. Se dice en la ayuda de la pantalla.

4.6. **Usar un repuesto que lleva stock no pide el motivo** de cargar sin requerimiento: sale del depósito. En los que no llevan stock sigue igual (CO1, 8.3).

## 5. Lo que no entra

La carga inicial desde el contable, varios depósitos, ubicaciones, lotes, stock valorizado y órdenes de compra. Quedan en la tesis como mejoras futuras.

**Pendiente, para otra etapa:** que el aviso de "Stock bajo" diga si ya hay algo pedido.

## 6. Pruebas

| ID | Caso |
|---|---|
| ST-01 | Las columnas, con un ejemplo de cada filtro |
| ST-02 | Preventivos: abiertos, proyectados, por uso; sin contar dos veces |
| ST-03 | Lo ya pedido baja la sugerencia, y al cancelar vuelve |
| ST-04 | Pedir varios: un requerimiento, un mail y el CSV sin intervención |
| ST-05 | La base y la API rechazan sin intervención un servicio, un texto libre o un repuesto sin stock |
| ST-06 | Recibir todo y en partes: el stock sube una sola vez por lo recibido |
| ST-07 | Factura antes y después de recibir: el stock no se mueve y el costo se actualiza |
| ST-08 | Factura sin código, con uno y con varios renglones; con una intervención equivocada |
| ST-09 | Usar del stock no crea ningún requerimiento |
| ST-10 | Permisos y sectores: un requerimiento para stock lo ve quien gestiona repuestos |
| ST-11 | Sin ningún repuesto con stock: la pestaña explica para qué sirve, y nada más cambia |
| ST-12 | La consulta no hace una vuelta a la base por repuesto |
| ST-13 | Usar un repuesto que lleva stock no pide el motivo; en los demás sigue igual |

Suites: las de compras, repuestos, stock, costos, preventivos, calendario y reportes, `test:correo`, `test:front`, typecheck y build. Pantallas a 390×844 y 1440×900, en claro y oscuro. **No se corre `test:todo`.** Las pruebas existentes que haya que cambiar se preguntan antes, por ID. Autorizadas: **P-27** (de 3 s a 10 s, en su propio commit), **CW-13** y **M34-02** (`intervencion_id` acepta nulos).

## 7. Entrega

**D-054 — El stock de mantenimiento lo lleva este sistema.** Commits separados de API y front en `feat/compras`. No se empuja, no se mezcla y no se despliega.
