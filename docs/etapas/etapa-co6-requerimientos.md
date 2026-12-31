# Etapa CO6 — La pantalla de Requerimientos

## 0. Por qué

"Pedidos de repuestos" es una lista de renglones sueltos, de antes del circuito, y nadie la usa. El responsable necesita ver **qué pidió y todavía no llegó**, con el número que conoce administración.

**Rama:** `feat/compras`. **La tabla `pedidos_repuesto` no se toca:** un pedido es un renglón de un requerimiento. Cambia lo que se ve. Migración: **039**, solo para 4.2. Pruebas: prefijos **RQ** y **M39**; de front, desde el primer número libre.

## 1. Con el circuito activado

1.1. **Repuestos → "Requerimientos" reemplaza a "Pedidos".** Una fila por requerimiento: número, fecha, intervención y máquina, qué se pidió (los primeros dos renglones y "y 3 más"), quién lo pidió, y dos estados separados (D-050):

| Material o servicio | Factura |
|---|---|
| Esperando / Llegó una parte (2 de 5) / Completo / Cancelado | Todavía no llegó / Llegó, con el importe solo con `COSTOS_VER` / Por revisar |

El mail que falló o no salió se avisa en la fila, con "Reenviar".

Los renglones cancelados no cuentan en el total: de 5 renglones con uno cancelado y dos recibidos, "2 de 4". Con la intervención cancelada, lo que estaba abierto cuenta como cancelado. Si llegó una factura y otra está por revisar, se dicen las dos cosas: "Llegó" y "1 por revisar".

1.2. **Filtros:** Falta que llegue (el que abre), Falta la factura, Atrasados, Todos. Atrasado: algún renglón sin recibir con su "Para el" vencido. Búsqueda por número de requerimiento, de intervención, máquina y descripción. Paginado en la API, como los demás listados. "Falta la factura" no trae los cancelados, los que no salieron por mail ni los que tienen una por revisar.

1.3. **Al abrir uno:** sus renglones, con "Recibir" y "Marcar como realizado", los mismos diálogos de la intervención; sus comprobantes, con sus renglones; "Reenviar", "Descargar CSV" y el enlace a la intervención. **Reusar los componentes que ya existen,** sin copiarlos.

1.4. **Lo que no se mandó** no es un requerimiento: arriba, si hay, "3 pedidos sin enviar", con enlace a cada intervención.

1.5. **Los pedidos viejos, sin requerimiento** (de antes de activar el circuito) no se pierden: en "Todos", con "Sin requerimiento". Si están abiertos, también en "Falta que llegue" y en "Atrasados". Los que están "Por pedir" van arriba, en "sin enviar".

1.6. **La pestaña "Costos recibidos" queda como está.** Desde un requerimiento se llega a sus comprobantes, y desde un comprobante, a su requerimiento.

## 2. Con el circuito apagado

Todo sigue como hoy, con "Pedidos": es la lista simple para la empresa que no tiene a quién mandarle nada.

## 3. Los textos

Con el circuito activado, "pedido de repuestos" pasa a "requerimiento" en menús, títulos, avisos, estados vacíos, enlaces e Inicio. Un renglón se llama "renglón" o por lo que es. No cambian las rutas de la API ni los nombres internos. Las direcciones viejas de la pantalla siguen andando.

El reporte del tiempo de espera de repuestos no cambia sus números.

## 4. Un arreglo de la CO5

"Corregir", en un servicio realizado, permite cambiar también **quién vino y la fecha**, no solo las horas. Con las mismas reglas: se anula y se crea en un solo paso, con motivo si la intervención está finalizada.

- **Permisos:** quién vino y la fecha, los de pedir. Si el servicio tiene horas, o se cambian, también `COSTOS_REGISTRAR`. Con la intervención finalizada, además `INTERVENCIONES_CORREGIR`.
- El mail que ya salió no cambia y no se manda otro. El diálogo lo avisa.

### 4.1. Textos que quedaron de los materiales (ensayo del 30/12)

- **Un requerimiento solo con servicios** se titula "Requerimiento de servicio N.º 375" en el mail, el asunto y el historial. Con materiales y servicios, "Requerimiento de materiales y servicios".
- **El historial** dice "Esperando un servicio" cuando se espera solo un servicio, igual que la etiqueta de arriba. Hoy dice "Esperando repuestos".
- **Un servicio de cantidad 1** no lleva "× 1", y dice "Para hoy" en vez de "Llega hoy".
- **"Trabajo efectivo":** "sin contar las esperas", en vez de "sin contar la espera de repuestos".
- El título cuenta todos los renglones, también los ya realizados. Los mails y las observaciones ya guardados no cambian.
- **"Esperando un servicio" en el historial** lo calcula la API con lo que estaba abierto en ese momento. No se guarda nada.
- **Los dos mails suman la falla o el trabajo de la intervención,** debajo de la máquina ("Falla: …" en las correctivas, "Trabajo: …" en las preventivas, hasta 300 caracteres): administración tiene que entender para qué es. El CSV no cambia.

### 4.2. "¿Quién lo hizo?" ya no se pregunta: sale de lo cargado

