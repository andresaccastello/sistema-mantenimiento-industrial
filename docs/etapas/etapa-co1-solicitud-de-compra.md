# Etapa CO1 — Solicitud de compra por mail

## 0. Por qué

Primera parte del circuito con el sistema contable. Hoy el pedido de repuesto es una anotación de mantenimiento para mantenimiento: administración, que es la que compra, no se entera. Administración no entra al sistema, así que **la solicitud le llega por mail**, con un texto legible y un CSV que el sistema contable puede importar. El número de intervención viaja en el CSV y es lo que después va a unir la factura con el trabajo.

Las tres partes:

| Etapa | Qué hace |
|---|---|
| **CO1 (esta)** | Mantenimiento arma la solicitud y sale por mail a compras |
| CO2 | El sistema recibe por mail las facturas que exporta el sistema contable |
| CO3 | Cada renglón de factura se imputa a su intervención y confirma el costo |

**Requisito previo:** commit `c4807ae` (`feat/base-neon`).

Decisión nueva: **D-046**. Migración nueva: **034**. Pruebas de front: desde el primer número FE libre. Si alguno ya está usado, frenar y avisar.

**Rama:** esta etapa va en una rama nueva, **`feat/compras`**, creada desde `feat/base-neon`. Es una excepción a la regla 2 de `CLAUDE.md`. No se mezcla con `feat/base-neon` ni con `main`: así una corrección urgente se puede publicar sin esto.

**La función nace apagada.** Sin el email de compras cargado, todo se ve y funciona exactamente como hoy.

**Nada específico de una empresa ni de un sistema contable:** en el código y en las pantallas se dice "compras" y "sistema contable".

## 1. Las reglas

1.1. **La solicitud agrupa pedidos** de una misma intervención. No reemplaza al pedido: cada renglón de la solicitud es un pedido de `pedidos_repuesto`.

1.2. **Está habilitada** si hay email de compras configurado y el transporte de correo está configurado (`estadoEmail().configurado`). No depende de que el canal EMAIL de los avisos esté activo: la solicitud no es un aviso.

1.3. **Quién la manda:** quien hoy puede gestionar los pedidos de esa intervención (`validarAutorizacionPedidos`), con la intervención EN_PROCESO o EN_ESPERA_REPUESTOS. **Sin permisos nuevos.**

1.4. **Qué se puede pedir:** materiales (del catálogo o texto libre) y **servicios** de un tercero. Un servicio es siempre texto libre, nunca entra al stock ni se carga como repuesto usado.

1.5. **El proveedor es una sugerencia.** Lo elige compras. En la pantalla y en el mail dice "Proveedor sugerido".

1.6. **Al enviarla,** cada pedido pasa a PEDIDO con `pedido_en` = hoy (`hoy_instalacion()`) y queda unido a la solicitud. Un pedido va en una sola solicitud.

1.7. **Lo enviado no se cambia.** En un pedido ya solicitado solo se pueden editar `esperado_para` y `observacion`; cambiar otra cosa: 409 `PEDIDO_YA_SOLICITADO`. Para corregirlo, se cancela y se pide de nuevo.

1.8. **Cancelar un pedido ya solicitado** se puede, como hoy. No manda otro mail: el diálogo avisa "Compras ya recibió este pedido. Avisales que no lo compren."

1.9. **Lo que se mandó queda guardado:** el texto y el CSV se guardan al crear la solicitud, y todo reenvío manda exactamente lo mismo, con el mismo número.

## 2. Base de datos

`database/migrations/034_solicitudes_compra.sql`, reaplicable.

**Tabla `solicitudes_compra`:**
- `id` (es el número de solicitud), `intervencion_id` (FK, con índice);
- `destino` y `responder_a` (nulo), los emails con los que se mandó;
- `asunto`, `texto`, `csv` (no nulos), `observacion` (nula, hasta 500);
- `estado_envio`: `PENDIENTE`, `ENVIADO` o `ERROR`, por omisión `PENDIENTE`;
- `intentos` (0 o más), `ultimo_error`, `proximo_intento_en`, `enviado_en` (no nulo si es `ENVIADO`);
- `creado_por_usuario_id` (FK), `creado_en`.

