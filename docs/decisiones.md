# Registro de decisiones técnicas

Este archivo documenta las decisiones relevantes del proyecto para evitar cambios sin justificación y mantener trazabilidad durante la tesis.

## D-001 — Aplicación web

**Estado:** Aceptada

Se desarrollará una aplicación web de uso interno, accesible desde navegador.

**Motivo:** permite utilizar los equipos existentes y facilita el acceso desde distintos sectores sin instalar una aplicación de escritorio en cada dispositivo.

---

## D-002 — Base de datos centralizada

**Estado:** Aceptada

La información del sistema se almacenará en una base de datos centralizada.

**Motivo:** se requiere consultar desde distintos equipos la misma información de máquinas, intervenciones, repuestos, costos e historial.

---

## D-003 — SAE fuera del núcleo del sistema

**Estado:** Aceptada

SAE continuará siendo un sistema externo. En la primera versión no habrá integración contable directa.

**Motivo:** la tesis está enfocada en mantenimiento industrial, no en reemplazar la gestión administrativa o contable.

---

## D-004 — Stack tecnológico

**Estado:** Aceptada

Se utilizará:

- **Frontend:** React + Vite + TypeScript.
- **Backend:** Node.js ejecutado mediante Neon Functions.
- **Framework HTTP:** Hono.
- **Base de datos:** PostgreSQL alojado en Neon.
- **Acceso a datos inicial:** `pg` con pool de conexiones.
- **API:** REST.

**Motivo:** el stack permite desarrollar una aplicación web desacoplada y mantener el backend próximo a la base de datos. Para la primera versión se prioriza una solución simple, con pocas capas y fácil de explicar y mantener durante la tesis.

---

## D-005 — Infraestructura Neon

**Estado:** Aceptada

Neon alojará:

- PostgreSQL.
- Backend Node.js mediante Neon Functions.

La configuración se mantendrá como código mediante `neon.ts`. En producción, Neon inyectará la variable `DATABASE_URL` al backend.

El frontend React se desplegará por separado, ya que Neon Functions se utilizará para la API y no como hosting del cliente web.

---

## D-006 — ORM

**Estado:** Pendiente

No se incorporará un ORM al inicio. Primero se diseñará el modelo relacional y se crearán las migraciones SQL. Si más adelante aporta valor real, se evaluará incorporar una herramienta de acceso a datos.

**Motivo:** evitar complejidad innecesaria durante la primera etapa y mantener visible el diseño de PostgreSQL para la tesis.

---

## D-007 — Sistema independiente de SolGest

**Estado:** Aceptada

El sistema es una aplicación aislada, con autenticación y permisos propios. `docs/InfromeSobreFront/FRONTEND_HANDOFF.md` se usa solo como referencia visual para el frontend definitivo. La integración con SolGest queda como posible evolución futura, fuera del alcance de la tesis.

---

## D-008 — Orden de etapas hasta la entrega

**Estado:** Aceptada

El plan original (sección 12 del análisis de intervenciones) cubría solo ese módulo. Para llegar a un sistema usable se reordena lo que falta: 7 Notificaciones → U Usuarios y perfiles → 8 Tiempos e inactividad → Repuestos y stock (incluye la ex Etapa 12) → 9 Costos → Preventivos básicos → Reportes de la tesis. El frontend definitivo avanza en paralelo desde la Etapa 8. Se postergan: Etapa 10 (correcciones de finalizadas), administración completa de permisos (resto de la Etapa 11) y documentos adjuntos.

**Motivo:** priorizar lo que el sistema necesita para funcionar de punta a punta y para la defensa.

---

## D-009 — Sistema general, marca por instalación

**Estado:** Aceptada

El código no tiene nada específico de una empresa. El sistema se llama "Sistema de Mantenimiento Industrial"; el nombre de la empresa y el logo se configuran en cada instalación (tabla `configuracion_sistema`). Una instalación atiende a una empresa: varias empresas en una misma base (multiempresa) queda fuera de alcance y se evaluará si se integra con otro sistema.

---

## D-010 — Frontend

**Estado:** Aceptada

React con Mantine (licencia MIT), versiones exactas. Escritorio primero; en celular la pantalla se acomoda sola y, si se confirma el uso, habrá una vista propia para las pantallas del operario. Paleta tomada de SolGest como referencia visual.

---

## D-011 — Mapa de pantallas aprobado

**Estado:** Aceptada

Mapa de pantallas aprobado (`docs/front/mapa-pantallas.md`). Es la referencia de las etapas F0 a F5.

---

## D-012 — Principio de diseño frente al caso de estudio

**Estado:** Aceptada

**El sistema se desarrolla completo y general.** El caso de estudio sirve para ordenar prioridades, validar el diseño y tomar ejemplos reales, pero **no limita** lo que se construye. Las particularidades de cada empresa se resuelven por **configuración**: perfiles, permisos, marca, catálogos y qué módulos usa. Lo que una empresa no use queda disponible para otra.

---

## D-013 — Datos de la máquina: criticidad, tipo de equipo y planta

**Estado:** Aceptada

La máquina tiene **criticidad** y **tipo de equipo**, los dos de catálogos configurables con un valor por omisión. El **sector** puede pertenecer a una **planta**.

Datos iniciales:

- criticidades Alta, Media (por omisión) y Baja;
- tipos de equipo Máquina (por omisión), Vehículo, Instalación y Herramienta menor;
- ninguna planta.

Una falla en una máquina cuya criticidad tiene `prioridad_alta` avisa con prioridad alta aunque no la detenga. El texto libre `tipo` pasa a llamarse `modelo` (marca y modelo).

**Motivo:** relevamiento, requisitos 9 y 10. El tablero muestra primero las máquinas más críticas, y una empresa con varias plantas puede filtrar por planta.

---

## D-014 — Excepciones de permisos por usuario

**Estado:** Aceptada

Un usuario con `PERMISOS_GESTIONAR` puede conceder o denegar un permiso a otro usuario, por encima de su perfil, con un motivo obligatorio.

Reglas (sección 8.5 del análisis):

- nadie cambia sus propias excepciones;
- nadie concede, deniega ni quita un permiso que no tiene, ni concede un alcance mayor que el suyo;
- cada cambio queda en `auditoria_permisos`, con el valor anterior.

El cambio vale desde el siguiente pedido del usuario, sin volver a entrar.

**Motivo:** relevamiento, "una persona cumple varios roles". Las excepciones cubren esos casos sin crear un perfil por persona.

---

## D-015 — Bajas en sectores, plantas y catálogos

**Estado:** Aceptada

Un sector, una planta, una criticidad o un tipo de equipo no se desactiva mientras algo activo lo use:

- un sector, mientras tenga máquinas activas o usuarios activos;
- una planta, mientras tenga sectores activos;
- una criticidad o un tipo de equipo, mientras lo use una máquina activa.

Cada catálogo tiene siempre un valor por omisión activo. Se cambia marcando otro, y el valor por omisión no se puede desactivar.

Lo que ya estaba asignado se conserva: una máquina o un usuario inactivos pueden quedar con un valor inactivo. Una máquina no se reactiva con su sector, criticidad o tipo inactivos. Un usuario sí, porque un sector inactivo no tiene máquinas activas y no le da acceso a nada.

**Motivo:** que ningún dato activo dependa de uno inactivo, y que el alta de una máquina siempre encuentre sus valores por omisión.


---

## D-016 — Avisos por email configurables

**Estado:** Aceptada

La campana sigue siendo el aviso principal. El email es una copia para quien no está mirando el sistema.

- El administrador prende o apaga cada canal y decide, por tipo de aviso, si sale nunca, solo con prioridad alta o siempre.
- Los envíos pasan por la bandeja de salida. Cuándo se mandan (cada minuto y nunca dentro del pedido que generó el aviso) quedó reemplazado por la D-042.
- Cada envío se reintenta hasta 5 veces. Se descarta si el usuario no tiene email, está inactivo, el aviso tiene más de 24 horas o el canal se apagó.
- Las contraseñas del correo van solo en variables de entorno.
- WhatsApp queda preparado (datos de contacto y reglas) hasta tener su transporte.

**Motivo:** decisión del usuario. Que cada instalación elija cuánto avisar, sin tocar el código.

---

## D-017 — Indicadores de mantenimiento

**Estado:** Aceptada

Sobre las máquinas activas de la selección y el período elegido:

- **Disponibilidad:** tiempo sin detenciones ÷ tiempo del período. El tiempo fuera de servicio no cuenta como detención (D-07).
- **Fallas:** intervenciones correctivas reportadas en el período, sin contar las canceladas.
- **MTTR** (tiempo medio de reparación): duración neta promedio de las correctivas finalizadas en el período, sin las pausas.
- **Tiempo de respuesta:** espera promedio de esas mismas correctivas, desde el reporte hasta el inicio del trabajo.
- **MTBF** (tiempo medio entre fallas): tiempo del período sin detenciones correctivas ÷ cantidad de fallas.

**Motivo:** son los indicadores usuales del área. Se definen acá para que el número del sistema y el de la tesis sean el mismo.

---

## D-018 — Repuestos, stock y pedidos

**Estado:** Aceptada

1. **Proveedores:** un solo catálogo, para comprar repuestos y, más adelante, para los trabajos externos.
2. **Control de stock opcional por repuesto.** Si un repuesto no lleva stock, su uso y su costo se registran igual en la intervención, sin movimientos.
3. **El stock cambia solo con movimientos:**
   - ingreso;
   - egreso: manual con motivo, o por consumo en una intervención;
   - ajuste a una cantidad contada, con motivo;
   - devolución, al anular un consumo.

   Cada movimiento guarda cuánto cambió y el stock que quedó. El stock nunca queda negativo.
4. **Costo:**
   - el costo unitario de un repuesto es el último conocido: el del alta, una edición, un ingreso con costo o un consumo de un repuesto sin stock;
   - cada cambio queda en un historial;
   - el consumo guarda el costo del momento (RN-41). Un cambio posterior no lo modifica.