Hoy es obligatorio elegir "Personal propio" o "Servicio externo", y muchas veces trabajaron los dos. Además repite lo que ya dicen los servicios.

- **Tres valores:** `INTERNA`, `EXTERNA` y `MIXTA` (nuevo, en el `CHECK`; migración 039, reaplicable). En pantalla: "Personal propio", "Servicio externo", "Personal propio y externo", también en el reporte y el CSV.
- **Con el circuito activado,** al finalizar y en "Resolver ahora" se saca "¿Quién lo hizo?" y queda **una sola pregunta, según lo cargado:**

| La intervención | Se pregunta | Resultado |
|---|---|---|
| No tiene servicios | ¿Trabajó alguien de afuera? No (por omisión) | `INTERNA` |
| Lo mismo, y la respuesta es Sí | Quién vino, y la de abajo | |
| Tiene un servicio, o marcado ahí mismo | ¿También trabajó gente de la empresa? | Sí: `MIXTA`. No: `EXTERNA` |

- **"Tiene un servicio":** uno realizado, o uno enviado y no cancelado, aunque no esté marcado como realizado. El aviso con "Marcar como realizado" sigue, y marcarlo después no cambia el valor.
- Con horas internas cargadas, la segunda no se pregunta: es `MIXTA`. Sin horas no se supone nada, y no viene contestada.
- **La API lo calcula,** con la misma definición. Sin servicios, `INTERNA` conteste lo que conteste. Con servicios y horas internas, `MIXTA`. Con servicios y sin horas, lo que se contesta: `EXTERNA` o `MIXTA`; `INTERNA` se toma como `MIXTA`, y sin respuesta, 422.
- **Después de finalizar,** siempre con su rastro en el historial:
  - un trabajo externo olvidado pasa `INTERNA` a `MIXTA`;
  - horas internas cargadas en una `EXTERNA` la pasan a `MIXTA`;
  - si se cancela el servicio y no queda otro, pasa a `INTERNA`.
- No hay una corrección a mano aparte: si se reabre, al volver a finalizar se contesta otra vez.
- **Con el circuito apagado** se sigue preguntando "¿Quién lo hizo?", con la tercera opción: "Los dos".
- **Los filtros y los reportes:** "Servicio externo" incluye las mixtas, y "Personal propio" también, porque los dos participaron. En Intervenciones hay un filtro nuevo, "¿Quién lo hizo?", en las cerradas y en su exportación. Donde se muestre un porcentaje que tiene que sumar 100, van las tres partes por separado. Revisar todo lo que lee `ejecucion` (listados, reportes, preventivos, exportaciones y duplicados) y listarlo en las dudas.
- Las intervenciones ya finalizadas no cambian.

## 5. Permisos y celular

Los mismos que hoy tiene "Pedidos" (`REPUESTOS_GESTIONAR`), y solo lo que `INTERVENCIONES_VER` deja ver. Sin `COSTOS_VER`, ningún importe en la respuesta de la API. En el celular, tarjetas, con el modo simple apagado.

## 6. Pruebas

| ID | Caso |
|---|---|
| RQ-01 | Estados: nada, una parte, completo y cancelado |
| RQ-02 | La factura llega antes: "Esperando" y "Llegó" a la vez |
| RQ-03 | Cada filtro, atrasados con la zona horaria de la empresa, y la búsqueda |
| RQ-04 | Servicio "ya vino": nace completo |
| RQ-05 | Sin `COSTOS_VER`, sin importes; por sectores |
| RQ-06 | Pedidos sin enviar y pedidos viejos sin requerimiento |
| RQ-07 | Circuito apagado: todo como hoy |
| RQ-08 | Corregir quién vino y la fecha, con las horas una sola vez en el reporte |
| RQ-10 | `ejecucion`: los tres resultados al finalizar y en "Resolver ahora", con horas internas, con un servicio cancelado y con uno olvidado; con uno enviado sin marcar, marcado después, y cancelado después de finalizar |
| RQ-11 | Filtros y reportes con mixtas: aparecen en los dos filtros y no se cuentan dos veces en un total |
| RQ-12 | Circuito apagado: se pregunta, con "Los dos" |
| RQ-09 | Paginado estable y sin una consulta por fila |
| RQ-13 | Los textos de 4.1: el nombre del requerimiento, la falla en el mail y "Esperando un servicio" en el historial |

Suites: las de compras, pedidos, servicios, costos, reportes, motor, cierres y preventivos, `test:front`, typecheck y build. Pantallas a 390×844 y 1440×900, en claro y oscuro. **No se corre `test:todo`.** Las pruebas existentes que haya que cambiar se preguntan antes, por ID: autorizadas SV-09, FE-214 y B-02 (b).

## 7. Entrega

**D-052 — El requerimiento reemplaza al pedido en pantalla** y **D-053 — Quién hizo el trabajo sale de lo cargado.** Commits separados de API y front en `feat/compras`. No se empuja, no se mezcla y no se despliega. Pensarlo para que un requerimiento **pueda no tener intervención**: es la próxima etapa (reponer stock), y no se construye acá.