**Columnas nuevas:**

| Tabla | Columna | Detalle |
|---|---|---|
| `pedidos_repuesto` | `solicitud_id` | FK nula a `solicitudes_compra`, con índice |
| `pedidos_repuesto` | `tipo` | `MATERIAL` o `SERVICIO`, no nula, por omisión `MATERIAL`. Un `SERVICIO` lleva `repuesto_id`, `movimiento_id` y `consumo_id` en nulo |
| `repuestos` | `codigo_externo` | `VARCHAR(40)` nula, único igual que en `proveedores` (`upper(trim())`, parcial) |
| `configuracion_sistema` | `compras_email` | `VARCHAR(150)` nula, con el mismo `CHECK` de formato que `proveedores.email` |

## 3. API

### 3.1 Configuración

`GET` y `PUT /api/configuracion/compras`, con `CONFIGURACION_GESTIONAR`: `{ "email": "…" | null }`. El `GET` suma `correo_configurado`. El cambio queda en el log, como la identidad.

### 3.2 Repuestos

`codigo_externo` en el alta, la edición, el detalle y el listado de repuestos, con las mismas reglas y errores que ya tiene en proveedores (409 si se repite). La búsqueda del listado también lo mira.

### 3.3 Pedidos

- `POST /:id/pedidos` acepta `tipo`. Un `SERVICIO` con `repuesto_id`: 422 `DATOS_INVALIDOS`.
- `PATCH`: la regla 1.7. No se puede cambiar el `tipo`.
- `recibir` un `SERVICIO`: solo fecha, comprobante y costo. Con `ingresar_stock`, `usar` o `repuesto_id`: 422 `DATOS_INVALIDOS`.
- Las respuestas de los pedidos suman `tipo` y `solicitud` (`{ id, estado_envio, enviado_en }` o `null`).

### 3.4 Solicitudes

| Ruta | Qué hace |
|---|---|
| `GET /api/intervenciones/:id/solicitudes` | `habilitado`, `puede_solicitar` y las solicitudes de la intervención, con quién, cuándo, estado del envío y cantidad de renglones. Sin el texto ni el CSV. |
| `GET /api/intervenciones/:id/solicitudes/borrador` | Lo que se puede pedir ahora (3.5). |
| `POST /api/intervenciones/:id/solicitudes` | Crea y manda. 201 con la solicitud y su `estado_envio`. |
| `POST /api/intervenciones/:id/solicitudes/:sid/reenviar` | Vuelve a mandar la misma. |
| `GET /api/intervenciones/:id/solicitudes/:sid/csv` | Baja el CSV guardado. |

Con el alcance de siempre: una intervención que el usuario no puede ver da 404. Deshabilitada (1.2), las que crean o mandan dan 409 `COMPRAS_NO_CONFIGURADO`.

### 3.5 El borrador

- **`pedidos`:** los de la intervención en PENDIENTE y sin solicitud.
- **`previstos`:** en una preventiva, los repuestos previstos de las tareas sin hacer y sin `consumo_id`, sumados por repuesto. Se resta lo que ya está en pedidos no cancelados de la misma intervención y, si el repuesto lleva stock, lo que hay disponible. Solo aparece lo que falta. Cada uno con el proveedor del repuesto, si tiene.

### 3.6 Crear

Cuerpo: `{ "pedido_ids": [], "previstos": [{ "repuesto_id", "cantidad", "proveedor_id" }], "observacion" }`. Entre los dos, de 1 a 50 renglones; sin repetidos.

En **una transacción**: bloquear la intervención, bloquear los pedidos (`FOR UPDATE`), controlar que sean de la intervención, estén PENDIENTE y sin solicitud (si no, 409 `PEDIDO_YA_SOLICITADO` o 409 `PEDIDO_CERRADO`), crear los pedidos de los previstos, crear la solicitud con el texto y el CSV ya armados, y pasar los pedidos a PEDIDO. Si un `esperado_para` quedó antes de hoy: 422 `DATOS_INVALIDOS`, diciendo cuál.