5. **Consumos en la intervención:**
   - se registran en `EN_PROCESO` y `EN_ESPERA_REPUESTOS`;
   - con la intervención `FINALIZADA`, solo con `INTERVENCIONES_CORREGIR` y motivo;
   - no se editan: se anulan con motivo (si habían movido stock, vuelve con una devolución) y se cargan de nuevo.
6. **D-20, resuelta:** cancelar, reabrir o corregir una intervención no mueve stock. Lo que no se usó se anula a mano; con la intervención cancelada, con `INTERVENCIONES_CORREGIR`.
7. **Pedidos:** qué falta, cuánto, a quién se pidió, cuándo, para cuándo se espera y si llegó. Al recibir, se puede ingresar al stock en el mismo paso.
8. **Costos visibles:**
   - los ve quien tiene `COSTOS_VER` o `REPUESTOS_GESTIONAR`;
   - los carga quien tiene `REPUESTOS_GESTIONAR` o `COSTOS_REGISTRAR`.
9. **Reporte de repuestos:** consumos no anulados, por fecha de registro, de las máquinas visibles de la selección, activas o no: lo gastado en una máquina dada de baja sigue siendo gasto.

**Con el circuito de compras activado (D-048):** el uso de un repuesto sin stock se registra sin costo (punto 4), y su importe es el que llega del sistema contable. Uno con stock sigue llevando el último costo conocido. El último costo también cambia con un comprobante. El reporte (punto 9) suma además los renglones recibidos de tipo "Repuestos", por la fecha del comprobante.

## D-019 — Costos de la intervención

**Estado:** Aceptada

1. **El total sale solo:** repuestos usados (D-018) más los renglones no anulados. `costo_mano_obra` es la suma de los renglones `MANO_OBRA`. Ningún importe se escribe a mano en la intervención.
2. **Renglones** de mano de obra, servicio externo, transporte, otro y ajuste. No se editan: se anulan con motivo y se carga otro.
3. **Mano de obra:** un renglón por persona, con horas, interna (un usuario) o externa (un proveedor). Con valor hora, el importe es horas × valor hora, redondeado a centavos. Sin valor hora, se carga el importe total.
4. **Solo el ajuste puede ser negativo, y el total nunca:** una operación que lo dejaría negativo se rechaza, aunque sea anular un repuesto.
5. **Quién puede:**
   - carga y anula quien tiene `COSTOS_REGISTRAR`, en `EN_PROCESO` y `EN_ESPERA_REPUESTOS`;
   - con la intervención `FINALIZADA`, además `INTERVENCIONES_CORREGIR` y motivo;
   - con la intervención `CANCELADA`, solo se anula, con `INTERVENCIONES_CORREGIR`.
6. **Importes visibles:** con `COSTOS_VER`. Las horas de mano de obra las ve cualquiera que ve la intervención.
7. **Valor hora:** no se guarda por persona. Se carga en cada renglón y queda como histórico. Una tarifa por persona es una mejora futura.
8. **Reporte de costos:** gasto registrado en el período, por la fecha de cada consumo y de cada renglón, no anulado, de las máquinas visibles de la selección, activas o no. Es el mismo criterio que D-018, punto 9.

**Con el circuito de compras activado (D-048):** el total (punto 1) suma también los renglones recibidos que se asignaron a la intervención. A mano (puntos 2 y 3) se cargan solo ajustes y horas; las de un externo, sin importe, porque su factura llega del sistema contable. Lo recibido se asigna también con la intervención `FINALIZADA` o `CANCELADA` (punto 5), sin reabrirla.

## D-020 — Varios costos en un guardado

**Estado:** Aceptada

1. **Una pestaña por tipo.** Cada una recuerda lo escrito mientras el diálogo está abierto.
2. **Todas o ninguna.** Agregar graba las pestañas con datos en un solo pedido y una sola transacción. Si una falla, no se graba ninguna.
3. **Nada se descarta en silencio.** Una pestaña empezada e incompleta frena el guardado hasta que se complete o se vacíe. Cerrar el diálogo con datos pide confirmación.
4. **El total se controla una vez,** con todos los renglones juntos: un ajuste negativo puede ir con los costos que lo cubren.
5. **Un renglón por pestaña** en cada guardado. Dos personas de mano de obra son dos guardados (D-019, punto 3).

## D-021 — Preventivos por calendario

**Estado:** Aceptada

1. **Un plan es de una máquina** y tiene tareas. Cada tarea tiene su frecuencia: cada N días, semanas, meses o años. Una máquina puede tener varios planes, por ejemplo uno mecánico y uno eléctrico, cada uno con su responsable.
2. **La próxima fecha se calcula, no se guarda.** Es la última ejecución más la frecuencia; sin ejecuciones, la primera fecha que se cargó. La última ejecución es la fecha de finalización de la última intervención finalizada, no eliminada, con esa tarea marcada como hecha. Así, reabrir, cancelar, eliminar o corregir la fecha de una intervención mueve la próxima fecha sin ningún paso extra.
3. **Se cuenta desde la última ejecución,** no desde la fecha que tocaba. Si un cambio de aceite cada 6 meses se hizo con un mes de atraso, el próximo es 6 meses después de cuando se hizo.
4. **La intervención se genera a pedido.** Un usuario con `PLANES_GESTIONAR` genera, desde el plan, una intervención `PREVENTIVO` con las tareas que vencen. Sigue el mismo circuito que una correctiva: estados, tiempos, repuestos, costos y detenciones. La generación automática y los avisos de vencimiento quedan para la PV5 (D-025), porque necesitan un disparador programado y un autor que no es una persona.
5. **Una tarea está en una sola intervención abierta a la vez.** Mientras está en una, no se vuelve a generar.
6. **"Hoy" es el de la instalación,** según su zona horaria (`configuracion_sistema.zona_horaria`), no el del servidor.

**Motivo:** cumplir los requisitos 5 y 8 con lo mínimo que funciona de punta a punta, y dejar el modelo listo para los medidores (PV3).

## D-022 — Repuestos previstos en las tareas preventivas

**Estado:** Aceptada

1. **Una tarea del plan tiene una lista de repuestos previstos,** cada uno con su cantidad, hasta 10. Reemplaza al repuesto sugerido único de la PV1. El proveedor sugerido sigue igual.
2. **Al generar la intervención, los previstos se copian a cada tarea.** Cambiar el plan después no cambia la intervención.
3. **Un previsto no mueve stock.** Se registra como consumo recién cuando el técnico marca la tarea como hecha y confirma qué usó y cuánto. Puede bajar o subir la cantidad, o dejar uno sin usar.
4. **Desmarcar la tarea anula esos consumos,** y el stock vuelve.
5. **Se confirman con las reglas de cualquier consumo:** en `EN_PROCESO` o `EN_ESPERA_REPUESTOS` lo hace el responsable o quien tenga `INTERVENCIONES_ASIGNAR`; en `FINALIZADA`, solo `INTERVENCIONES_CORREGIR`, con motivo. **En `PENDIENTE` no se registran repuestos,** así que una tarea con previstos se marca después de iniciar el trabajo. Las tareas sin previstos se siguen marcando en `PENDIENTE`.
6. **Todo o nada:** si un repuesto no alcanza (`STOCK_INSUFICIENTE`) o está inactivo, no se marca la tarea ni se registra ningún consumo.

**Motivo:** no cargar dos veces lo que el plan ya sabe, sin descontar stock de algo que quizás no se usó.

## D-023 — Medidores y tareas que vencen por uso

**Estado:** Aceptada

1. **Un medidor es de una máquina:** un horómetro, un cuentakilómetros, un contador de ciclos o de piezas. Tiene un nombre y una unidad, que se escribe libre. Una máquina puede tener varios.
2. **Las lecturas son acumuladas.** Cada una es mayor o igual que la última vigente. Vale desde que se registra: no se carga con fecha pasada. Una lectura mal cargada se anula con motivo, y nada se borra.
3. **Una tarea vence por fecha, por uso o por las dos,** y en ese caso, lo que llegue primero. Por uso es cada N unidades de un medidor de la misma máquina, con la primera en un valor dado y una anticipación en unidades.
4. **La próxima por uso se calcula, no se guarda,** como la fecha (D-021):
   - es el mayor valor del medidor registrado al hacer la tarea en una intervención finalizada y no eliminada, más el intervalo;
   - sin ninguno, es la primera.

   Reabrir, cancelar o eliminar la intervención la mueve sola.
5. **El valor al hacer la tarea queda en la tarea de la intervención.** Es la última lectura, o una nueva que se carga en ese momento. Hacer la tarea reinicia los dos relojes, el de fecha y el de uso.
6. **El estado de la tarea es el más urgente de los dos.** "Sin lectura" es una tarea por uso cuyo medidor no tiene ninguna lectura vigente.
7. Reemplazado por la D-032.
8. **Si se cambia el medidor físico,** por ejemplo un horómetro nuevo que arranca de cero, se da de alta otro medidor y se le pasan las tareas.

**Motivo:** cumplir el requisito 6 con la misma idea de D-021: nada se guarda que se pueda calcular, y deshacer una intervención deshace su efecto sin pasos extra.

## D-024 — Sin revisiones de rutina del operario

**Estado:** Reemplazada por la D-033

**El requisito 7 del relevamiento** (revisiones diarias, semanales o mensuales del operario) **no se implementa.** Son controles de minutos: cargarlos en el sistema le agrega trabajo al operario y no da información que se use.

El circuito ya está cubierto: el operario hace la revisión como hoy, y si encuentra algo usa "Reportar falla", que abre una intervención correctiva y avisa a mantenimiento. Lo que sí conviene seguir en el sistema, como un cambio de aceite o una tarea con repuestos, va en un plan preventivo.

## D-025 — Generación automática y avisos de vencimiento

