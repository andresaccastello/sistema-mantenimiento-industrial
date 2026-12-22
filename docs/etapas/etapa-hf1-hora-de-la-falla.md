# Etapa HF1 — La hora real de la falla

## 0. Por qué

En planta, cuando se rompe una máquina, primero se llama al técnico y se avisa por otros medios. La falla se carga en el sistema después, a veces cuando ya está arreglada. Hoy el sistema toma como límite inferior de todas las horas **la hora de carga** de la intervención (`fecha_creacion`):

- Al crear la correctiva, la hora es la de carga y la pantalla no la pide (`intervenciones.ts:126`).
- "Detuvo la máquina" al crearla pone el `desde` de la detención en la hora de carga (`intervenciones.ts:150`).
- Registrar una detención después, iniciar, finalizar, resolver ahora y reabrir no aceptan horas anteriores a la creación (`detenciones.ts:507` y equivalentes).

Consecuencia: si la máquina paró a las 8:00 y la falla se carga a las 10:00, esas dos horas no quedan en ningún lado y no se pueden corregir. La inactividad que muestran los reportes sale más corta que la real, y un arreglo hecho antes de cargar la falla no se puede registrar con su hora real.

El modelo no cambia (intervención, estados, tiempos, períodos de detención). Cambia una regla: **el límite inferior de las horas pasa a ser la hora de la falla, no la hora de carga.**

Decisión nueva: **D-043**. Migración nueva: **032**.

## 1. La hora de la falla

1.1. Migración 032 (reaplicable): columna `intervenciones.fecha_falla timestamptz NULL`. Para las correctivas existentes se completa con `fecha_creacion`. Las preventivas la dejan en `NULL`: arrancan cuando se generan, no por una falla.

1.2. Restricciones (CHECK en la 032, y validación en la API con mensajes claros):
- `fecha_falla <= fecha_creacion` (no puede ser posterior a la carga).
- Si hay `fecha_inicio`: `fecha_inicio >= fecha_falla`.

1.3. **Al crear una correctiva**, la API acepta `fecha_falla` opcional:
- Si no viene, es la hora de carga (comportamiento de hoy).
- Si viene, tiene que estar entre **7 días antes** y la hora actual. Se admite un minuto de tolerancia por diferencias de reloj. Fuera de rango: 422 con código `FECHA_FALLA_FUERA_DE_RANGO`.

1.4. **"Detuvo la máquina" al crear**: el `desde` del período de detención es `fecha_falla`, no la hora de carga.

1.5. **Corregir la hora de la falla después**: quien puede editar la intervención puede cambiar `fecha_falla` mientras la intervención no esté FINALIZADA ni CANCELADA. Valen las reglas de 1.2 y 1.3, y no puede quedar después del `desde` de ninguna detención de la intervención ni de `fecha_inicio`. El cambio queda en la auditoría (valor anterior, valor nuevo, usuario).

`fecha_creacion` no se toca nunca: sigue siendo cuándo se registró.

## 2. El límite inferior de las demás horas

Donde hoy el límite inferior es `fecha_creacion`, pasa a ser **`COALESCE(fecha_falla, fecha_creacion)`**:

| Acción | Límite inferior nuevo |
|---|---|
| Registrar una detención después | la hora de la falla |
| Iniciar | la hora de la falla |
| Resolver ahora | la hora de la falla |
| Finalizar | sigue siendo la hora de inicio |
| Reabrir con la máquina detenida | la hora de la falla |
| Confirmar recuperación | sigue siendo el comienzo de la detención |

Para las preventivas (`fecha_falla` NULL) no cambia nada.

Queda **fuera**: "esperar repuestos" y "reanudar" siguen sin fecha efectiva.

## 3. Tiempos y reportes

3.1. En `v_intervencion_tiempos`, el **tiempo de espera** (`espera_minutos`) y el **tiempo total** (`tiempo_total_minutos`) se cuentan desde `COALESCE(fecha_falla, fecha_creacion)`, no desde `fecha_creacion`. En una correctiva cargada tarde, la espera real es desde que se rompió hasta que se empezó a trabajar.

3.2. La inactividad no cambia de fórmula: ya sale de los períodos de detención, que ahora pueden empezar a la hora real.

3.3. Revisar qué reportes usan `espera_minutos` o `tiempo_total_minutos` (por ejemplo, MTTR o tiempos de respuesta) y dejar anotado en el informe cuáles cambian de valor para las correctivas existentes. Con la 032 completando `fecha_falla = fecha_creacion`, los valores históricos no cambian.

## 4. Pantallas

4.1. **Reportar falla** (incluido el celular del operario): debajo de "Detuvo la máquina", un control discreto, **"¿Se rompió antes? Cambiar hora"**, cerrado por defecto. Abierto, muestra fecha y hora, con el valor actual precargado y el rango de 1.3. El formulario no se alarga para el que reporta en el momento.

4.2. **Detalle de la intervención**: si `fecha_falla` es distinta de `fecha_creacion`, mostrar las dos: "Falla: 8:00 · Cargada: 10:00". Con permiso de edición y en los estados de 1.5, un botón para corregir la hora de la falla.

4.3. Los selectores de hora de iniciar, resolver ahora, registrar detención y reabrir usan el límite nuevo de 2.

4.4. Los avisos (campanita y mail) de una falla cargada con hora anterior dicen las dos horas: "Falla a las 8:00, reportada a las 10:00".

## 5. Pruebas

Solo en la rama de pruebas, con datos propios que se crean y se borran.

- Crear una correctiva sin `fecha_falla`: queda igual a la hora de carga.
- Crear con `fecha_falla` 2 horas antes y "detuvo la máquina": la detención empieza 2 horas antes y la inactividad la cuenta.
- `fecha_falla` en el futuro, o más de 7 días atrás: 422 `FECHA_FALLA_FUERA_DE_RANGO`.
- Iniciar con una hora entre la falla y la carga: se acepta. Antes de la falla: se rechaza.
- Registrar una detención después con `desde` entre la falla y la carga: se acepta.
- Corregir `fecha_falla`: se acepta dentro de las reglas, queda en la auditoría, se rechaza si queda después de una detención o del inicio, y se rechaza en FINALIZADA o CANCELADA.
- Preventiva: `fecha_falla` NULL y los límites de siempre.
- `espera_minutos` de una correctiva cargada tarde se cuenta desde la falla.
- Migración 032: reaplicable; las correctivas existentes quedan con `fecha_falla = fecha_creacion` y las preventivas en NULL.
- Front: las pruebas que correspondan, desde el número FE-206.

No se modifican pruebas existentes sin autorización por ID. Si alguna espera que una hora anterior a la creación se rechace, avisar antes de tocarla.

Al final, `npm run test:todo` en verde y las 28 tablas en 0.

## 6. Documentación

- `docs/decisiones.md`, **D-043 — La hora de la falla es el límite inferior de los tiempos de una correctiva**: el porqué (0), las reglas (1 y 2), el rango de 7 días y que `fecha_creacion` sigue siendo la hora de registro.
- `docs/modelo-datos.md`: la columna nueva y sus restricciones.
- Si el análisis de intervenciones describe que los tiempos se cuentan desde la creación, agregar una nota que remita a la D-043.

## 7. Publicación

1. Migración 032 en producción: la aplica Claude por el conector de Neon, con el OK de Andrés.
2. API: `neon deploy` (lo hace Andrés).
3. Front: `git push origin feat/base-neon:main` (lo hace Andrés).