Dos envíos a la vez con el mismo pedido: entra uno solo.

### 3.7 El envío

- **Después del `COMMIT` y antes de responder,** con `TIEMPOS_SMTP_PEDIDO`, igual que la D-042. Nunca en segundo plano.
- **Si falla, la solicitud queda creada igual**, en `PENDIENTE`, y la respuesta lo dice. La reintenta el disparador que ya corre una vez por hora: `POST /api/avisos/procesar` suma las solicitudes pendientes, con los mismos tiempos entre intentos que los avisos. A los 5 intentos, `ERROR`. Si esta parte falla, el resto del disparador sigue igual, y su respuesta no cambia de forma.
- **No vence a las 24 horas,** a diferencia de los avisos.
- Cada envío toma su fila con `FOR UPDATE SKIP LOCKED`. El error se guarda con `sanitizarError`.
- **Reenviar** sirve en cualquier estado. Con `ENVIADO`, manda otra vez y actualiza `enviado_en`; si falla, sigue `ENVIADO` y la respuesta avisa.
- `transporteEmail.ts` suma dos campos **opcionales** al mensaje: `responderA` y `adjuntos` (`nombre`, `contenido`, `tipo`). Nodemailer ya los soporta: **sin dependencias nuevas.** El transporte simulado los guarda.
- `responder_a` es el email de quien la manda, si tiene: así, si compras responde el mail, le llega a esa persona.

### 3.8 El mail

Asunto: `Solicitud de compra N.º 12 — Intervención N.º 57 — PIN-01`

El texto, legible sin abrir el adjunto (y su versión HTML, con los renglones en una tabla y todo escapado):
- quién la pide, la máquina (código y nombre) y el sector;
- los renglones: qué, cantidad y unidad (entre paréntesis: "4 (unidad)"; el CSV no cambia), código del sistema contable, tipo si es un servicio, proveedor sugerido y para cuándo;
- la observación de cada renglón y la general;
- "Al cargar la orden de compra, anotá el número de intervención: **57**. Sirve para que la factura se asocie sola.";
- "El archivo adjunto se importa en el sistema contable. Importalo como llegó, sin abrirlo y guardarlo en Excel.";
- la firma, como en los avisos.

**Sin links al sistema:** compras no entra.

### 3.9 El CSV

Es el formato de `docs/formatos-compras.md`, sección 1, al pie de la letra. Se arma en un módulo aparte y puro (`backend/functions/compras/csvSolicitud.ts`), con sus pruebas. Se guarda en la base como texto y se convierte a Windows-1252 al adjuntarlo y al bajarlo.

## 4. Pantallas

4.1. **Configuración:** una tarjeta "Compras" con el email y la ayuda "Ahí llegan las solicitudes de compra. Si lo dejás vacío, la función queda apagada." Si el correo no está configurado, lo dice.

4.2. **Ficha y alta de repuesto:** el campo "Código en el sistema contable", al lado del código. En proveedores ya está: que los dos se llamen igual.

4.3. **Bloque de la intervención.** Lo de 4.3 a 4.6 vale solo con la función habilitada; deshabilitada, todo sigue como hoy.
- Se titula **"Materiales y servicios"**.
- **Un solo botón, "Pedir a compras"**, que abre el diálogo de 4.4. Reemplaza a "Agregar pedido" y se muestra siempre que se pueda solicitar, aunque no haya nada cargado.
- Lo que quedó cargado sin mandar dice "Sin enviar". Cada pedido solicitado muestra "Solicitud N.º 12" y el estado del envío.
- Debajo, las solicitudes mandadas, con "Reenviar" y "Descargar CSV". Una en `PENDIENTE` dice "Todavía no salió; se reintenta sola". Una en `ERROR`, en rojo, "No se pudo mandar", con "Reenviar".
- **"Repuestos usados" no cambia:** se puede cargar un uso sin pedido previo.