**Estado:** Aceptada

1. **Una vez por día,** el sistema revisa las tareas preventivas. Lo dispara el mismo programado de Neon que procesa los envíos. Un usuario con `PLANES_GESTIONAR` también lo puede pedir a mano.
2. **Un aviso por vencimiento:** cuando una tarea está próxima, se avisa una vez, y cuando vence, otra. El vencimiento se identifica por su próxima fecha o su próximo uso. Cuando se hace la tarea, cambia, y el ciclo vuelve a empezar.
3. **El aviso le llega** al responsable del plan. Si el plan no tiene responsable o está inactivo, les llega a los usuarios con `PLANES_GESTIONAR` que alcanzan el sector de la máquina. Va uno por plan, con sus tareas juntas.
4. **La generación automática se prende por plan** (`generacion_automatica`). Prendida, genera la intervención igual que el botón "Generar", con las tareas vencidas y próximas. Apagada, el plan solo avisa.
5. **El autor de lo automático es el usuario "Sistema".** No inicia sesión, no tiene permisos y no aparece en las listas de usuarios. Así cada intervención y cada aviso tienen un autor, como exige el modelo, sin inventar una persona.
6. **Un plan que falla no frena a los demás:** cada plan se procesa en su propia transacción, y el error queda en el resultado.

## D-026 — Cumplimiento de los preventivos

**Estado:** Aceptada

1. **Se mide por tarea, no por intervención.** Una intervención preventiva puede llevar varias tareas, y cada una tiene su propio vencimiento.
2. **Una tarea hecha** es una fila de `intervencion_tareas` con `hecha = true`, de una intervención `FINALIZADA` no eliminada, cuya fecha de finalización cae en el período. **Se hizo a tiempo si cumple todo lo que corresponde:**
   - **con fecha programada:** la fecha local de finalización es igual o anterior a `fecha_programada`;
   - **con uso programado:** `valor_medidor` es igual o menor que `uso_programado`.

   Con los dos, tienen que cumplirse los dos: lo que llegue primero.
3. **Una tarea vencida sin hacer** es una tarea del plan que hoy está `VENCIDA`, con su próxima fecha dentro del período. Las que vencen solo por uso no se cuentan acá, porque no tienen una fecha para ubicarlas en el período.
4. **El cumplimiento** es `a tiempo / (hechas + vencidas sin hacer)`, en porcentaje con un decimal. Sin nada que medir, no hay número: se muestra "—".
5. **El atraso promedio** es el promedio de días entre `fecha_programada` y la fecha local de finalización, solo en las tareas hechas tarde que tienen fecha programada.

**Motivo:** una medida simple, que se explica en una oración y se controla a mano con los datos de una intervención.

## D-027 — Alcance final

**Estado:** Aceptada

1. Reemplazado por la D-035.
2. **WhatsApp (requisito 12): no se implementa en esta versión.** La bandeja de salida y la API quedan preparadas (D-36), pero la interfaz no muestra el canal: ni la configuración, ni las reglas, ni el teléfono del usuario. Los avisos salen por la campana y por email.
3. **El sistema es de escritorio.** GI-RE trabaja en puestos con PC. En el celular solo se puede:
   - el operario: reportar una falla, ver sus reportes y sus notificaciones;
   - quien gestiona: ver el tablero y los reportes, sin cargar nada.

   Todo lo demás se usa desde la computadora. Las pantallas ya se adaptan al celular, así que ampliar el uso es una mejora futura y no un rediseño.
4. **Esto es de interfaz, no de seguridad:** la API no distingue el dispositivo, y los permisos siguen siendo los mismos.

**Motivo:** los sistemas líderes son móviles para el técnico, pero en GI-RE quien repara suele ser externo y la gestión se hace en el escritorio. Cargar costos, repuestos y horas en un celular es donde más errores se cometen.


## D-028 — Calendario de preventivos

**Estado:** Aceptada

1. **El calendario es una consulta, no guarda nada.** Muestra lo que sale de `v_plan_tareas_estado` y del historial, como D-021 y D-023.
2. **Tres clases de evento:**
   - **hecha:** en la fecha en que se finalizó;
   - **pendiente:** la próxima de cada tarea, con su estado;
   - **prevista:** las siguientes, si se hiciera cada una en su fecha.
3. **Una vencida se proyecta desde hoy,** porque lo antes que puede hacerse es hoy. Una tarea que venció por uso antes de su fecha va en hoy.
4. Reemplazado por la D-032.
5. **Las tareas por fecha y por uso** se ven por su fecha, con el aviso de que pueden tocar antes.

**Motivo:** el responsable de mantenimiento planifica por semana y por mes. La lista de vencimientos dice qué urge, pero no cómo se reparte el trabajo. La proyección permite ver semanas cargadas antes de que lleguen.

## D-029 — Pedidos y compras

**Estado:** Aceptada

1. **Compras y costo de mantenimiento son dos números distintos, que no se mezclan.**
   - **Compras:** la plata que salió, con factura de un proveedor. Se ve en el reporte de compras y es lo que algún día va al SAE.
   - **Costo de mantenimiento:** lo que se usó en cada máquina: repuestos usados, mano de obra y servicios (D-019). Se ve en la intervención y en el reporte de costos. No va al SAE: los repuestos ya entraron como compra.
2. **Qué cuenta como compra:**
   - un **pedido recibido**, siempre: entre o no al stock, y aunque no tenga proveedor (va en "Sin proveedor");
   - un **ingreso manual** de stock, solo si tiene **proveedor**. Sin proveedor suele ser una carga inicial o un hallazgo en el depósito: no es compra y el reporte lo cuenta aparte.
   - **Cada compra cuenta una vez.** Un pedido que entró al stock cuenta por su ingreso, y el uso de algo comprado no es otra compra.
3. **Usar al recibir.**
   - **El pedido y la espera:** al guardar un pedido con la intervención en proceso, se pregunta si pasa a esperar repuestos. No pasa sola, porque a veces se pide algo para después y se sigue trabajando. Si la máquina está parada por esa falla, el diálogo avisa que va a figurar "Detenida".
   - **Recibir y usar es un solo paso.** Con stock, entra todo lo recibido y se usa la cantidad indicada, como mucho lo recibido; lo que sobra queda en stock. Sin stock, se usa todo lo recibido: si sobra seguido, ese repuesto tiene que llevar stock.
   - **Un pedido de texto libre,** para usarlo, se asocia a un repuesto del catálogo. Si no se usa, se recibe sin elegir nada. No se carga como renglón de costo "Otro", porque quedaría afuera del reporte de repuestos y de su historial de precios.
   - **Con la intervención cerrada,** el pedido se recibe igual, porque es una compra, pero no se ofrece usarlo ahí: se corrige con permiso y motivo, como cualquier uso.
   - **No se finaliza con pedidos abiertos** (D1, 18/11, reemplaza el punto D5 de la PC1, que avisaba pero no frenaba). Una intervención con pedidos pendientes o pedidos no se finaliza ni se resuelve: la API responde 409 `PEDIDOS_ABIERTOS` y el diálogo lo muestra como bloqueo, con la lista. **La máquina puede volver a funcionar aparte,** con "Volvió a funcionar": el arreglo provisorio sigue siendo posible, y la intervención queda en proceso o esperando repuestos hasta que llegue lo pedido o se cancele el pedido. **Motivo:** con la intervención cerrada, el repuesto que llegaba no se podía usar ahí y su costo no entraba en la intervención (le pasó a Andrés con la 20110). Con el circuito activado, un servicio ya enviado no frena el cierre (D-051).
4. **Lo que no es este reporte.**
   - **No es contabilidad:** no distingue IVA, tipo de factura ni condición de pago. Muestra los importes como se cargaron.
   - **Lo ve** quien consulta reportes con alcance a todas las máquinas y ve costos. Una compra para stock no es de ningún sector.
   - **Queda afuera:** el archivo para el SAE, que espera el documento (esta etapa deja los datos listos); la regla de la mano de obra (la externa tiene factura, la interna es sueldo); y recibir un pedido en partes.

**Con el circuito de compras activado (D-048):** el reporte (punto 2) cuenta además cada renglón de una factura, nota de débito o nota de crédito recibida, esté asignado, en el stock o por revisar; un remito interno y lo descartado, no. Un pedido que fue en un requerimiento no cuenta, porque su compra es la factura. Un pedido se recibe sin costo (punto 3).

**Motivo:** el pedido no cambiaba nada solo, recibir y usar eran dos pasos, un repuesto sin stock no guardaba ni costo ni comprobante al recibirlo, y lo comprado no aparecía en ningún reporte. Separar lo que se compró de lo que se usó evita contar dos veces el mismo repuesto y deja listo el dato que pide el SAE.

## D-030 — Ronda de lecturas

**Estado:** Aceptada

1. **Las lecturas se cargan en ronda:** una sola pantalla con todos los medidores, para recorrer la planta y cargar todo de una vez.
2. **El celular suma la carga de lecturas.** Amplía la D-027: el operario reporta fallas **y carga lecturas**. La lectura se toma al lado de la máquina, y es el caso más claro de algo que conviene cargar caminando. Lo demás sigue siendo de escritorio.
3. **Avisos:**
   - **en el momento:** si una lectura deja una tarea próxima o vencida, se avisa al guardarla, y si el plan genera solo, se genera. Es lo mismo que hace la revisión diaria, adelantado;
   - **lecturas atrasadas:** cada medidor dice cada cuántos días se lee (7 por omisión). Si se pasa de ese plazo y el medidor tiene tareas activas, la revisión diaria avisa una vez.
4. Reemplazado por la D-032.

**Motivo:** sin lecturas, el preventivo por uso no funciona, y el problema práctico es cargarlas, no calcularlas.

## D-031 — El celular, a elección de cada usuario

**Estado:** Aceptada. Reemplaza el punto 3 de la D-027 y el punto 2 de la D-030.

