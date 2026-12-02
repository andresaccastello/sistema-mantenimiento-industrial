# Etapa P2 — Pendientes técnicos

> **Estado:** requerimiento para implementar. Etapa de noche: al terminar, se corre `test:todo`.
> **Requisito previo:** commit `9b320e0` (AJ1), publicado.
> **Origen:** los pendientes chicos del traspaso del 2/12, que no dependen de GI-RE ni de SAE.

**Qué no entra:** nada de compras, pedidos, facturas ni SAE (esperan la reunión con Daniel); ningún cambio en la base principal.

---

## 0. Reglas de trabajo

1. **Leé `CLAUDE.md` y seguí sus reglas.** Nunca abras, leas, muestres ni modifiques ningún `.env`. Nunca te conectes a la base principal. Rama `feat/base-neon`. No se agregan dependencias.
2. **Dos commits,** cada uno pasa `npm run typecheck` solo:

   | N.º | Secciones | Mensaje |
   | :-: | :--- | :--- |
   | 1 | 1, 2, 3 y este archivo | `fix: pendientes técnicos de P2` (este archivo, `docs/etapas/etapa-p2-pendientes-tecnicos.md`, va en este commit, agregado por nombre) |
   | 2 | — | Ninguno más: las secciones 4 y 5 no cambian archivos del proyecto. |

3. **Pruebas:** las suites que toques, `test:front`, `typecheck` y `build:frontend`. Las pruebas existentes no se modifican. Con todo en verde y el commit subido, **se corre `test:todo`** (sección 6).
4. Ante cualquier duda, frenar y preguntar. **En la rama de pruebas no se borra nada** (sección 5).

Guardar este archivo como `docs/etapas/etapa-p2-pendientes-tecnicos.md`.

---

## 1. La 004 y los alcances (`CLAUDE.md`)

La 004 hace `ON CONFLICT … DO UPDATE SET alcance = …` porque, en la primera aplicación, tiene que poner el alcance a las filas que cargó la 001. Por eso **no se cambia la 004**: un `DO NOTHING` rompería una base migrada desde la 001.

En `CLAUDE.md`, en la parte de migraciones, sumar: **"La 004 vuelve a poner los alcances de ADMINISTRADOR, RESPONSABLE_MANTENIMIENTO, OPERARIO y CONSULTA cada vez que se reaplica. Una migración que cambie el alcance de uno de esos permisos tiene que sumar el mismo cambio en la 004."** Es la misma regla que ya rige para los `CHECK` de la 007.

## 2. El distintivo "Preventivo" en azul

En `componentes/maquinas/IntervencionesMaquina.tsx`, el distintivo "Preventivo" usa `color="teal"`. Tiene que usar el azul del tema, `var(--sm-preventivo)`, como los gráficos. Buscá en todo el front los distintivos de tipo de intervención y dejá un solo criterio: **preventivo en `--sm-preventivo`**, sin colores escritos a mano. Si conviene, una función en `lib/` con su prueba FE (las siguientes libres).

## 3. El aviso de rutinas para el operario

Hoy el aviso `RUTINAS_NO_HECHAS` le llega al operario **sin enlace**, porque no tiene `REPORTES_CONSULTAR`. Con `RUTINAS_REALIZAR` y sin `REPORTES_CONSULTAR`, el aviso lleva a **Tareas de hoy** (`/rutinas`). Con `REPORTES_CONSULTAR`, sigue como hoy. Prueba FE en la misma función que decide el destino.

## 4. La revisión de HE1 (sin cambios de código)

El informe de la Etapa HE1 (`docs/etapas/etapa-he1-horometro-estimado.md`) nunca llegó. Verificá la HE1 contra su especificación y escribí **su informe** según su sección 8: los hashes que la implementaron, la salida de sus suites, las pruebas que tocó, el SQL de las dos vistas, la búsqueda de colores escritos a mano y los desvíos que encuentres. Si algo de la especificación no está hecho, informalo; **no lo arregles**.

Además: confirmá si se hizo la limpieza de "medidores ajenos" en las pruebas (un prompt anterior la pedía). Decí qué pruebas lo hacen o que no se hizo.

## 5. Inventario de la rama de pruebas (sin borrar nada)

La rama de pruebas tiene datos que no borra ninguna prueba: cargas manuales (máquinas COM-01 y TOR-01, la rutina 91, el usuario "prueba preuba", las intervenciones 20110, 20111 y 20447 a 20450) y restos de pruebas viejas (por ejemplo, máquinas e intervenciones con el sufijo `mwyc7e`). Con consultas **de solo lectura**:

- agrupá lo que quedó por origen: cargas manuales, y por sufijo o prefijo de prueba (qué suite lo dejó, si se puede saber);
- contá filas por tabla en cada grupo;
- proponé el orden de borrado que respete las claves foráneas.

**No borres nada.** El borrado se hace después, con la lista y el OK de Andrés.

## 6. `test:todo`

Con el commit subido y `git status` sin archivos modificados (los sin seguimiento de `docs/evidencia/` no importan), corré `npm run test:todo -- noche-2026-12-03` y guardá la salida en `docs/evidencia/noche-2026-12-03-pruebas.log`, sin commitearla. Si algo falla, no lo arregles: informalo.

---

## 7. Cierre e informe

1. El hash.
2. Las salidas de las suites de la regla 3, el typecheck y el build.
3. El informe de HE1 (sección 4) y lo de los medidores ajenos.
4. El inventario de la sección 5.
5. El resultado de `test:todo`: total, pasan, fallan, el control de las 28 tablas, la duración y el detalle de cada falla con su hipótesis.
6. Desvíos y dudas.