4.4. **El diálogo "Pedir a compras":**
- los pedidos sin enviar y los previstos que faltan, todos marcados, con su cantidad y su proveedor sugerido. En los previstos, cantidad y proveedor se pueden cambiar;
- **"Agregar renglón"**, que usa el alta de pedido que ya existe, con "¿Qué necesitás?": **Repuesto o material** / **Servicio de un tercero**. "Proveedor" pasa a "Proveedor sugerido", y "Fecha de pedido" no se muestra: la pone el envío;
- si se cierra sin enviar, los renglones agregados quedan "Sin enviar" y vuelven a aparecer al abrirlo;
- la observación;
- un aviso, sin frenar, si hay repuestos sin código: "2 renglones no tienen código del sistema contable: compras los va a tener que elegir a mano";
- a qué dirección sale;
- el botón "Enviar a compras (3)", deshabilitado sin renglones marcados.

4.5. **La pregunta de la espera** (PC1, 6.1) no aparece al cargar cada renglón: aparece **una vez, después de enviar** la solicitud. Sigue siendo una pregunta, con "Sí, esperar" como botón principal: a veces se pide algo y se sigue trabajando.

4.6. **Al recibir** no se muestran el costo ni el comprobante: mantenimiento no carga facturas, y ese dato lo trae la CO3. Vale en el bloque de la intervención y también en Repuestos → Pedidos; para saberlo, `GET /api/configuracion/publica` suma `compras_habilitado`. Deshabilitada, los dos siguen como hoy. La API los sigue aceptando como opcionales. En un servicio, el diálogo muestra solo la fecha, y el botón dice "Marcar como realizado".

4.7. A 390 px nada se corre de costado. En claro y en oscuro se lee bien. Lo nuevo va en componentes aparte.

## 5. Pruebas

Solo en la rama de pruebas de Neon, con `EMAIL_TRANSPORTE=simulado`. **Nunca se manda un mail de verdad.** Datos propios y genéricos. La prueba que cargue `compras_email` lo deja como estaba, también si falla.

En `backend/tests/solicitudes_compra.test.ts`, con el script `test:solicitudes-compra`:

| ID | Caso |
|---|---|
| CO-01 | Sin email de compras: `habilitado: false`, 409 al crear, y los pedidos funcionan como hoy |
| CO-02 | Dos pedidos y una observación: 201, un solo mail simulado con destino, `responderA`, asunto y adjunto correctos; pedidos en PEDIDO con fecha de hoy y la solicitud |
| CO-03 | El CSV del mail, el que se baja y el guardado son iguales, y cumplen el formato byte por byte |
| CO-04 | Previstos de una preventiva: suma por repuesto, resta lo pedido y el stock, no propone lo ya usado ni las tareas hechas; al enviar, crea los pedidos |
| CO-05 | Un servicio: se pide, va con tipo `S`, se recibe sin stock ni uso. Con `repuesto_id`, `usar` o `ingresar_stock`: 422 |
| CO-06 | El correo falla: 201 con `PENDIENTE`; el disparador la manda después; a los 5 intentos, `ERROR`; "Reenviar" la recupera |
| CO-07 | Reenviar una enviada: mismo número y mismo CSV, aunque el repuesto haya cambiado de nombre |
| CO-08 | Editar un pedido solicitado: fecha esperada sí, cantidad no (409) |
| CO-09 | Dos envíos a la vez con el mismo pedido: uno 201 y otro 409, un solo mail |
| CO-10 | Permisos y alcance: operario y consulta no; intervención ajena, 404; finalizada, 409 |
| CO-11 | Pedido de otra intervención, repetido, cancelado o sin renglones: rechazado, y no queda nada a medias |
| CO-12 | `codigo_externo` de repuesto: alta, edición, repetido (409) y búsqueda |
| CO-13 | Configuración de compras: permiso, email inválido y borrado |
| CO-14 | Un error en las solicitudes no frena los avisos del disparador |

Además: `test:migration-034` (aplicar dos veces, los `CHECK` y el único), las pruebas puras del CSV y las de `lib/` del front.