1. **El dispositivo no quita permisos.** En el celular, cada usuario ve lo que su perfil le permite, igual que en la computadora.
2. **El modo simple es opcional.** Cada usuario lo prende o lo apaga en "Mi cuenta". Prendido, en el celular ve lo esencial: reportar fallas, sus reportes, la ronda de lecturas y un resumen de reportes. Viene prendido, así que el uso de hoy no cambia hasta que alguien lo apague.
3. **Una tablet** de 768 px o más se ve como una computadora. Con el modo simple apagado, da lo mismo de qué lado caiga.
4. **El tema** (claro, oscuro o el del dispositivo) también es una preferencia de cada usuario.

**Motivo:** la revisión con el profesor del 18/11. La tendencia es usar el celular para casi todo, limitar por dispositivo genera casos raros, y el sistema es para cualquier empresa: que cada una decida, no el sistema.

## D-032 — Fecha estimada por ritmo de uso

**Estado:** Aceptada. Reemplaza el punto 7 de la D-023 y el punto 4 de la D-030. Cambia el punto 4 de la D-028.

1. **El usuario declara el uso de cada medidor:** un valor por día, por semana o por mes. Es opcional. Para la cuenta, el mes es de 30 días.
2. **El ritmo de uso es el real, si hay lecturas suficientes:**
   - al menos 3 lecturas vigentes, con 7 días o más entre la primera y la última;
   - se usan las de los últimos 60 días, y si son menos de 3, las 3 últimas;
   - si no se llega al mínimo, se usa el declarado.
3. **Se comparan los dos ritmos.** Si el real se aparta más de un 25 % del declarado, se avisa en pantalla y se ofrece actualizar el declarado.
4. **La fecha estimada es solo informativa.** La tarea vence por la lectura real: la estimación no cambia ningún estado ni genera ninguna intervención.
5. **Hay un aviso para cargar una lectura** cuando, según el ritmo, una tarea ya habría llegado a su aviso o a su vencimiento y ninguna lectura lo confirma.
6. **En el calendario,** la próxima de cada tarea por uso se muestra con su fecha estimada, como un evento distinto. Las siguientes no se proyectan.
7. **Solo se guarda lo que declara el usuario.** El ritmo y las fechas se calculan siempre.

**Motivo:** el preventivo por uso no le decía al responsable de mantenimiento cuándo planificar. La estimación da esa fecha, sin el riesgo de la falsa tranquilidad, porque nunca reemplaza a la lectura. Además, convierte la falta de lecturas en un aviso concreto.

## D-033 — Tareas de rutina del operario

**Estado:** Aceptada. Reemplaza la D-024.

1. **Cada máquina puede tener tareas de rutina cortas,** diarias o semanales, que hace el operario. Por ejemplo, cambiar el agua del refrigerante o limpiar el lente.
2. **No son intervenciones ni preventivos:** no tienen estados, repuestos, costos ni avisos, y no van al calendario. Si aparece un problema, se usa "Reportar falla".
3. **Se marcan con un toque,** con una nota opcional, y solo en el período actual: el día, o la semana de lunes a domingo. Lo que no se marcó a tiempo queda como no hecho.
4. **Las diarias corresponden de lunes a viernes,** más el sábado si la tarea lo indica. Las semanales, cualquier día de la semana.
5. **Las ve y las marca** cualquier usuario con `RUTINAS_REALIZAR` dentro de su alcance. Para el operario, son los sectores que tiene asignados.
6. **El administrador ve el cumplimiento** por máquina y en Reportes.

**Motivo:** en la entrevista del 19/11, GI-RE contó una rotura por una tarea de rutina que no se hizo durante meses. La D-024 suponía que estas tareas no aportaban información. El cliente mostró que sí, siempre que marcarlas no le agregue trabajo al operario.

## D-034 — Avisos de parada crítica y de stock bajo

**Estado:** Aceptada

1. **Una parada crítica** es una detención de una máquina cuya criticidad tiene "prioridad alta". Avisa siempre al reportar la falla, y también al registrar una detención después, si así está configurado.
2. **El aviso de stock bajo** sale cuando un movimiento deja un repuesto en su stock mínimo o por debajo, o cuando se da de alta con el stock inicial ya en el mínimo o por debajo. Avisa una vez hasta que se repone. Un repuesto sin mínimo no avisa.
3. **Quién los recibe se decide con dos permisos,** por perfil o por usuario. El de paradas usa alcance por sectores. Solo reciben usuarios del sistema: no hay direcciones sueltas, y los proveedores externos no reciben avisos.
4. **El mail sale según la regla de cada tipo de aviso.**

**Motivo:** el profesor y GI-RE pidieron que en una parada crítica se entere enseguida gente fuera de mantenimiento, y que el sistema avise cuando falta un repuesto. Configurarlo con permisos y reglas que ya existen evita una pantalla nueva de destinatarios.

## D-035 — Documentos de la máquina como enlaces

**Estado:** Aceptada. Reemplaza el punto 1 de la D-027.

1. **Cada máquina tiene una lista de documentos:** título, tipo, enlace y notas.
2. **El archivo vive afuera:** en el almacenamiento de SAE, en una carpeta compartida o en la web del fabricante. El sistema guarda solo el enlace.
3. **Solo se aceptan enlaces `http` o `https`.**

**Motivo:** GI-RE pidió tener los manuales, fotos e instructivos a mano desde la máquina. Guardar archivos pesados en la base no tiene sentido, y el almacenamiento ya lo está resolviendo SAE.

## D-036 — Gráficos en reportes

**Estado:** Aceptada

1. **Cada pestaña de Reportes muestra un gráfico arriba de su tabla.** La tabla sigue: es el detalle y la forma accesible de leer los mismos números.
2. **La evolución por período sale de un pedido propio,** con las mismas cuentas que los totales.
3. **Se usa `@mantine/charts`,** que dibuja con Recharts: toma el tema del sistema (claro, oscuro y los colores de marca) y se carga solo en Reportes.
4. **En el celular hay gráficos chicos en el resumen,** porque hoy el sistema se usa mucho desde el teléfono.

**Motivo:** el pedido del profesor. Además, los números sueltos no muestran tendencias ni comparaciones; un gráfico sí.

## D-037 — Límite de intentos de ingreso

**Estado:** Aceptada

1. **El ingreso se bloquea 15 minutos después de 5 fallos seguidos de un legajo.** Se cuentan los fallos de los últimos 15 minutos que vinieron después de su último ingreso exitoso; con 5 o más, `POST /api/auth/login` responde 429 `DEMASIADOS_INTENTOS` sin comparar la contraseña.
2. **Exista o no el legajo, la respuesta es la misma,** así no se puede averiguar qué legajos existen. El legajo se cuenta normalizado con `upper(trim())`.
3. **Cada intento se registra en `intentos_ingreso`,** y en cada ingreso exitoso se borran los de más de 7 días.

**Motivo:** el sistema queda expuesto en internet.

## D-038 — Archivos en almacenamiento de objetos

**Estado:** Aceptada

1. **Los archivos de las máquinas se guardan en un almacenamiento de objetos compatible con S3** (Cloudflare R2), no en la base. La base guarda solo los datos del archivo: la clave, el nombre, el tipo y el tamaño.
2. **El navegador sube y descarga directo,** con permisos temporales firmados por la API: 10 minutos para subir y 5 para descargar. El bucket es privado.
3. **Las fotos se achican antes de subirse.**
4. **Los videos van como enlace.**

**Motivo:** GI-RE no tiene carpetas compartidas en la nube. Además, la base no es lugar para archivos pesados, y R2 tiene 10 GB gratis, sin costo de descarga. Al ser compatible con S3, se puede mover al almacenamiento que use SAE.

## D-039 — Permisos de I+D y Dirección

**Estado:** Aceptada

1. **I_D tiene los mismos permisos y alcances que RESPONSABLE_MANTENIMIENTO, y DIRECCION los de CONSULTA más `NOTIFICACIONES_FALLAS_RECIBIR` (`TODAS`).** Es una definición que cada migración tiene que cumplir, no una copia que se hace una vez.
2. **Ninguna migración copia permisos de un perfil a otro.**
3. **La 029 completa lo que les faltaba desde RT1 y AV1,** y M29-03 controla la definición con todos los permisos que existan.

**Motivo:** al reaplicarse, la 009 copiaba permisos de los perfiles base. Al arreglarla quedó a la vista que RT1 y AV1 no habían dicho qué pasaba con I_D y DIRECCION.

## D-040 — La mano de obra interna no suma al costo

**Estado:** Aceptada

1. **Un renglón de mano de obra con una persona interna registra solo horas:** el importe queda en 0 y no lleva valor hora. Si se manda un importe distinto de 0 o un valor hora, la API responde 422 `DATOS_INVALIDOS`. La migración 030 deja así los renglones internos que ya existan y agrega el `CHECK`.
2. **La mano de obra de un proveedor sigue como antes,** con importe o con horas × valor hora: tiene factura.
3. **Los totales y los reportes no cambian de cálculo:** como el importe interno es 0, ya no suma. Las horas por persona de Reportes → Costos siguen mostrando las horas internas.

**Motivo:** la mano de obra interna ya se paga con el sueldo; sumarla duplicaría el costo. Las horas se siguen registrando para saber cuánto trabajo llevó cada intervención.

## D-041 — Aviso de las tareas de rutina no hechas

**Estado:** Aceptada

