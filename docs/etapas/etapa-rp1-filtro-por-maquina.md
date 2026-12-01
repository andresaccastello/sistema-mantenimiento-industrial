# Etapa RP1 — Reportes de una máquina

> **Estado:** requerimiento para implementar. Etapa de día.
> **Requisito previo:** commit `0ab30c5` (especificaciones sin commitear).
> **Origen:** Andrés, grabando la guía de uso (1/12): en Reportes se puede filtrar hasta el sector, pero no por una máquina. Laura pidió en la reunión del 19/11 poder seguir cada máquina de cerca.

**La idea en una línea:** en Reportes, después de Planta y Sector, un filtro **Máquina**, que vale para todas las pestañas.

**Qué no entra:**
- cambios en la base: no hay migración;
- una pestaña de resumen en la ficha de la máquina;
- cambios en el resumen de Reportes del celular, salvo que el filtro se respete si llega en la dirección.

---

## 0. Reglas de trabajo

1. **Leé `CLAUDE.md` y seguí sus reglas.** Nunca abras, leas, muestres ni modifiques ningún `.env`. Nunca te conectes a la base principal. Rama `feat/base-neon`. No se agregan dependencias.
2. **Dos commits,** cada uno pasa `npm run typecheck` solo:

   | N.º | Secciones | Mensaje |
   | :-: | :--- | :--- |
   | 1 | 1 y 3.1 | `feat(api): filtro por máquina en los reportes` |
   | 2 | 2, 3.2 y 4 | `feat(front): filtro por máquina en Reportes` |

3. **Pruebas:** `test:reportes`, `test:reportes-evolucion`, `test:reportes-preventivos`, `test:pedidos-compras` y `test:rutinas` (o los nombres que tengan en `package.json`), más `test:front`, `typecheck` y `build:frontend`. **No correr `test:todo`.** Las pruebas existentes no se modifican.
4. **Números:** las pruebas nuevas del backend siguen la numeración de cada suite; las del front, desde **FE-199**. Anotalos en el informe.
5. Ante cualquier duda, frenar y preguntar.

Guardar este archivo como `docs/etapas/etapa-rp1-filtro-por-maquina.md`.

---

## 1. La API (primer commit)

Los nueve reportes de `GET /api/reportes/…` aceptan un parámetro nuevo, **`maquina_id`**: `indicadores`, `inactividad`, `tiempos`, `repuestos`, `costos`, `preventivos`, `compras`, `evolucion` y `rutinas`.

- **Se suma a los filtros que ya hay,** con un `AND`: planta, sector, el alcance del usuario y el período siguen valiendo. Una máquina de otro sector, o fuera del alcance del usuario, da un resultado vacío, igual que hoy un sector fuera del alcance. Nunca muestra datos de una máquina que el usuario no podría ver.
- **Validación igual que `sector_id`:** si no es un entero válido, 422 `DATOS_INVALIDOS` con el mensaje "El maquina_id debe ser un entero válido". Si la máquina no existe, resultado vacío (no 404), como un sector sin datos.
- **Lo que no depende de una máquina** (por ejemplo, un pedido de compra sin intervención) queda afuera cuando se filtra por máquina. Si en algún reporte no queda claro qué significa filtrar por una máquina, frenar y preguntar.
- **El cálculo es el mismo:** solo cambia el conjunto de máquinas. Sin `maquina_id`, cada reporte responde exactamente lo mismo que hoy.

## 2. El front (segundo commit)

- **La barra de filtros de Reportes** suma **Máquina** después de Sector: un `Select` con búsqueda que lista las máquinas activas e inactivas de la planta y el sector elegidos (o todas, si no hay ninguno), con el formato "CÓDIGO · Nombre".
- **Cambiar la planta o el sector borra la máquina** si deja de pertenecer.
- **La máquina va en la dirección** (`maquina=`), como la planta y el sector: con `leerFiltrosReportes` y `escribirFiltrosReportes`. Un enlace con `maquina=` abre Reportes con la máquina elegida.
- **Todas las pestañas mandan `maquina_id`** cuando hay una máquina elegida.
- **Con una máquina elegida,** los bloques que comparan máquinas (rankings, "Por máquina") se siguen mostrando: con una sola fila. No hace falta ocultarlos.
- **El CSV** de Inactividad lleva la máquina en el nombre del archivo cuando hay una elegida.
- **Desde la ficha de la máquina,** un enlace "Ver reportes" que abre Reportes con esa máquina (y su planta y sector) ya elegidos. Solo con `REPORTES_CONSULTAR`.

## 3. Pruebas

### 3.1 Backend
En cada suite de reportes, una prueba por reporte con dos máquinas propias del mismo sector, con datos en el período:
- con `maquina_id` de una, el resultado incluye solo lo de esa máquina;
- sin `maquina_id`, incluye las dos (lo de hoy no cambia);
- `maquina_id=abc` da 422; una máquina que no existe da vacío;
- un usuario con alcance por sectores que pide una máquina de otro sector recibe vacío.

### 3.2 Front
- `leerFiltrosReportes` y `escribirFiltrosReportes` con `maquina`, y que la dirección sin `maquina` siga leyéndose igual.
- La regla de borrar la máquina al cambiar la planta o el sector.

## 4. Un arreglo del instructivo (segundo commit)

En `docs/publicacion.md`, la sección 14, "Aplicar una migración nueva", usa `--env-file=.env.produccion`, que ya no existe. El camino real es el **SQL Editor de la consola de Neon sobre la rama `production`**, pegando el contenido del archivo de la migración (con su `BEGIN` y su `COMMIT`), después de comprobar dos veces la rama. Dejá `migrar.mjs` como alternativa, con un archivo `--env` que tenga el `DATABASE_URL` de `production`.

---

## 5. Cierre e informe

**Criterios de cierre:** las secciones 1 a 4 en dos commits; las pruebas de la regla 3 en verde; push en `feat/base-neon`.

**Informe,** con las salidas tal cual:
1. Los hashes y los números de prueba usados.
2. La salida de cada suite, el typecheck, `test:front` y el build.
3. En qué reportes "filtrar por una máquina" dejó algo afuera, y qué.
4. Capturas a 1440×900 de Costos e Inactividad con una máquina elegida, y de la ficha con el enlace.
5. Desvíos y dudas.
