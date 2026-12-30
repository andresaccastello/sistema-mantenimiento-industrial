# Etapa CO5 — Los servicios de terceros

## 0. Por qué

En el ensayo se vio que un trabajo externo se puede cargar en dos lugares que no se hablan: como **servicio pedido** (manda mail, no tiene horas) y como **horas externas** (tiene horas, dice que el costo llega del sistema contable, y no le avisa a nadie). Queda **un solo camino: el requerimiento.**

**Rama:** `feat/compras`. Migración: **038** (quién hizo el servicio, y sus horas unidas al pedido), con el mismo cambio en la **017** para que siga siendo reaplicable. Pruebas: prefijos **SV** (API) y **M38**; de front, desde el primer número libre. **Todo vale solo con el circuito activado:** apagado, las horas externas y los costos se cargan a mano, como hoy.

## 1. Las reglas

1.1. **Todo trabajo de un tercero va en un requerimiento,** con un renglón `SERVICIO`. En "Pedir materiales o servicios", el servicio pregunta: **¿Ya se hizo?**
- **No, hay que conseguirlo** (por omisión): como hoy. El proveedor es sugerido y la intervención puede quedar esperando.
- **Sí, ya vino:** pide **quién vino** (obligatorio: del catálogo o texto libre), la fecha (hoy por omisión) y las **horas** (opcional). El pedido nace enviado y realizado. No ofrece dejar la intervención en espera.
  - Está solo en el diálogo hasta que se envía. Si se cierra sin enviar, **se pide confirmación** antes de perderlo.
  - Un nombre libre no crea un proveedor: se ve por su nombre en Costos y en el reporte de horas, sin ficha.

Con la intervención **finalizada** se cargan solo trabajos ya hechos, con `INTERVENCIONES_CORREGIR` y un motivo.

1.2. **Las horas se cargan al marcar el servicio como realizado:** fecha, quién lo hizo (viene el sugerido; se puede cambiar) y horas, opcionales: un rebobinado en un taller no tiene horas. Se pueden corregir después, con motivo si la intervención está finalizada, según las reglas que ya hay para las horas: corregir anula el renglón y crea otro.
- **Permisos:** marcarlo lleva el de pedir. Las horas, además, `COSTOS_REGISTRAR` (y `INTERVENCIONES_CORREGIR` si está finalizada); sin él, el campo no se muestra.
- Quién lo hizo es obligatorio: si no se dice, vale el sugerido; si no hay, 422.
- Un servicio **sin enviar** no se marca como realizado: 409 `SERVICIO_SIN_ENVIAR`.

1.3. **La factura puede llegar antes o después** de marcarlo realizado: son cosas independientes (D-050).

1.4. **Las horas externas se guardan donde ya están,** como mano de obra externa sin importe, unidas a su pedido. Así los reportes de horas no cambian, y no se cuentan dos veces.

1.5. **"Agregar horas" es solo para gente de la empresa:** se saca "Externa". Abajo, "¿Trabajó alguien de afuera? Cargalo como servicio", que abre el diálogo con el servicio ya elegido. La API rechaza todas las horas externas sueltas con 422 `USAR_REQUERIMIENTO`. Las que ya existen se ven y se anulan igual que hoy.

1.6. **Dos o más requerimientos en una intervención** ya se puede: que quede con una prueba.

## 2. El mail

2.1. Un servicio ya hecho se distingue en el mail, en su propia parte:

> **Trabajos ya realizados: no hay que contratarlos**
> Rodríguez Electricidad, 28/12/2026, 5 horas: cambio de contactor.
> Cuando llegue la factura, cargala con la **intervención N.º 57**.

2.2. Si en el requerimiento todo está hecho, el asunto dice "Trabajo ya realizado" en vez de "Requerimiento de materiales", con su número.

2.3. **El CSV conserva sus 16 columnas:** Daniel ya tiene el formato. El renglón va con tipo `S`, el proveedor en su columna, y la observación empieza con "YA REALIZADO". Sumarlo a `docs/formatos-compras.md`.

2.4. Las horas cargadas después de enviar no mandan otro mail.

2.5. En un requerimiento mixto, lo ya hecho va solo en su parte del mail, y en el CSV va después de lo que hay que conseguir. Si todo está hecho, el mail no lleva "Qué se necesita".

## 3. Al finalizar

Si la intervención no tiene ningún servicio, el diálogo de finalizar suma **"¿Trabajó alguien de afuera?"**: No (por omisión) o Sí. Con Sí, pide lo mismo que 1.1, y el aviso sale al finalizar. No es obligatorio, y no se muestra a quien no puede pedir materiales. Elegir "Servicio externo" en "¿Quién lo hizo?" la pone en Sí, y se puede volver a No.

**"Resolver ahora"** hace la misma pregunta, con las mismas reglas.

Si queda un servicio pedido sin marcar como realizado, se avisa ahí mismo, con las horas para completarlo. No impide finalizar, al revés que un material o algo sin enviar, que lo siguen impidiendo (D-029).

## 4. Pantallas

- En "Materiales y servicios", el servicio dice "Realizado el 28/12 por Rodríguez Electricidad, 5 h".
- La intervención no dice "Esperando repuestos" si lo que espera es solo un servicio: "Esperando un servicio". Es el mismo estado, cambia el texto en el detalle. La lista, el tablero y el filtro siguen diciendo "Esperando repuestos".
- Funciona en el modo simple del celular, para quien ya puede pedir materiales.

## 5. Pruebas

| ID | Caso |
|---|---|
| SV-01 | Pedir, llega la factura, marcar realizado con horas: un solo costo y las horas en el reporte |
| SV-02 | Lo mismo, con la factura después |
| SV-03 | Ya hecho: nace realizado, sale el mail, no espera |
| SV-04 | Ya hecho sin decir quién: 422. Sin horas: pasa |
| SV-05 | Horas externas sueltas: 422 con el circuito, como hoy sin él |
| SV-06 | Corregir y anular las horas de un servicio |
| SV-07 | Finalizar con "Sí": un requerimiento y un mail. Con "No": nada |
| SV-08 | Dos requerimientos en una intervención, cada uno con su factura |
| SV-09 | El CSV: 16 columnas, `S` y "YA REALIZADO" |
| SV-10 | Permisos: los de pedir y registrar costos, como hoy |

Suites: las de compras, costos, reportes, finalización, `test:correo`, `test:front`, typecheck y build. **No se corre `test:todo`.** Las pruebas existentes que haya que cambiar se preguntan antes, por ID. Autorizadas: CNC-02, FE-232, FE-219, FE-55 y el pedido de ejemplo de `solicitudesCompra.test.ts`.

## 6. Entrega

**D-051 — Los trabajos de terceros van por requerimiento.** Commits separados de API y front en `feat/compras`. No se empuja, no se mezcla y no se despliega. Los datos del ensayo (29607, 29807 y 29808) no se tocan: si alguna regla los deja raros, avisar.
