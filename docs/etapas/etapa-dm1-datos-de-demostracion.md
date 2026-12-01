# Etapa DM1 — Datos de demostración

> **Estado:** requerimiento para implementar. Etapa de día.
> **Requisito previo:** GR1, terminada.
> **Origen:** los gráficos, el calendario y los reportes se ven vacíos con los datos de hoy. Hacen falta datos creíbles para:
> - la segunda revisión del profesor;
> - la defensa;
> - mostrarle el sistema a GI-RE.

**La idea en una línea:** un script carga en una **rama de Neon aparte, `demo`**, una planta inventada con tres meses de historia. Para volver a empezar se borra la rama y se crea de nuevo. No hay script de borrado.

**Por qué en una rama aparte:**
- **las pruebas siguen corriendo en la rama de pruebas, limpia,** y no tocan la demo;
- **la demo no ensucia `test:todo`,** que controla que las tablas queden en 0;
- **volver a empezar** es borrar la rama y volver a crearla, en un minuto.

**Qué no entra:**
- datos reales de GI-RE;
- cargar la demo en la base principal: **el script se niega a hacerlo.**

---

## 0. Reglas de trabajo

1. **Leé `CLAUDE.md` entero y seguí sus reglas.**
   - **Nunca abras, leas, muestres ni modifiques ningún `.env`**, tampoco `.env.demo`.
   - **El script contra la rama `demo` lo corre Andrés, no Claude Code.**
   - Rama `feat/base-neon`. **No se agregan dependencias.**
2. **Dos commits.** Cada uno tiene que pasar `npm run typecheck` solo:

   | N.º | Secciones | Mensaje |
   | :-: | :--- | :--- |
   | 1 | 1, 2 y 5 | `feat: generador de datos de demostración` |
   | 2 | 3 y 4 | `feat: script de carga de la demostración e instructivo` |

3. **Pruebas:**
   - `test:demo` (nueva): son pruebas del generador, sin base de datos;
   - además, `typecheck`;
   - **no correr `test:todo`.**
4. **Ante cualquier duda, frenar y preguntar.**

Guardar este archivo como `docs/etapas/etapa-dm1-datos-de-demostracion.md`.

---

## 1. El generador (primer commit)

**Va en `scripts/demo/generador.ts`.** Es una función pura: recibe una semilla y la fecha de hoy, y devuelve todo el conjunto de datos como objetos, sin tocar la base. Con la misma semilla y la misma fecha, da siempre lo mismo.

**Qué genera:**
- **Nombres inventados y genéricos.** Ninguno de GI-RE, ni de empresas reales conocidas, ni de SolGest.

| Qué | Cuánto | Detalle |
| :--- | :--- | :--- |
| Plantas | 2 | "Planta Norte" y "Planta Sur". |
| Sectores | 5 | Mecanizado, Soldadura, Pintura, Envasado y Servicios generales. |
| Criticidades | Las que ya existen | Al menos una máquina en cada una, con 3 de prioridad alta. |
| Máquinas | 12 | Tornos CNC, centro de mecanizado, plegadora, compresor de tornillo, soldadora MIG, cabina de pintura, envasadora, caldera, autoelevador, tablero eléctrico, camioneta y un grupo de matafuegos. Una queda fuera de servicio. |
| Medidores | 5 | **Horas:** compresor, autoelevador y centro de mecanizado; **kilómetros:** la camioneta; **ciclos:** la envasadora. Cada uno con uso declarado y lecturas cada 7 a 10 días durante 90 días, a un ritmo con algo de ruido. **En uno, el ritmo real se aparta más del 25 % del declarado.** |
| Planes preventivos | 8 | Por fecha (caldera, matafuegos y tablero), por uso (compresor y autoelevador) y por los dos (envasadora). Con tareas y repuestos previstos. |
| Tareas de rutina | 6 | Diarias y semanales, con un 85 % de días hechos durante 4 semanas: se tienen que ver huecos rojos. |
| Proveedores | 6 | Rodamientos, hidráulica, electricidad, matafuegos, lubricantes y un taller externo. Con código SAE inventado, contacto, teléfono y mail `@ejemplo.com`. |
| Repuestos | 15 | 10 con control de stock y mínimo (dos ya en su mínimo) y 5 sin control. |
| Usuarios | 7 | Un administrador, dos responsables, tres operarios con sus sectores y uno de Consulta. **La contraseña sale de la variable `DEMO_PASSWORD`**: no se escribe en el código. |
| Correctivas finalizadas | Unas 45 | En 90 días, **con menos por mes a medida que pasa el tiempo**: así los gráficos cuentan "las fallas bajaron desde que hay preventivos". Cada una con responsable, detención (con o sin), mano de obra interna y externa, y repuestos usados. |
| Preventivas finalizadas | Unas 20 | Generadas desde los planes, con sus tareas marcadas. |
| Abiertas hoy | 4 | Una pendiente sin asignar, una en proceso, una esperando repuestos con un pedido abierto, y una máquina crítica detenida desde hace pocas horas. |
| Documentos | 3 o 4 máquinas | Con enlaces a `https://ejemplo.com/...`. |

**Las proporciones** tienen que dar gráficos con forma:
- la inactividad, concentrada en 2 o 3 máquinas;
- los costos, con más mano de obra externa que repuestos, como dijo GI-RE (el 80 % del trabajo es externo).

## 2. Las pruebas del generador (primer commit)

**`scripts/demo/generador.test.ts`,** con el script `test:demo`, sin base de datos:

