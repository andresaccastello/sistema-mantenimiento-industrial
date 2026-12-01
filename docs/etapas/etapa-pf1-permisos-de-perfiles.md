# Etapa PF1 — Permisos de I+D y Dirección

> **Estado:** requerimiento para implementar. Etapa de día.
> **Requisito previo:** commit `5bd6cfa` (pruebas 3 y 4 de la 009).
> **Origen:** el arreglo de la 009 del 30/11. Al reaplicarse, la 009 copiaba a I_D y DIRECCION los permisos que la 024 y la 025 les dieron a sus perfiles base. Esas 4 filas se borraron de la rama de pruebas, pero son justo las que esos perfiles necesitan: RT1 y AV1 no dijeron qué pasaba con I_D y DIRECCION. La 018 sí se acordó de I_D.

**La idea en una línea:** I_D vuelve a tener lo mismo que RESPONSABLE_MANTENIMIENTO, y DIRECCION lo de CONSULTA más los avisos de falla, dados en forma explícita en la migración 029; y una prueba avisa la próxima vez que un permiso nuevo se olvide de un perfil.

**Qué no entra:**
- código de la API o del front: el menú, las tareas de hoy y los avisos ya se resuelven por permiso;
- cambios en la 009, la 024 o la 025;
- el `DO UPDATE SET alcance = 'TODAS'` de la 004, que queda como pendiente aparte.

---

## 0. Reglas de trabajo

1. **Leé `CLAUDE.md` y seguí sus reglas.** Nunca abras, leas, muestres ni modifiques ningún `.env`. Nunca te conectes a la base principal. Rama `feat/base-neon`. No se agregan dependencias.
2. **Un commit:** `feat(db): permisos de I+D y Dirección para rutinas y avisos (D-039)`.
3. **Números:** decisión D-039, migración 029, pruebas M29-01 a M29-04. No hay FE.
4. **Pruebas existentes que se pueden modificar:** M24-07 y M25-04 (sección 2.2), y en `migration_009.test.ts` solo el comentario de `POSTERIORES_A_LA_009`. Ninguna otra.
5. **Pruebas que se corren, en Neon y en este orden:** `test:migration-029` (es la que aplica la 029 en la rama de pruebas), `test:migration-009`, `test:migration-018`, `test:migration-024`, `test:migration-025`, `test:usuarios`, `test:rutinas` y `test:avisos-criticos`. Además, `npm run typecheck`. **No correr `test:todo`.**
6. Ante cualquier duda, frenar y preguntar.

Guardar este archivo como `docs/etapas/etapa-pf1-permisos-de-perfiles.md`.

---

## 1. La migración `029_permisos_perfiles.sql`

Con su `BEGIN` y su `COMMIT`, como las demás:

| Perfil | Permiso | Alcance |
| :--- | :--- | :--- |
| I_D | `RUTINAS_REALIZAR` | `TODAS` |
| I_D | `NOTIFICACIONES_CRITICAS_RECIBIR` | `TODAS` |
| I_D | `NOTIFICACIONES_STOCK_RECIBIR` | `TODAS` |
| DIRECCION | `NOTIFICACIONES_CRITICAS_RECIBIR` | `TODAS` |

- Un solo `INSERT … SELECT` desde una lista `VALUES` (perfil, permiso, alcance), con `JOIN` a `perfiles` y a `permisos`, y `ON CONFLICT (perfil_id, permiso_id) DO NOTHING`, como la 025.
- **Nunca copiando los permisos de otro perfil.**
- Si la fila ya existe con otro alcance, no se toca: reaplicar la 029 no deshace un cambio posterior.
- No toca otros perfiles ni otros permisos.

En `package.json`, el script `test:migration-029`, como los demás.

---

## 2. Las pruebas

### 2.1 `migration_029.test.ts` (M29)

Con el mismo bloqueo de rama que las demás suites de migración. Lo único que deja en la base es la 029 aplicada.

| N.º | Qué se prueba |
| :-: | :--- |
| M29-01 | Se aplica dos veces sin error, y no quedan filas repetidas. |
| M29-02 | Las 4 filas de la tabla de la sección 1, con su alcance. |
| M29-03 | **La definición de los perfiles, con todos los permisos que existan:** I_D tiene exactamente los mismos permisos y alcances que RESPONSABLE_MANTENIMIENTO, y DIRECCION exactamente los de CONSULTA más `NOTIFICACIONES_FALLAS_RECIBIR` (`TODAS`). Si algún día una diferencia es a propósito, va en una lista de excepciones al principio de la prueba, con el número de su decisión; hoy la lista está vacía. Si falla, el mensaje dice qué permiso sobra o falta, y en qué perfil. |
| M29-04 | Dentro de una transacción que se deshace: se cambia a `SECTORES` el alcance de `RUTINAS_REALIZAR` de I_D, se reaplica la 029 sin su `BEGIN` ni su `COMMIT` (como M25-05) y el alcance sigue en `SECTORES`. |

