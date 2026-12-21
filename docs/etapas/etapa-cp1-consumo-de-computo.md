# Etapa CP1 — Bajar el consumo de cómputo de Neon

## 0. Por qué

El 17/12 el proyecto de Neon superó las 100 CU-horas mensuales del plan Free y quedó bloqueado (HTTP 402) hasta que se pase a Launch o empiece el mes siguiente. La rama de producción estuvo encendida 380 de las ~403 horas del 1 al 17 de diciembre.

La causa es el disparador `avisos-envios` de `neon.ts`, que llama a `POST /api/avisos/procesar` **cada minuto** (`* * * * *`). La base se suspende recién después de 5 minutos sin consultas, así que con un llamado por minuto no se suspende nunca. Queda prendida 24/7 aunque nadie use el sistema.

Objetivo: que la base pueda suspenderse cuando nadie usa el sistema, sin perder avisos ni demorar los de fallas.

Decisión nueva: **D-042** (ver 5).

## 1. Los mails se mandan en el momento

Hoy `encolarEnvios` (en `intervenciones/notificaciones.ts`) solo deja filas `PENDIENTE` en `notificacion_envios`, y el único que las manda es el disparador. Con el disparador cada una hora, un aviso de falla tardaría hasta una hora. No sirve.

1.1. Cada pedido de la API que encola envíos los manda **antes de responder**, después del `COMMIT` de su transacción, con `procesarEnvios({ ids, presupuestoMs })`. `procesarEnvios` ya acepta `ids`.

1.2. Forma sugerida: `encolarEnvios` anota los ids encolados en un contexto del pedido (por ejemplo, `AsyncLocalStorage`), y un middleware de Hono, después del manejador, manda esos ids si el pedido terminó bien. Si el pedido falló o hizo rollback, no se manda nada. Claude Code puede proponer otra forma si es más simple, siempre que cumpla 1.3 a 1.5.

1.3. **Presupuesto corto:** como máximo 8 segundos en total para los mails de un pedido. Lo que no alcance queda `PENDIENTE` para el disparador.

1.4. **Un mail que falla no hace fallar el pedido.** El error queda en el envío, igual que hoy (intentos, `proximo_intento_en`), y el disparador lo reintenta.

1.5. **No se manda en segundo plano después de responder.** En Neon Functions, la ejecución puede congelarse apenas sale la respuesta.

1.6. Aplica a todo lo que hoy usa `encolarEnvios` dentro de un pedido: notificaciones de intervenciones y aviso de stock (`repuestos/avisoStock.ts`). Los avisos de vencimiento los genera el disparador, que ya manda los envíos en la misma corrida.

## 2. El disparador, una vez por hora

2.1. En `neon.ts`, `avisos-envios` pasa de `* * * * *` a **una vez por hora, de 6 a 21 hora de Argentina, todos los días**. Antes de escribir el cron, verificar en la documentación de Neon en qué zona horaria interpreta el cron de los disparadores (si es UTC: `0 9-23,0 * * *` equivale a 6 a 21 de Argentina; revisarlo y dejarlo comentado en `neon.ts`).

2.2. Lo que hace cada corrida no cambia: vencimientos (una vez por día), rutinas no hechas (una vez por día, D-041) y reintentos de envíos pendientes.

2.3. Los controles de "una vez por día" (`vencimientos_revisados_el`, `rutinas_revisadas_el`) siguen igual. La primera corrida del día (6:00) hace la revisión diaria.

2.4. El botón de configuración `POST /api/configuracion/avisos/procesar` queda igual, para forzar un envío a mano.

## 3. Pruebas

Correr solo en la rama de pruebas (`test-intervenciones`), con `EMAIL_TRANSPORTE=simulado`. **Ojo:** el bloqueo es de todo el proyecto, así que la rama de pruebas también está bloqueada hasta que Andrés pase a Launch. Hasta entonces, escribir el código y las pruebas, y correrlas cuando se destrabe.

3.1. Reportar una falla con el canal EMAIL activo: el envío queda `ENVIADO` al terminar el pedido, sin llamar a `/api/avisos/procesar`.

3.2. Con un transporte simulado que falla: el pedido responde bien, el envío queda pendiente con un intento, y una corrida de `/api/avisos/procesar` lo reintenta.

3.3. Un pedido que hace rollback no manda nada.

3.4. Un pedido que encola más de lo que entra en el presupuesto deja el resto `PENDIENTE`.

3.5. Al final, `npm run test:todo` en verde y las 28 tablas en 0.

No se modifican pruebas existentes sin autorización por ID. Si alguna asume que el mail sale solo con el disparador, avisar antes de tocarla.

## 4. Lo que no entra

- Nada del SAE. Para la casilla de facturas queda anotado en 5: no se revisa la casilla cada minuto, el mail tiene que llegar empujado.
- No se cambian el tamaño de cómputo ni la configuración de Neon. Eso lo hace Andrés.

## 5. Documentación

5.1. `docs/decisiones.md`, **D-042 — Los avisos se mandan al momento; el disparador corre una vez por hora**: el porqué (0), cómo se manda (1), el horario (2), y la regla para lo que venga: **ningún proceso programado puede consultar la base con una frecuencia menor a 10 minutos**, porque impide que se suspenda. La futura recepción de facturas del SAE tiene que entrar por un aviso (Worker de correo que llama a la API), no revisando una casilla cada minuto.

5.2. `docs/publicacion.md`: el horario nuevo del disparador, y que hay que redesplegar con `neon deploy` para que el cambio de `neon.ts` llegue a producción.

5.3. `docs/etapas/etapa-n1a-avisos-email.md` muestra el cron viejo: agregar una nota que remita a D-042, sin reescribir la etapa.

## 6. Publicación (la hace Andrés)

1. Pasar a Launch (ya decidido) para destrabar.
2. Con `test:todo` en verde, desplegar la API con `neon deploy` (`.env.funcion` en LF).
3. Verificar con Claude (conector de Neon) que el disparador quedó con el cron nuevo y que la próxima corrida es la esperada.