**Existentes que tienen que seguir en verde sin cambios:** `test:pedidos-compras`, `test:repuestos-intervenciones`, `test:repuestos`, `test:avisos`, `test:envio-al-momento`, `test:reportes`, más `test:front`, typecheck y build. Si el nombre de algún script es otro, usar el que figure en `package.json`. No se modifica ninguna sin autorización por ID.

Sumar `solicitudes_compra` a las tablas que controla `scripts/run-all-tests.mjs`: pasan a ser 30.

**`test:todo` no se corre en esta etapa:** se corre al terminar las tres partes, o cuando lo pida Andrés.

## 6. Documentación

- `docs/decisiones.md`, **D-046 — Solicitud de compra por mail**: las reglas de 1 y el porqué del mail (compras no entra al sistema, y el sistema contable es de escritorio, en una red local, sin API).
- `docs/modelo-datos.md`: la tabla y las columnas nuevas.
- `docs/formatos-compras.md`: ya está escrito. Va en el commit, sin cambios.

## 7. Entrega

Dos commits en `feat/compras`, y cada uno pasa el typecheck:

1. `feat(api): solicitud de compra por mail con CSV (D-046)`
2. `feat(front): enviar los pedidos a compras`

Push a `feat/compras`. **No se empuja a `main`, no se mezcla con `feat/base-neon` y no se despliega nada.** La migración 034 se aplica solo en la rama de pruebas.

**Informe:** las salidas de cada suite tal cual, los hashes, **un mail simulado completo y su CSV pegados** (con datos genéricos), y los desvíos y dudas.

## 8. Ajustes después de probarla (28/12)

Salen de la prueba de Andrés. **Donde contradicen a las secciones anteriores, vale esta.** Salvo la 8.4, todo es solo con la función habilitada.

### 8.1 Se piden materiales, no compras

Lo que se pide puede salir del depósito de la empresa (remito interno) o comprarse. **Lo decide administración**, no mantenimiento, y el circuito es uno solo. Cambian los textos; no cambian los nombres del código, las rutas, la tabla ni el CSV.

| Dónde | Decía | Dice |
|---|---|---|
| Botón del bloque y título del diálogo | Pedir a compras | **Pedir materiales o servicios** |
| Botón del diálogo | Enviar a compras (3) | **Enviar requerimiento (3)** |
| Marca del pedido y lista | Solicitud N.º 12 | **Requerimiento N.º 12** |
| Asunto y título del mail | Solicitud de compra N.º 12 | **Requerimiento de materiales N.º 12** |
| Instrucción del mail | Al cargar la orden de compra, anotá el número… | **Al cargarlo en el sistema contable, anotá el número de intervención: 57. Sirve para que el costo se asocie solo.** |
| Tarjeta de Configuración | Compras | **Requerimientos de materiales**, con el campo "Email de administración o compras" |

En los demás textos de pantalla que dicen "compras" como destinatario, "administración".

### 8.2 Reenviar sin duplicar

- **Si ya salió (`ENVIADO`), no se reenvía hasta 15 minutos después del último envío:** 409 `ENVIO_RECIENTE`, con `disponible_en`. En la pantalla, en lugar del botón, "Enviado a las 9:40 a …".
- **Después de los 15 minutos,** "Reenviar" pide confirmación: "Ya se envió el 28/12 a las 9:40. Antes de repetirlo, preguntales si les llegó o si está en el correo no deseado."
- **El reenvío se distingue** (cambia 1.9): el asunto empieza con `[Reenvío] ` y el texto y el HTML llevan arriba "Es el mismo requerimiento N.º 12 que ya te mandamos. Si ya lo cargaste, ignorá este mail." El resto, el número y el CSV son los guardados.
- **Si nunca salió** (`PENDIENTE` o `ERROR`), el botón dice "Intentar ahora", no espera ni pide confirmación, y el mail va sin la marca de reenvío.

### 8.3 Repuestos usados: el camino normal es el requerimiento