### 2.2 Las que cambian

- **M24-07:** `RUTINAS_REALIZAR` lo tienen ADMINISTRADOR `TODAS`, I_D `TODAS`, OPERARIO `SECTORES` y RESPONSABLE_MANTENIMIENTO `TODAS`. Los textos de `cuando` dicen que es después de la 024 y la 029.
- **M25-04:** `NOTIFICACIONES_CRITICAS_RECIBIR` lo tienen ADMINISTRADOR, CONSULTA, DIRECCION, I_D y RESPONSABLE_MANTENIMIENTO; `NOTIFICACIONES_STOCK_RECIBIR`, ADMINISTRADOR, I_D y RESPONSABLE_MANTENIMIENTO. Todos con `TODAS`.
- **El comentario de `POSTERIORES_A_LA_009`** en `migration_009.test.ts`: que diga que esos permisos son posteriores a la 009 y que a I_D y DIRECCION se los da la 029, así que no entran en una comparación que es solo de la época de la 009. La lógica no cambia.

---

## 3. Las reglas y la decisión

**En `CLAUDE.md`:**
- Reemplazar "La base principal está en la 004: de la 005 en adelante se pueden editar" por: **todas las migraciones están aplicadas en la base principal, así que ninguna se edita para cambiar lo que hace: lo nuevo va en una migración nueva. Solo se tocan para que sigan siendo reaplicables** (la regla de la 007).
- En la parte de migraciones, sumar: **un permiso nuevo dice, en la etapa y en la migración, qué pasa con los seis perfiles** (ADMINISTRADOR, RESPONSABLE_MANTENIMIENTO, I_D, OPERARIO, CONSULTA y DIRECCION). I_D tiene lo mismo que RESPONSABLE_MANTENIMIENTO, y DIRECCION lo de CONSULTA más `NOTIFICACIONES_FALLAS_RECIBIR`, salvo las excepciones de M29-03 (D-039). Los permisos se dan con una lista explícita y `ON CONFLICT DO NOTHING`, nunca copiando los de otro perfil.

**En `docs/decisiones.md`, la D-039 — Permisos de I+D y Dirección** (Estado: Aceptada):
1. I_D tiene los mismos permisos y alcances que RESPONSABLE_MANTENIMIENTO, y DIRECCION los de CONSULTA más `NOTIFICACIONES_FALLAS_RECIBIR` (`TODAS`). Es una definición que cada migración tiene que cumplir, no una copia que se hace una vez.
2. Ninguna migración copia permisos de un perfil a otro.
3. La 029 completa lo que les faltaba desde RT1 y AV1, y M29-03 controla la definición con todos los permisos que existan.

**Motivo:** al reaplicarse, la 009 copiaba permisos de los perfiles base. Al arreglarla quedó a la vista que RT1 y AV1 no habían dicho qué pasaba con I_D y DIRECCION.

---

## 4. Cierre e informe

**Criterios de cierre:**
1. Las secciones 1 a 3 están hechas, en un commit.
2. Las pruebas de la regla 5, en verde, y el typecheck sin errores.
3. Push en `feat/base-neon`.

**Informe.** Las salidas van pegadas tal cual:
1. El hash.
2. La salida de cada suite y del typecheck.
3. Una consulta de solo lectura en la rama de pruebas: qué perfiles tienen `RUTINAS_REALIZAR`, `NOTIFICACIONES_CRITICAS_RECIBIR`, `NOTIFICACIONES_STOCK_RECIBIR` y `NOTIFICACIONES_FALLAS_RECIBIR`, con su alcance.
4. Desvíos y dudas.

---

## 5. En la base principal (lo hace Andrés, no Claude Code)

Después del `test:todo` en verde y antes de crear usuarios con estos perfiles:

1. En PowerShell, en la carpeta del proyecto, una sola línea:
   `node --env-file=.env.produccion scripts/migrar.mjs --desde 029 --hasta 029`
2. El **Endpoint** tiene que ser `ep-broad-fog-b5p3znyl`. Si no, Ctrl+C.
3. Escribir `MIGRAR`. Tiene que salir una sola línea `✔`.
4. En `/perfiles`: I+D tiene "Marcar tareas de rutina" y los dos avisos nuevos, y Dirección el de paradas críticas.

No hace falta un respaldo nuevo: la 029 solo agrega 4 filas y no cambia las que existen.
