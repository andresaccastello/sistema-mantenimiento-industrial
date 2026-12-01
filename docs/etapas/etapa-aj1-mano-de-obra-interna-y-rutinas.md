# Etapa AJ1 — Mano de obra interna sin costo y aviso de rutinas no hechas

> **Estado:** requerimiento para implementar. Etapa de día.
> **Requisito previo:** la Etapa RP1 (filtro por máquina), terminada.
> **Origen:** Andrés, al grabar la guía de uso (1/12):
> - la mano de obra **interna** no tiene que sumar al costo de mantenimiento: es sueldo; la externa sí, porque tiene factura;
> - las tareas de rutina que no se hicieron tienen que avisarse, **solo por la campanita**, sin mail.

**Qué no entra:** mails por rutinas; cambios en las reglas de Configuración; avisos de rutinas del mismo día.

---

## 0. Reglas de trabajo

1. **Leé `CLAUDE.md` y seguí sus reglas.** Nunca abras, leas, muestres ni modifiques ningún `.env`. Nunca te conectes a la base principal. Rama `feat/base-neon`. No se agregan dependencias.
2. **Cuatro commits,** cada uno pasa `npm run typecheck` solo:

   | N.º | Secciones | Mensaje |
   | :-: | :--- | :--- |
   | 1 | 1, 3 (la parte de la 030) y 4.1 | `feat: la mano de obra interna registra horas y no suma al costo (D-040)` |
   | 2 | 2, 3 (el resto) y 4.2 | `feat: aviso de tareas de rutina no hechas (D-041)` |
   | 3 | 6 | `fix(api): una máquina inactiva elegida en Reportes cuenta en todos los reportes` |
   | 4 | — | `docs: especificaciones de RP1 y AJ1`: solo `docs/etapas/etapa-rp1-filtro-por-maquina.md` y este archivo, agregados por nombre |

3. **Números:** decisiones **D-040** y **D-041**; migraciones **030** (mano de obra) y **031** (aviso); pruebas del front, las siguientes libres después de las de RP1. Anotalos en el informe.
4. **Pruebas existentes:** se pueden modificar **solo** las que cargan mano de obra **interna** con importe o con valor hora, para que respeten la regla nueva. Listalas con su ID en el informe, con qué cambiaste. Ninguna otra.
5. **Pruebas que se corren:** `test:costos`, `test:intervenciones`, `test:reportes`, `test:reportes-evolucion`, `test:rutinas`, `test:notificaciones`, `test:avisos`, las suites de migración nuevas y las que toques, más `test:front`, `typecheck` y `build:frontend`. **No correr `test:todo`.**
6. Ante cualquier duda, frenar y preguntar.

Guardar este archivo como `docs/etapas/etapa-aj1-mano-de-obra-interna-y-rutinas.md`.

---

## 1. Mano de obra interna (primer commit)

**La regla (D-040):** un renglón de mano de obra con una **persona interna** (`usuario_id`) registra **solo horas**: `importe = 0` y `valor_hora` vacío. Uno con un **proveedor** (`proveedor_id`) sigue como hoy, con importe o con horas × valor hora.

- **API:** al crear o editar un renglón interno, si llega `importe` distinto de 0 o `valor_hora`, responde 422 `DATOS_INVALIDOS` con el mensaje "La mano de obra interna registra solo horas: no suma al costo". El sistema guarda `importe = 0`.
- **Migración 030:** pone `importe = 0` y `valor_hora = NULL` en los renglones internos que ya existan (en la base principal no hay ninguno) y agrega el `CHECK` `usuario_id IS NULL OR (importe = 0 AND valor_hora IS NULL)`. Se puede reaplicar.
- **Totales y reportes:** no cambia ningún cálculo: como el importe interno es 0, ya no suma. Las **horas por persona** de Reportes → Costos siguen igual, con las horas internas.
- **Pantalla "Agregar costo" → Mano de obra:** con una persona interna, solo se piden las horas, con la nota "La mano de obra interna registra las horas; no suma al costo (es sueldo)". Con un proveedor, como hoy.
- **El detalle de la intervención** muestra los renglones internos con sus horas y "Sin costo".
- **D-040** en `docs/decisiones.md`, con este motivo: la mano de obra interna ya se paga con el sueldo; sumarla duplicaría el costo. Las horas se siguen registrando para saber cuánto trabajo llevó cada intervención.

## 2. Aviso de tareas de rutina no hechas (segundo commit)

**La regla (D-041):** cada mañana, un **resumen** en la campanita con las tareas de rutina que quedaron sin hacer. **Nunca por mail.**

- **Qué cuenta:**
  - las **diarias** que correspondían **ayer** (con `rutina_corresponde`, que respeta el sábado y el domingo) y no tienen marca;
  - los **lunes**, además, las **semanales** de la semana anterior (con `periodo_rutina`) que no tienen marca.
  - Solo rutinas activas y vigentes en esa fecha, de máquinas activas.