- El uso se carga solo al recibir (marcado por omisión, como hoy) o al marcar la tarea preventiva.
- **Cargarlo a mano queda como excepción.** El botón del bloque "Repuestos usados" pasa a **"Cargar sin requerimiento"**, en un estilo secundario, y pide el motivo:
  - `YA_DISPONIBLE`: "Mantenimiento ya lo tenía";
  - `COMPRA_URGENTE`: "Se compró de urgencia";
  - `OTRO`: con la observación obligatoria.
- **Base:** `intervencion_repuestos.motivo_sin_pedido`, `VARCHAR(14)` nula, con su `CHECK`. Se suma en la **034**, que todavía no está en producción.
- **API:** `POST /:id/repuestos` acepta `motivo_sin_pedido`. Con la función habilitada y la intervención abierta es obligatorio: 422 `MOTIVO_SIN_PEDIDO_REQUERIDO`. En una FINALIZADA no se pide, porque la corrección ya lleva su motivo. Con la función apagada es opcional y todo sigue como hoy.
- Los usos cargados así muestran la marca **"Sin requerimiento"**, con el motivo al pasar el mouse. El `GET` lo devuelve.

### 8.4 Un repuesto previsto no se cuenta dos veces

**El error, que ya existía y no depende de esta función:** en una preventiva, recibir un pedido con "Usar en esta intervención" registra el uso, y después marcar la tarea lo registra otra vez, porque el previsto sigue sin confirmar.

- **Regla:** si el repuesto está previsto en una tarea **sin hacer** de esa intervención, recibirlo no registra el uso. Se carga al marcar la tarea.
- **API:** `recibir` con `usar` en ese caso: 422 `REPUESTO_PREVISTO`, con el nombre de la tarea, y no se recibe nada. Sin `usar`, se recibe normalmente.
- **Pantalla:** en lugar de "Usar en esta intervención", el diálogo dice "Está previsto en la tarea «…»: se carga como usado cuando la marcás como hecha."
- **Al cargar un uso a mano** de un repuesto previsto en una tarea sin hacer, un aviso con el mismo texto, sin frenar.
- **Vale con la función habilitada o apagada.** Primero escribir la prueba que muestra el doble uso, y después el arreglo.

### 8.5 Pruebas

En `solicitudes_compra.test.ts`:

| ID | Caso |
|---|---|
| SC-17 | `compras_habilitado` da `true` con el email cargado y `false` sin él, y `/publica` nunca devuelve el email |
| SC-18 | Reenviar: antes de los 15 minutos, 409; después, con la marca en asunto, texto y HTML, mismo número y mismo CSV |
| SC-19 | "Intentar ahora" en `PENDIENTE` y `ERROR`: sin espera y sin la marca |
| SC-20 | Uso sin requerimiento: sin motivo, 422; con cada motivo, bien; `OTRO` sin observación, 422; finalizada y función apagada, como hoy |
| SC-21 | Previsto pedido, recibido y tarea marcada: **un solo uso**, un solo egreso de stock y el costo una vez. `usar` con el previsto pendiente, 422 |
| SC-22 | El mismo repuesto con su tarea ya hecha, o en una correctiva: `usar` funciona como hoy |

- **Se autoriza ajustar** SC-01 a SC-16, M34-01 a M34-04 y FE-214 a FE-219, solo en lo que cambia por esta sección.
- **Las demás pruebas existentes no se modifican.** Si alguna falla por la 8.4, frenar y avisar.
- Correr: `test:migration-034`, `test:solicitudes-compra`, `test:csv-solicitud`, `test:pedidos-compras`, `test:repuestos-intervenciones`, `test:preventivos`, `test:costos`, `test:front`, typecheck y build.
- Sumar las reglas de la 8.1 a la 8.4 a la D-046, y las columnas a `docs/modelo-datos.md`.

### 8.6 Entrega

Tres commits en `feat/compras`:

1. `fix(preventivos): un repuesto previsto no se cuenta dos veces al recibirlo`
2. `feat(api): requerimientos sin duplicar y usos sin requerimiento`
3. `feat(front): requerimientos de materiales`

No se empuja a `main`, no se mezcla con `feat/base-neon` y no se despliega. Informe como en la sección 7.