1. **Cada mañana, un resumen en la campanita con las tareas de rutina que quedaron sin hacer:** las diarias que correspondían ayer (con `rutina_corresponde`, que respeta el sábado y el domingo) y, los lunes, las semanales de la semana anterior. Solo las rutinas vigentes ese día, de máquinas activas.
2. **Lo reciben los usuarios activos con `RUTINAS_REALIZAR`,** cada uno con las tareas de su alcance; quien no tiene ninguna no recibe nada. Es un solo aviso por usuario y por día, del tipo `RUTINAS_NO_HECHAS`, de prioridad normal y sin máquina ni intervención. Al tocarlo, abre Reportes → Rutinas con los 7 días anteriores, si el usuario puede consultar reportes.
3. **Corre en `/api/avisos/procesar`, una vez por día,** con `configuracion_sistema.rutinas_revisadas_el` y la fila bloqueada. Si el procesamiento estuvo parado, revisa los días pendientes en un solo aviso, como mucho 7 hacia atrás; la primera vez, solo ayer.
4. **Nunca por mail:** el tipo no tiene regla de email, no aparece en Configuración → Avisos por email y no encola envíos.

**Motivo:** las tareas de rutina no tienen estados ni avisos (RT1); el pedido es un recordatorio liviano, sin mails, que no las vuelva burocráticas.

## D-042 — Los avisos se mandan al momento; el disparador corre una vez por hora

**Estado:** Aceptada

1. **Por qué.** El disparador `avisos-envios` llamaba a `/api/avisos/procesar` cada minuto. Neon suspende la base recién después de 5 minutos sin consultas, así que la base de producción no se suspendía nunca: estuvo encendida 380 de las ~403 horas del 1 al 17 de diciembre de 2026, superó las 100 CU-horas del plan Free y el proyecto quedó bloqueado.
2. **Los mails se mandan en el momento.** Cada pedido de la API que encola envíos de email los manda antes de responder, después del `COMMIT`. `encolarEnvios` anota los ids en el contexto del pedido (`AsyncLocalStorage`), y un middleware de Hono los manda con `procesarEnvios({ ids })` al terminar el manejador, solo si el pedido salió bien. Un envío de una transacción que hizo rollback no existe, así que nunca se manda.
   - **Presupuesto de 8 segundos** por pedido, revisado antes de cada mail. Lo que no alcanza queda `PENDIENTE`, sin intento, para el disparador.
   - **Tiempos de SMTP más cortos que los del disparador:** 5 segundos para conectar y 8 de socket. El disparador sigue con 10 y 30.
   - **Un mail que falla no hace fallar el pedido.** El error queda en el envío (intentos, `proximo_intento_en`) y el disparador lo reintenta.
   - **Nunca en segundo plano después de responder:** en Neon Functions la ejecución puede congelarse apenas sale la respuesta.
   - Aplica a todo lo que encola en un pedido: los avisos de intervenciones y el de stock bajo. Los de vencimiento los genera el disparador, que los manda en la misma corrida.
3. **El disparador corre una vez por hora, de 6 a 21 hora de Argentina, todos los días:** `0 0,9-23 * * *`. Neon evalúa el cron siempre en UTC, y Argentina es UTC−3 sin horario de verano. Cada corrida hace lo mismo que antes: los vencimientos y las rutinas no hechas una vez por día (la primera corrida del día, a las 6, hace la revisión diaria) y los reintentos de envíos pendientes. El botón de Configuración para procesar a mano queda igual.
4. **Regla para lo que venga: ningún proceso programado puede consultar la base con una frecuencia menor a 10 minutos,** porque impide que se suspenda. La futura recepción de facturas del SAE tiene que entrar por un aviso (un Worker de correo que llama a la API), no revisando una casilla cada minuto.

**Motivo:** que la base pueda suspenderse cuando nadie usa el sistema, sin perder avisos ni demorar los de fallas.

## D-043 — La hora de la falla es el límite inferior de los tiempos de una correctiva

**Estado:** Aceptada

1. **Por qué.** En planta, cuando se rompe una máquina, primero se llama al técnico y se avisa por otros medios; la falla se carga en el sistema después, a veces ya arreglada. Hasta acá, el límite inferior de todas las horas era la hora de carga (`fecha_creacion`): si la máquina paró a las 8:00 y la falla se cargó a las 10:00, esas dos horas no quedaban en ningún lado, la inactividad salía más corta que la real y un arreglo hecho antes de la carga no se podía registrar con su hora.
2. **La hora de la falla** (`intervenciones.fecha_falla`, migración 032). Solo las correctivas; las preventivas la dejan en NULL, porque arrancan cuando se generan. Las correctivas que ya existían toman su hora de carga, así que sus valores no cambian.
   - Nunca posterior a la carga (`fecha_falla <= fecha_creacion`), y el inicio del trabajo nunca anterior a la falla (`fecha_inicio >= fecha_falla`). Las dos reglas son `CHECK` y la API las valida con mensajes claros.
   - **Al reportar**, es opcional: sin ella, es la hora de carga. Si viene, tiene que estar entre **7 días antes** y ahora, con un minuto de tolerancia por el reloj del equipo; fuera de eso, 422 `FECHA_FALLA_FUERA_DE_RANGO`. Si "detuvo la máquina", la detención empieza a la hora de la falla.
   - **Se corrige después** con la edición de la intervención (`PATCH`, quien puede editarla), mientras no esté FINALIZADA ni CANCELADA. Los 7 días se cuentan desde la carga. No puede quedar después del inicio del trabajo ni del comienzo de ninguna detención. El cambio queda en la auditoría como `CORRECCION_FECHA` del campo `fecha_falla`, con el valor anterior, el nuevo y el usuario.
   - **La parada que empezó con la falla se mueve con ella.** Si un período de detención tiene `desde` igual a la `fecha_falla` anterior (abierto o cerrado), en la misma transacción su `desde` pasa a la hora nueva. Para esa detención no vale el límite de su propio comienzo, pero la hora nueva no puede quedar después de su `hasta` ni superponerse con otra detención de la intervención (422 `FECHA_INCOHERENTE`). Las detenciones con otro `desde` no se tocan y siguen siendo límite. Si la detención movida está cerrada, se recalcula `tiempo_inactividad_minutos`. La auditoría suma un `CORRECCION_FECHA` del campo `desde_detencion` por cada detención movida, con su `desde` anterior y el nuevo; el modal avisa "También se corrige el inicio de la parada".
3. **El límite inferior de las demás horas** pasa a ser `COALESCE(fecha_falla, fecha_creacion)`: registrar una detención después, iniciar, resolver ahora y reabrir con la máquina detenida. Finalizar sigue limitado por el inicio, y confirmar la recuperación, por el comienzo de la detención. Esperar repuestos y reanudar siguen sin fecha efectiva. Para las preventivas no cambia nada.
4. **Tiempos.** En `v_intervencion_tiempos`, la espera y el tiempo total se cuentan desde la hora de la falla. La inactividad no cambia de fórmula: sale de los períodos de detención, que ahora pueden empezar a la hora real.
5. **`fecha_creacion` no se toca nunca:** sigue siendo cuándo se registró. El detalle muestra las dos horas cuando difieren ("Falla: 8:00 · Cargada: 10:00"), y los avisos de una falla cargada con hora anterior también ("Falla a las 8:00, reportada a las 10:00").
6. **Migraciones.** La 011 recrea `v_intervencion_tiempos` solo si `fecha_falla` todavía no existe; así, reaplicarla no vuelve a la vista vieja (regla de reaplicación de CLAUDE.md).

**Motivo:** que los tiempos y la inactividad reflejen cuándo se rompió la máquina, no cuándo alguien pudo cargarlo.

## D-044 — Fotos en las intervenciones

**Estado:** Aceptada

1. **Por qué.** Una foto de la pieza rota explica más que la descripción, y deja un antes y un después en el historial. Se reutiliza lo de los archivos de la máquina (D-038): el mismo bucket, la subida firmada desde el navegador y el achicado de las fotos.
2. **Siempre opcionales.** Nunca impiden reportar, iniciar ni finalizar. Primero se guarda el reporte y después suben las fotos: si una subida falla, la falla queda reportada igual y la foto se puede reintentar.
3. **Hasta 5 por intervención,** contando las confirmadas y las que están subiendo. El límite se controla en la API con la intervención bloqueada, para que dos subidas a la vez no lo pasen (409 `LIMITE_DE_FOTOS`).
4. **Solo fotos** JPEG, PNG o WEBP, de hasta 10 MB después de achicarlas. Un PDF da 422 `DATOS_INVALIDOS`: las facturas y los remitos van por administración.
5. **Quién las ve:** quien puede ver la intervención, con el mismo alcance que el detalle; si no la ve, 404.
6. **Quién las agrega:**
   - PENDIENTE: quien la reportó y quien puede gestionarla;
   - EN_PROCESO y EN_ESPERA_REPUESTOS: quien la reportó, el responsable y quien puede gestionarla;
   - FINALIZADA: solo con `INTERVENCIONES_CORREGIR`;
   - CANCELADA o eliminada: nadie.

   "Quien puede gestionarla" es quien tiene `INTERVENCIONES_GESTIONAR` con alcance sobre la intervención. No se usa `DOCUMENTOS_GESTIONAR`, que es de las máquinas y el operario no lo tiene. No hay permisos nuevos.
7. **Quién las borra:** quien la subió y quien puede gestionarla, mientras la intervención no esté FINALIZADA ni CANCELADA; con la intervención FINALIZADA, solo con `INTERVENCIONES_CORREGIR`. Se borran el objeto y la fila, como en los archivos de la máquina.
8. **La confirmación** la hace quien subió la foto, con la intervención todavía visible; el objeto tiene que coincidir en tamaño y tipo (422 `ARCHIVO_NO_COINCIDE`, y se borran la fila y el objeto). Si un reintento encuentra vencida la URL de la subida, el front borra su fila pendiente y pide una nueva, para que no ocupe un lugar.
9. **La limpieza** de las subidas sin confirmar de más de 24 horas es la misma de los archivos de la máquina; cada tabla limpia las suyas cuando se pide una subida.
10. **Eliminar una intervención cargada por error** (RN-26): tener fotos no cuenta como actividad. Las fotos quedan guardadas y dejan de verse, porque la eliminación es lógica.
11. **Ni auditoría ni avisos:** la fila ya dice quién la subió y cuándo. El uso de espacio de Configuración → Archivos suma también las fotos.