- **Quién lo recibe:** los usuarios activos con el permiso **`RUTINAS_REALIZAR`**, cada uno con **las tareas de su alcance**: con `TODAS`, todas; con `SECTORES` (el operario), solo las de sus sectores. Hoy son Administrador, Responsable de mantenimiento, I+D y Operario. Quien no tenga ninguna tarea pendiente en su alcance no recibe nada. No se agrega un permiso nuevo.
- **El aviso:** un solo aviso por usuario y por día, tipo nuevo **`RUTINAS_NO_HECHAS`**, prioridad `NORMAL`, sin máquina ni intervención. Título: "Tareas de rutina sin hacer"; mensaje: "Ayer quedaron N tareas sin hacer: …", con hasta 5 tareas ("CÓDIGO · máquina: tarea") y "y M más" si hay más. Al tocarlo, abre Reportes → Rutinas con el período que incluye esa fecha.
- **Cuándo corre:** dentro del mismo procesamiento que ya corre cada minuto (`/api/avisos/procesar`), como los vencimientos: una vez por día, con una columna nueva **`configuracion_sistema.rutinas_revisadas_el`**, controlada con bloqueo de fila para no avisar dos veces. Si el procesamiento estuvo parado, revisa los días pendientes, **hasta 7 hacia atrás**. La primera vez (columna vacía) revisa solo ayer.
- **Mail:** este tipo **no** tiene regla de email ni aparece en Configuración → Avisos por email, y nunca encola envíos.
- **Migración 031:** suma `RUTINAS_NO_HECHAS` a los `CHECK` de `tipo_evento` (en la última que lo define y en las anteriores que lo borran y recrean, según la regla de `CLAUDE.md`) y agrega la columna. Se puede reaplicar.
- **D-041** en `docs/decisiones.md`, con este motivo: las tareas de rutina no tienen estados ni avisos (RT1); el pedido es un recordatorio liviano, sin mails, que no las vuelva burocráticas.

## 3. Pruebas del backend

**De las migraciones:** las dos se aplican dos veces sin error; la 030 deja en 0 un renglón interno con importe; el `CHECK` rechaza un interno con importe o con valor hora; la 031 acepta el tipo nuevo y la reaplicación de las anteriores no lo saca.

**Mano de obra:**
- un renglón interno con horas se guarda con importe 0 y no cambia el total;
- con `importe` o con `valor_hora`, 422;
- uno externo sigue como hoy;
- las horas por persona de Reportes → Costos incluyen las internas.

**Aviso de rutinas,** con fechas fijas y datos propios:
- una diaria sin marca ayer genera un aviso para el responsable y para el operario de ese sector, y no para un operario de otro sector;
- con la marca, no hay aviso; un usuario sin tareas pendientes no recibe nada;
- un sábado sin `incluye_sabado` y un domingo no cuentan;
- un lunes, una semanal sin marca la semana anterior entra en el resumen;
- correr el procesamiento dos veces el mismo día da un solo aviso; con la columna 3 días atrás, revisa esos 3 días;
- nunca se encola un envío por mail.

## 4. Front

**4.1 (primer commit):** la regla del formulario de mano de obra en una función de `lib/`, con su prueba FE: interna, solo horas; externa, como hoy.

**4.2 (segundo commit):** el destino del aviso `RUTINAS_NO_HECHAS` (Reportes → Rutinas con el período de esa fecha), en la función que ya decide adónde lleva cada aviso, con su prueba FE.

---

## 6. Una máquina inactiva elegida en Reportes (tercer commit)

Después de RP1, Indicadores, Inactividad, la parte de indicadores de Evolución y Rutinas cuentan solo máquinas activas, así que una máquina inactiva elegida en el filtro sale vacía, mientras Costos, Repuestos, Tiempos, Preventivos y Compras sí la muestran.

- **Con `maquina_id`,** esos cuatro reportes cuentan esa máquina aunque esté inactiva, en el período pedido. Sin `maquina_id`, siguen contando solo las activas, como hoy.
- **Prueba nueva** en cada suite: una máquina inactiva con una detención y una rutina en el período aparece con `maquina_id` y no aparece sin él.

---

## 5. Cierre e informe

**Criterios de cierre:** las secciones 1 a 4 y 6 en cuatro commits; las pruebas de la regla 5 en verde; push en `feat/base-neon`.

**Informe,** con las salidas tal cual:
1. Los hashes, las decisiones, las migraciones y los números de prueba usados.
2. La salida de cada suite, el typecheck, `test:front` y el build.
3. Las pruebas existentes que modificaste (regla 4), con su ID y qué cambió.
4. Una captura de "Agregar costo" con una persona interna, y una del aviso en la campanita.
5. Desvíos y dudas.

**En la base principal** (después del `test:todo` en verde): se aplican la 030 y la 031.