| N.º | Qué se prueba |
| :-: | :--- |
| DM-01 | La misma semilla y la misma fecha dan exactamente el mismo resultado. |
| DM-02 | Las cantidades de la tabla de la sección 1, dentro de sus rangos. |
| DM-03 | La coherencia: cada intervención es de una máquina existente; las fechas van en orden (creación, inicio, fin); ninguna detención termina antes de empezar; las lecturas de cada medidor no bajan nunca. |
| DM-04 | Las fallas por mes bajan: el último mes completo tiene menos que el primero. |
| DM-05 | No aparece ningún nombre de una lista de prohibidos: GI-RE, GIRE, SolGest y los nombres reales del caso que ya conocés por el repositorio. |
| DM-06 | Ningún mail fuera de `@ejemplo.com`, y ninguna URL fuera de `https://ejemplo.com`. |

## 3. La carga (segundo commit)

**Va en `scripts/demo/cargar-demo.ts`, y se corre con `tsx`.**

**Uso:**

```
npx tsx --env-file=.env.demo scripts/demo/cargar-demo.ts --api http://localhost:3001 [--semilla 7]
```

### 3.1 Las protecciones, antes de escribir nada

1. **Se conecta con `DATABASE_URL`** y muestra **solo** `current_database()` y `current_user`.
2. **Se niega a seguir si la base ya tiene datos de uso:** alguna máquina, o alguna intervención, o más usuarios que `ADMIN001` y el del sistema. Así no puede correr ni sobre la base principal (que va a tener los datos de GI-RE) ni sobre la rama de pruebas (que tiene los de la demo vieja).
   - **El mensaje:** "Esta base ya tiene datos. La demo se carga solo en una rama nueva y vacía."
3. **Pide escribir `CARGAR DEMO`.**
4. **Revisa que la API de `--api` responda `/health/db`** y que apunte a la misma base: `current_database()` por SQL tiene que coincidir con lo que informe la API. Si `/health/db` no lo informa, se compara por otra vía y se explica en el informe.

### 3.2 Cómo carga

**Lo que tiene reglas de negocio de hoy va por la API,** con un usuario administrador de carga que el script crea por SQL, con una contraseña al azar que no se muestra nunca:
- el catálogo: plantas, sectores, máquinas, proveedores, repuestos, medidores, planes, rutinas, documentos y usuarios;
- las 4 intervenciones abiertas y el pedido abierto.

**La historia** (lecturas, intervenciones finalizadas con sus detenciones, costos, consumos y movimientos de stock, tareas marcadas, registros de rutina) **va por SQL, con fechas pasadas.** Se arma igual que lo hacen las suites que ya construyen intervenciones por SQL (T-12, EV y RPV): un solo módulo, `scripts/demo/historia.ts`, con una función por tipo de hecho, que deja todo coherente. Por ejemplo, un consumo de stock lleva su movimiento, y el stock final es la suma de sus movimientos.

**Al final:**
- **desactiva el usuario de carga;**
- **controla por la API:**
  - `/reportes/indicadores` y `/reportes/evolucion` de los últimos 90 días responden 200;
  - la suma de la evolución da igual que los indicadores;
  - el stock de cada repuesto coincide con sus movimientos;
- **muestra un resumen de cantidades.**

**Si algo falla a la mitad, frena y lo dice.** Para volver a empezar se borra la rama: el script no intenta deshacer.

## 4. El instructivo (segundo commit)

**`docs/demo.md`,** para Andrés:

1. **La rama:** en Neon, crear la rama `demo` **desde la rama de pruebas**, que tiene todas las migraciones. Vaciarla de datos de prueba no hace falta: el script se niega si hay datos, así que se usa la opción de crear la rama **con solo el esquema**, si Neon la ofrece. Si no, se crea vacía y se le corren las migraciones con `scripts/migrar.mjs` (el de PUB1) o con lo que haya.
2. **`.env.demo`:** una copia del `.env`, con el `DATABASE_URL` de la rama `demo` y una `DEMO_PASSWORD`.
3. **La API de la demo, en otro puerto,** con el mail simulado:
   ```
   set EMAIL_TRANSPORTE=simulado&& set PORT=3001&& npx tsx --env-file=.env.demo backend/server.ts
   ```
   Si `server.ts` no lee `PORT`, que lo lea, con 3000 por omisión. Es la única línea de código del backend que se toca.
4. **La carga:** correr el script de la sección 3.
5. **Para mostrarla:** el front apuntando a la API de la demo. Por ejemplo, `VITE_API_PROXY=http://localhost:3001` en el proxy de Vite (`vite.config.ts` lee esa variable, con el 3000 por omisión).
6. **Para volver a empezar:** borrar la rama `demo` y repetir.

## 5. El cuidado con los datos (primer commit)

**Todo lo inventado tiene que sonar real, sin ser de nadie.** El generador tiene una lista de nombres, apellidos, empresas y calles genéricos.

**Lo que no puede aparecer:**
- **apellidos raros que identifiquen a una persona;**
- **marcas reales en los nombres de los proveedores.** En las máquinas, se nombran por su tipo, sin marca y sin modelo.

---

## 6. Cierre e informe

**Criterios de cierre:**
1. Las secciones 1 a 5 están hechas, en dos commits que compilan solos.
2. `test:demo` y el typecheck están en verde.
3. Se hizo push en `feat/base-neon`.

**El informe.** Las salidas van pegadas tal cual:
1. Los hashes.
2. Las salidas de `test:demo` y del typecheck.
3. Las cantidades que genera la semilla 7.
4. Una muestra de 5 intervenciones generadas, en JSON.
5. Cómo se protege la carga (sección 3.1).
6. Los desvíos y las dudas.

**La carga real contra la rama `demo` la hace Andrés,** y el revisor recorre la demo con los datos cargados.