**Motivo:** que el operario muestre la falla con una foto, sin que eso frene el reporte ni agregue permisos nuevos.

## D-045 — El front en Cloudflare Workers

**Estado:** Aceptada

1. **Por qué.** El plan gratis de Vercel es solo para uso personal o no comercial, y GI-RE es una empresa. El front pasa a **Cloudflare Workers con archivos estáticos**, en la misma cuenta que los archivos (R2, D-038). Se hace ahora porque cambia la dirección web y todavía casi no se usa el sistema.
2. **La API y la base siguen en Neon.** No cambian ni el backend ni las migraciones.
3. **Lo mismo que hacía `vercel.json`:**
   - `/api/*` pasa a la función de Neon, así el navegador ve un solo origen. Lo hace un Worker chico (`frontend/worker/index.ts`), sin dependencias, que corre **solo** para `/api/*` (`run_worker_first`): los archivos y la navegación no gastan pedidos del plan gratis.
   - Cualquier otra ruta que no sea un archivo devuelve `index.html` (`not_found_handling: single-page-application`).
   - Los tres encabezados de seguridad: en `frontend/public/_headers` para los archivos, y en el Worker para `/api/*`, porque `_headers` no se aplica a lo que responde el Worker.
4. **El Worker** pasa el pedido con el mismo método, ruta, parámetros, encabezados y cuerpo, y devuelve la respuesta tal cual. Saca `x-neon-trigger-invocation-id`, que identifica al disparador interno, y no guarda en caché nada de `/api/*`. Si la API no responde, 502 `API_NO_DISPONIBLE`, sin detalles internos.
5. **Caché:** los archivos de `/assets/` llevan hash en el nombre y se guardan un año (`immutable`); `index.html` queda con lo de Cloudflare por defecto (`max-age=0, must-revalidate`), así una versión nueva se ve al recargar.
6. **La dirección de la API** va en `vars.API_ORIGEN` de `frontend/wrangler.jsonc`. No es un secreto: ya estaba en `vercel.json`.
7. **Vercel queda andando** hasta que se confirme que lo nuevo funciona (`docs/publicacion.md`, sección 17).
8. **El Worker se llama `sistema-mantenimiento-industrial`**, igual que el `name` de `frontend/wrangler.jsonc`. Su dirección `workers.dev` es provisoria: Vercel sigue siendo la dirección oficial, y el corte (`APP_URL_PUBLICA` y `CORS_ORIGIN`) queda en espera de un dominio propio.

**Motivo:** publicar el front de una empresa en un plan gratis que lo permite, sin mover la API ni la base.

## D-046 — Solicitud de compra por mail

**Estado:** Aceptada

1. **Por qué por mail.** Compras no entra al sistema, y el sistema contable es de escritorio, en una red local y sin API: no hay a dónde mandarle los datos más que a un buzón. Por eso la solicitud llega por mail, con un texto que se lee sin abrir nada y un CSV que el sistema contable importa (`docs/formatos-compras.md`). El número de intervención viaja en el CSV y es lo que después une la factura con el trabajo.
2. **La solicitud agrupa pedidos** de una misma intervención. No reemplaza al pedido: cada renglón es un pedido de `pedidos_repuesto`, y un pedido va en una sola solicitud.
3. **Está habilitada** si hay email de compras configurado (Configuración → Compras) y el correo está configurado. No depende del canal EMAIL de los avisos: la solicitud no es un aviso. Sin email de compras, todo funciona como antes.
4. **Quién la manda:** quien puede gestionar los pedidos de la intervención, con la intervención EN_PROCESO o EN_ESPERA_REPUESTOS. Sin permisos nuevos.
5. **Qué se pide:** materiales, del catálogo o en texto libre, y servicios de un tercero. Un servicio es siempre texto libre: nunca entra al stock ni se carga como repuesto usado.
6. **El proveedor es una sugerencia;** lo elige compras.
7. **Al enviarla,** cada pedido pasa a PEDIDO con la fecha de hoy de la instalación y queda unido a la solicitud.
8. **Lo enviado no se cambia.** En un pedido ya solicitado solo se editan la fecha esperada y la observación; lo demás da 409 `PEDIDO_YA_SOLICITADO`. Para corregirlo, se cancela y se pide de nuevo. Cancelarlo no manda otro mail: el diálogo avisa que hay que decirle a compras que no lo compre.
9. **Lo que se mandó queda guardado:** el asunto, el texto, el HTML y el CSV se guardan al crear la solicitud, y todo reenvío manda exactamente lo mismo, con el mismo número, aunque después cambie un repuesto o un proveedor. Cada envío va al email de compras configurado en ese momento, y `destino` guarda el último usado. La respuesta del mail le llega a quien la pidió.
10. **El envío** sale después de guardar y antes de responder, con los tiempos cortos de un pedido. Si el correo falla, la solicitud queda creada y PENDIENTE, y el disparador la reintenta con la misma espera que los avisos; a los 5 intentos queda en ERROR. No vence. Un error de las solicitudes no frena el resto del disparador.
11. **Reenviar** lo puede quien la puede mandar, también con la intervención FINALIZADA. No se puede con la intervención CANCELADA o eliminada, ni si todos sus pedidos están cancelados (409 `SOLICITUD_CANCELADA`; eliminada, 404). En esos casos el disparador tampoco la manda: si estaba PENDIENTE, pasa a ERROR con "Cancelada antes de enviarse".
12. **Un repuesto previsto no se cuenta dos veces** (etapa CO1, 8.4; vale con la función habilitada o apagada). Si el repuesto está previsto en una tarea sin hacer de la intervención, el uso se carga al marcar la tarea: recibirlo con `usar` da 422 `REPUESTO_PREVISTO`, con el nombre de la tarea, y no se recibe nada; sin `usar`, se recibe normalmente. Al cargar un uso a mano de ese repuesto, la pantalla avisa con el mismo texto, sin frenar. Con la tarea ya hecha, o en otra intervención, todo sigue como antes.
13. **Se piden materiales, no compras** (8.1). Lo pedido puede salir del depósito de la empresa (remito interno) o comprarse, y lo decide administración, no mantenimiento: el circuito es uno solo. En la pantalla y en el mail se llama **requerimiento de materiales** ("Pedir materiales o servicios", "Enviar requerimiento", "Requerimiento N.º 12"; asunto "Requerimiento de materiales N.º 12 — …"), y el destinatario es administración. El mail pide anotar el número de intervención al cargarlo en el sistema contable, para que el costo se asocie solo. No cambian los nombres del código, las rutas, la tabla ni el CSV.
14. **Reenviar sin duplicar** (8.2; cambia el punto 9). Uno que ya salió no se reenvía hasta 15 minutos después del último envío (409 `ENVIO_RECIENTE`, con `disponible_en`); después, la pantalla pide confirmación. El reenvío se distingue: el asunto empieza con "[Reenvío] " y el texto y el HTML llevan arriba que es el mismo requerimiento. El resto, el número y el CSV son los guardados. Uno que nunca salió (PENDIENTE o ERROR) se intenta en el momento, sin espera, sin confirmación y sin la marca.
15. **Repuestos usados: el camino normal es el requerimiento** (8.3). El uso se carga al recibir o al marcar la tarea preventiva. Cargarlo a mano queda como excepción, con el motivo (`intervencion_repuestos.motivo_sin_pedido`: `YA_DISPONIBLE`, `COMPRA_URGENTE` u `OTRO`, este con la observación obligatoria): con la función habilitada y la intervención en proceso o esperando repuestos, sin motivo da 422 `MOTIVO_SIN_PEDIDO_REQUERIDO`. En una FINALIZADA no se pide, porque la corrección ya lleva su motivo; con la función apagada es opcional. Esos usos muestran "Sin requerimiento". Desde D-054, tampoco se pide si el repuesto lleva stock.

**Motivo:** que compras se entere de lo que necesita mantenimiento, con el número de intervención en el archivo que carga en el sistema contable, sin entrar al sistema ni depender de una integración que el sistema contable no tiene.

## D-047 — Los costos vienen del sistema contable

**Estado:** Aceptada

1. **Por qué.** Mantenimiento no carga facturas y administración no entra al sistema. El sistema contable exporta un archivo con las facturas de compra y los remitos internos de mantenimiento (`docs/formatos-compras.md`, sección 2), y el sistema lo lee y lo guarda como **costos recibidos**. Esta parte no cambia ningún costo: ni la intervención, ni el stock, ni los reportes.
2. **Los importes están en pesos y sin IVA,** como los exporta el sistema contable.
3. **Se habilita igual que la solicitud de compra** (D-046, punto 3). Apagada, no se ve nada y las rutas dan 409 `COMPRAS_NO_CONFIGURADO`.
4. **Un solo motor de importación** (`compras/importarCostos.ts`): recibe los bytes, el nombre y el origen (`ARCHIVO` o `MAIL`), y no sabe cómo llegó el archivo. Lo que entre por mail va a usar el mismo.
5. **Quién sube un archivo:** `CONFIGURACION_GESTIONAR`; es para probar y de respaldo, no el camino normal. **Quién ve lo recibido:** `REPUESTOS_GESTIONAR`. Sin permisos nuevos.
6. **Un comprobante entra entero o no entra.** Si un renglón tiene un error, ese comprobante no se guarda y se informa; los demás del archivo sí. Una línea vacía en el medio o un renglón que no se puede asignar a un comprobante cuentan como un comprobante con error.
7. **No se importa dos veces.** La clave es `tipo` + `letra` + `punto_venta` + `numero` + `proveedor_cuit`. Si ya existe con el mismo contenido, se cuenta como repetido; con otro contenido, no se cambia nada y va como advertencia: "ya estaba, con datos distintos".
8. **El número de intervención se guarda como vino,** exista o no. Si no existe, está eliminada o viene vacío, el comprobante entra igual y va una advertencia por renglón; la intervención queda unida solo si existe y no está eliminada.
9. **Repuesto y proveedor se buscan solo por su código del sistema contable** (`codigo_externo`), sin distinguir mayúsculas ni espacios de los bordes. Si no está, quedan vacíos y se conserva el texto que vino. No se crean ni se modifican repuestos ni proveedores. Los códigos sin coincidencia van en una advertencia por código, con la cantidad de renglones y la primera línea.
10. **Lo recibido no se edita ni se borra.** Una corrección llega como nota de crédito.
11. **El estado del archivo:** `RECHAZADA` si no se pudo leer entero (más de 1 MB o de 5.000 renglones, vacío, una columna que falta o repetida); `CON_ERRORES` si algún comprobante tuvo errores; si no, `IMPORTADA`. Los repetidos y los distintos solos no cambian el estado.
12. **Cada archivo queda registrado,** también el rechazado y el que solo trae repetidos, con su huella SHA-256 y su contenido como texto. El de más de 1 MB se guarda sin el contenido. Subirlo responde 201 también si queda rechazado: el registro se creó. Con `simular`, se hace todo lo mismo y se revierte.
13. **En la respuesta,** `renglones`, `sin_intervencion` y `total` cuentan solo los comprobantes nuevos. Hasta 200 errores y 200 advertencias, y después "y N más".
14. **Una importación por vez:** todo va en una transacción con `pg_advisory_xact_lock`, así dos archivos iguales a la vez dejan los comprobantes una sola vez.

**Motivo:** tener los costos reales de cada intervención sin que nadie los cargue dos veces, con lo que el sistema contable ya sabe exportar.

## D-048 — El costo es el real, cuando llega del sistema contable

**Estado:** Aceptada

1. **Con el circuito de compras activado (D-046, punto 3) no hay costos estimados.** El costo de una intervención es lo que ya sumaba más los renglones recibidos (D-047) asignados a ella. Apagado, todo sigue como antes; lo ya asignado sigue contando.
2. **Un uso de un repuesto sin stock se registra sin costo,** marcado `costo_por_recibir`, por cualquier camino: a mano, al recibir un pedido o al marcar una tarea. Mandar un costo da 422 `COSTO_DEL_SISTEMA_CONTABLE`. Lo mismo al recibir un pedido, entre o no al stock.
3. **Un repuesto con stock sigue como antes:** el uso lleva el último costo conocido y su factura no suma en la intervención.
4. **A mano, solo horas y ajustes.** Servicio externo, transporte, otro, o mano de obra con importe: 409 `COSTO_DEL_SISTEMA_CONTABLE`. Lo que ya estaba cargado con importe no se toca y sigue sumando.
5. **Cada renglón se asigna entero, a una sola intervención,** en una tabla aparte (`renglon_asignaciones`): lo recibido no se edita (D-047, punto 10). Queda `ASIGNADO`, `PENDIENTE`, `STOCK` o `DESCARTADO`, y **solo suma lo `ASIGNADO`**. Vale la primera regla que corresponda:
   1. lo que decidió una persona;
   2. sin intervención válida (se busca antes por el requerimiento): `SIN_INTERVENCION`;
   3. dice una intervención y su requerimiento es de otra, las dos válidas: `NO_COINCIDE`, sin intervención. Lo que viene del sistema contable lo escribe una persona, y no se puede saber cuál de los dos números está mal. Si una está eliminada, vale la otra;
   4. el repuesto lleva stock: `STOCK`, sin mover stock;
   5. un remito interno, si en la misma intervención hay una factura del mismo artículo: `FACTURA_Y_REMITO`;
   6. la intervención ya tiene algo con importe que puede ser lo mismo (un uso del mismo repuesto sin stock, o un costo externo del mismo proveedor): `POSIBLE_REPETIDO`;
   7. una nota de crédito que dejaría en negativo el total o los repuestos: `ESPERA_FACTURA`;
   8. cualquier otro: `ASIGNADO`, esté o no el artículo en Repuestos.

   El tipo del gasto es "Repuestos" si tiene repuesto o código, o si es un remito interno. Si no, lo dice el pedido del requerimiento con la misma descripción; y si no hay ninguno igual, es "Repuestos" cuando todos los pedidos del requerimiento son materiales. En cualquier otro caso, servicio externo.
6. **El orden en que llegan las cosas no cambia el resultado.** Lo automático se vuelve a evaluar cada vez que algo cambia en la intervención; lo que decidió una persona se conserva.
7. **Se asigna también con la intervención `FINALIZADA` o `CANCELADA`,** sin reabrirla ni pedir `INTERVENCIONES_CORREGIR`. Vale solo para lo que llega del sistema contable.
8. **Si se elimina una intervención,** lo automático pasa a "sin intervención" (o a la otra intervención de su requerimiento); lo que decidió una persona queda, y no suma en ningún reporte.
9. **Nada de esto hace fallar una importación.** Si los costos nuevos dejan una intervención en negativo por un ajuste a mano, esos renglones quedan `PENDIENTE`, `SIN_PROCESAR`, con una advertencia.
10. **Quién decide:** `COSTOS_REGISTRAR` y `REPUESTOS_GESTIONAR`, sobre intervenciones que puede ver. Puede decir de qué intervención es, de qué tipo y qué repuesto es (y guardar su código en el repuesto), descartarlo con un motivo o volver a automático. Una decisión que dejaría un total negativo da 409 `TOTAL_NEGATIVO`. Elegir a mano la intervención de un repuesto con stock lo suma ahí.
11. **Cada cambio queda en el historial** de la intervención; lo automático, a nombre del usuario del sistema. Quien no tiene `COSTOS_VER` lo ve sin el importe.
12. **Los gastos se suman en un solo lugar:** la vista `v_gastos_intervencion`. La usan el total de la intervención y los reportes de costos, repuestos y evolución. Lo recibido va con la fecha del comprobante.
13. **Los avisos:** la intervención dice cuántos repuestos esperan su costo y cuánto hay por revisar; los reportes, cuántos usos de la selección esperan su costo.
14. **Lo que se había recibido antes de esta etapa** queda por revisar, `SIN_PROCESAR`, y sale con "Volver a automático".

**Motivo:** un costo estimado se confunde con un costo. Si se carga uno y después llega la factura, hay que decidir si es lo mismo o es otra cosa, y si nadie lo decide el gasto se cuenta dos veces. Sin estimados, lo que se ve es lo que se pagó, y lo que falta se dice.

---

## D-049 — Los costos entran por mail

**Estado:** Aceptada

1. **Por qué.** Administración no entra al sistema: manda el archivo de costos por mail, y le vuelve una respuesta que dice qué se leyó. Subirlo a mano queda de respaldo.
2. **Un Worker y no revisar una casilla cada tanto.** Cloudflare recibe el mail y llama al Worker `costos-entrada` (`correo/`), que se lo pasa a la API. Sin mails no hay pedidos a la API ni a la base, que se puede suspender (D-042), y no hay que guardar la contraseña de ninguna casilla.
3. **Doble control de quién lo manda.** El Worker controla que el mail sea **auténtico**: `dmarc=pass` en el primer `Authentication-Results`, y solo si es el de Cloudflare, porque los demás los puede escribir cualquiera. La API controla que esté **autorizado**, por la dirección del `From`, que es la que cubre DMARC. Un `From` vacío, repetido, con varias direcciones o dudoso no se acepta.
4. **Los autorizados:** el email de administración y hasta 5 más, en `configuracion_sistema.costos_remitentes`.
5. **Un mail no autorizado se rechaza** con un texto general, que no dice quiénes sí. No se contesta ni se guarda nada. Si no trae archivo, el Worker igual le pregunta a la API si el remitente está autorizado, antes de contestar que faltó el adjunto.
6. **Un fallo pasajero no pierde el mail:** el Worker deja salir el error y el servidor de quien lo mandó lo reintenta. Un secreto mal cargado cuenta como pasajero. Si el mail se entrega dos veces no pasa nada: el motor de importación (D-047) ya saltea lo repetido.
7. **La API no usa sesión en esa ruta:** se autentica con `ENTRADA_COSTOS_SECRETO`, comparado en tiempo constante. Sin la variable, o con menos de 32 caracteres, da 503. Lo que entra queda a nombre del usuario del sistema, con origen `MAIL`, el remitente y el `Message-ID`.
8. **Nunca se responde a una respuesta automática,** ni si la dirección del sobre no es la del `From`. El archivo se lee igual.
9. **Los registros del Worker no llevan** el contenido del archivo, los importes ni el secreto. La dirección que recibe los mails no está en el repositorio: es la variable `ENTRADA_COSTOS_DIRECCION` y una regla del panel de Cloudflare.
10. **Límite conocido.** El plan gratis de Workers da 10 ms de CPU por mail. Medido en una PC y con el Worker recién arrancado, un CSV de 10 KB pide unos 6 ms, uno de 100 KB unos 11 y uno de 1 MB unos 30. En Cloudflare falta medirlo. Si un archivo grande no entra, se manda en partes o se sube a mano.

**Motivo:** el circuito tiene que andar sin que administración entre al sistema, y sin dejar que cualquiera que sepa la dirección cargue costos.

---

## D-050 — La factura no es la llegada del material

**Estado:** Aceptada

1. **El pedido y su costo son dos cosas.** Que llegue la factura no cambia el estado de un pedido ni reanuda una intervención: "Recibido" lo marca solo una persona. La tarjeta del requerimiento dice, aparte, qué se sabe de su costo.
2. **Lo que llegó de un requerimiento** son los renglones recibidos con ese número: los asignados a su intervención y los que fueron al stock, por comprobante. Lo que está por revisar se cuenta aparte, también si no coincide con la intervención. Nunca se dice "completo": con el número solo no se sabe si falta otra factura. Sin `COSTOS_VER` la API no manda ningún importe.
3. **Cuándo un uso deja de esperar su costo.** Como antes, si llegó un renglón con su mismo repuesto (D-048). Si no, por su requerimiento: se comparan los usos que salieron de él y siguen sin su costo (U) con los renglones de repuestos asignados, de una factura o un remito interno, sin un repuesto reconocido (R):
   - R ≥ U: ninguno está pendiente ("Incluido en los costos del requerimiento 216");
   - R < U: quedan pendientes U − R, y no se sabe cuáles ("Costo sin identificar"). En los reportes por período cuentan los usos más nuevos, así los períodos suman lo mismo que la intervención;
   - R = 0: "Costo pendiente".
4. **De qué requerimiento es un uso:** del pedido que se usó al recibirlo. Uno cargado al marcar una tarea no queda unido al pedido: es del requerimiento si ese repuesto se pidió en uno solo de la intervención. Si se pidió en varios, no se sabe.
5. **Una sola cuenta:** `SQL_USOS_SIN_SU_COSTO`, en `compras/recibidos.ts`. La usan la intervención y los reportes.
6. **No cambia ningún importe ni une el uso con el renglón:** solo cambia lo que se avisa. Unirlos sigue siendo "Es este repuesto", en "Revisar" (D-048, punto 10).

**Motivo:** en el ensayo, una intervención con su factura ya sumada seguía diciendo "Costo pendiente", porque administración carga los repuestos sin código. Un aviso que no se va nunca deja de leerse.

## D-051 — Los trabajos de terceros van por requerimiento

**Estado:** Aceptada

Vale solo con el circuito activado. Apagado, las horas externas y los costos se cargan a mano, como antes.

1. **Un solo camino.** Todo trabajo de un tercero es un renglón `SERVICIO` de un requerimiento, por conseguir o ya hecho. Las horas externas sueltas se rechazan con 422 `USAR_REQUERIMIENTO`; las que ya existían se ven y se anulan igual.
2. **Un trabajo ya hecho nace enviado y realizado,** con quién vino (obligatorio), la fecha y las horas (opcionales). Existe recién cuando se envía: hasta entonces está solo en el diálogo, que pide confirmación antes de perderlo.
3. **Quién vino** es un proveedor del catálogo o un nombre libre. El nombre libre se ve en los costos y en el reporte de horas, y no crea un proveedor.
4. **Las horas son un renglón de mano de obra externa sin importe, unido a su pedido** (migración 038), uno vigente por pedido. Así los reportes no cambian ni las cuentan dos veces. Corregirlas anula ese renglón y crea otro; el motivo se pide solo con la intervención finalizada. Desde la CO6 se corrigen también quién vino y la fecha, de la misma forma.
5. **Permisos.** Marcar un servicio como realizado lleva el permiso de pedir. Las horas, además, `COSTOS_REGISTRAR`, y con la intervención finalizada, `INTERVENCIONES_CORREGIR` y un motivo.
6. **Un servicio sin enviar no se marca como realizado** (409 `SERVICIO_SIN_ENVIAR`): administración no se enteraría.
7. **El cierre.** Es una excepción a D-029: un servicio ya enviado no impide finalizar, solo se avisa. Los materiales y lo que está sin enviar siguen frenando. Si no hay ningún servicio, finalizar y resolver ahora preguntan "¿Trabajó alguien de afuera?"; con Sí, el requerimiento nace en la misma transacción que el cierre. Lo demás que se pregunta está en la D-053.
8. **Con la intervención finalizada** se puede cargar un trabajo ya hecho, con `INTERVENCIONES_CORREGIR` y un motivo que queda en el historial. No se piden materiales ni servicios por conseguir.
9. **La factura es independiente** de que esté realizado (D-050): puede llegar antes o después.
10. **"Esperando un servicio"** es el mismo estado `EN_ESPERA_REPUESTOS`. Lo dice solo el detalle, cuando todo lo abierto son servicios; desde la CO6, también el historial.

**Motivo:** en el ensayo, un trabajo externo se podía cargar como servicio pedido, que avisa pero no tenía horas, o como horas externas, que tenían horas y no avisaban a nadie. La factura llegaba y administración no sabía de qué era.

## D-052 — El requerimiento reemplaza al pedido en pantalla

**Estado:** Aceptada

Vale solo con el circuito activado. Apagado, "Pedidos" sigue como estaba.

1. **Cambia lo que se ve, no la tabla.** Un pedido es un renglón de un requerimiento; `pedidos_repuesto`, las rutas de la API y los nombres internos no cambian. Repuestos muestra "Requerimientos" en el lugar de "Pedidos", en la misma dirección.
2. **Dos estados por requerimiento, separados** (D-050): lo que se pidió (esperando, una parte, completo o cancelado) y la factura. Los renglones cancelados no cuentan.
3. **Abre en "Falta que llegue".** Es la pregunta de todos los días. Los otros filtros son la factura, los atrasados y todos.
4. **Lo que no se mandó no es un requerimiento:** se avisa arriba, con el enlace a su intervención. Un pedido de antes del circuito se ve con "Sin requerimiento".
5. **Permisos:** el de "Pedidos", y solo lo de las intervenciones que la persona puede ver. Sin `COSTOS_VER`, ningún importe.
6. **Un requerimiento puede no tener intervención** en la API: es lo que necesita reponer el stock, que queda para otra etapa.

**Motivo:** la lista de pedidos sueltos no la usaba nadie. El responsable y administración hablan por el número de requerimiento, y la pregunta es qué se pidió y todavía no llegó.

## D-053 — Quién hizo el trabajo sale de lo cargado

**Estado:** Aceptada. Cambia el punto 7 de la D-051.

1. **Tres valores:** `INTERNA`, `EXTERNA` y `MIXTA` (migración 039). En pantalla, "Personal propio", "Servicio externo" y "Personal propio y externo".
2. **Con el circuito activado no se elige: se calcula.** Trabajó alguien de afuera si hay un servicio realizado, o uno enviado y no cancelado. Trabajó la empresa si tiene horas propias cargadas.
3. **Se pregunta solo lo que falta.** Sin servicios, "¿Trabajó alguien de afuera?". Con alguno y sin horas propias, "¿También trabajó gente de la empresa?", sin contestar de antemano. Si lo que llega a la API contradice lo cargado, vale lo cargado.
4. **Después de finalizar** el valor acompaña a lo que se carga: un trabajo de afuera u horas propias olvidadas lo pasan a `MIXTA`, y cancelar el único servicio lo pasa a `INTERNA`. Queda en el historial. Marcar como realizado un servicio que ya contaba no cambia nada.
5. **Con el circuito apagado** se pregunta "¿Quién lo hizo?", con "Los dos".
6. **Una mixta aparece en los dos filtros,** porque participaron los dos, y en los totales es un grupo aparte: no se cuenta dos veces.
7. **Las intervenciones ya finalizadas no cambian.**

**Motivo:** la pregunta repetía lo que ya decían los servicios, y obligaba a elegir uno cuando habían trabajado los dos.

## D-054 — El stock de mantenimiento lo lleva este sistema

**Estado:** Aceptada

Vale para la empresa que tiene un depósito de repuestos. Si ningún repuesto lleva stock, nada cambia.

1. **El sistema contable solo ve compras.** Lo que ya está en el depósito se usa sin requerimiento y descuenta acá.
2. **"Reposición" es una consulta.** Muestra lo que hay, el mínimo, lo ya pedido, los próximos preventivos (30, 60 o 90 días) y lo que va a quedar. Pedir es el mínimo menos lo que va a quedar. Bajo el mínimo es tener menos: con exactamente el mínimo dice "Justo en el mínimo".
3. **Los próximos preventivos** salen de las intervenciones abiertas, de lo vencido sin su intervención y de la proyección del calendario, sin contar dos veces la misma tarea. Lo ya pedido para una intervención se resta de lo suyo. Se suman los de todos los sectores; el enlace aparece solo si la persona lo puede ver. De un plan por uso cuenta solo la próxima vez, con su fecha estimada, y se dice si alguno todavía no la tiene.
4. **Un requerimiento para stock no tiene intervención** (migración 040): cada renglón es un repuesto del catálogo que lleva stock. La base también lo controla. Se pide, se reenvía, se recibe y se cancela con `REPUESTOS_GESTIONAR`. Los seis perfiles quedan como estaban.
5. **El stock sube solo cuando una persona recibe.** Ni la factura ni un remito lo mueven (D-050).
6. **Puede llegar en partes.** Cada una es un ingreso, en `pedido_recepciones`; el renglón no se parte, porque es el que ya se mandó. "El resto no viene" lo cierra con lo que llegó. Lo que llega de más se acepta con una confirmación. Es solo para stock: en una intervención se recibe como antes.
7. **La factura con un requerimiento para stock va a `STOCK`** y no suma en ninguna intervención. Actualiza el último costo si se reconoce el repuesto: por su código, o por ser el único renglón pedido y facturado, sin contar fletes ni servicios. Si no, queda "Al stock, falta decir qué repuesto es": se elige en "Revisar", no frena nada y no suma en los pendientes. Si además trae una intervención, no coincide, y se elige entre las dos.
8. **El uso toma el último costo que haya al usarlo.** Si la factura llega después, no se recalcula.
9. **Usar un repuesto que lleva stock no pide el motivo** de cargar sin requerimiento (cambia D-046, 15): sale del depósito. En los que no llevan stock sigue igual.

**Pendiente, para otra etapa:** que el aviso de "Stock bajo" diga si ya hay algo pedido.

**Lo que no entra, como mejoras futuras:** la carga inicial desde el contable, varios depósitos, ubicaciones, lotes, stock valorizado y órdenes de compra.

**Motivo:** el sistema contable no sabe qué máquinas hay ni cuándo toca cada preventivo. Con el stock acá se puede saber qué va a faltar antes de que falte.
