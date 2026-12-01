# Etapa F5.1 — Detalles de la pantalla de reportes

> **Estado:** requerimiento para implementar.
> **Requisito previo:** commit `b7a3885` (Etapa F5).
> **Origen:** revisión de la F5 con el sistema levantado en mi base local.
>
> - Pruebas: `test:todo` en mi base, con 359 de 359 y los once números en 0. Frontend: 148 de 148.
> - Los seis indicadores de la API coinciden con un cálculo propio en SQL, en cuatro casos: 30, 90 y 365 días, y 90 días con una planta.
> - Capturas a 1440×900 y 390×844.

**Lo que funciona y no se toca:**

- **Indicadores:** las tarjetas con su definición y el CSV de indicadores.
- **Filtros:**
  - el período, también "Mes anterior" con su texto "Del 01/10/2026 al 31/10/2026.";
  - la planta, que deja solo sus sectores;
  - un personalizado inválido vuelve a 30 días, y una vista desconocida, a Indicadores.
- **Inactividad:**
  - las barras;
  - el interruptor de máquinas sin detenciones;
  - el enlace a cada máquina;
  - el CSV con todas.
- **Tiempos:** por ejecución y por sector.
- **Permisos:** el operario no entra.
- **Celular:** sin desborde en las tres pestañas.
- **Consola:** sin avisos.

---

## 0. Reglas de trabajo

1. Rama `feat/base-neon`. No se agregan dependencias.
2. **Un solo commit:** `fix(front): detalles de la pantalla de reportes`.
3. Solo frontend. El backend y sus pruebas no cambian.
4. **No correr `test:todo`:** va en la corrida de la noche.
5. Ante cualquier duda, frenar y preguntar.

Guardar este archivo como `docs/etapas/etapa-f5-1-correcciones.md`.

---

## 1. Correcciones

### 1.1 "Respuesta promedio" siempre vacía en Tiempos

La API de tiempos manda `espera_promedio_minutos`. El tipo y `TabTiempos` leen `respuesta_promedio_minutos`, que no existe. Por eso la columna sale siempre "—", y en el CSV, vacía.

**Corrección:** en el tipo de las filas de tiempos y en `TabTiempos` (tabla y CSV), usar `espera_promedio_minutos`.

### 1.2 El tipo aparece con su código

Agrupando por tipo, el grupo dice "CORRECTIVO". Tiene que decir el nombre, "Mantenimiento correctivo", como pide la sección 4.2.

**Corrección:** para el tipo, usar `tipo.nombre`. Para el sector, `sector.nombre`. En los dos casos, `grupo` solo como respaldo.

### 1.3 Las fechas del nombre del CSV

El nombre usa las fechas en UTC y el fin del período sin descontar:

- con "Mes anterior", la pantalla dice "al 31/10/2026" y el archivo, `…-a-2026-11-01.csv`;
- en Argentina, después de las 21, las dos fechas se corren un día.

**Corrección:** el nombre usa las mismas fechas locales que la línea "Del … al …", con el último día incluido. Se amplía FE-44 con "Mes anterior" y con una hora de la noche.

### 1.4 Que no vuelva a pasar lo de 1.1

Pasar a `lib/reportes.ts` una función pura `filaTiempos(fila, agrupar)` que devuelva lo que muestra la tabla: grupo, cantidad y los cuatro tiempos. La usan la tabla y el CSV.

**Prueba FE-46:**

- con una fila de cada agrupación, **escrita igual que la respuesta real de la API**, incluidos `espera_promedio_minutos`, `tipo` y `sector`, sale el grupo con su nombre y la respuesta promedio con valor;
- con `ejecucion: null`, sale "Sin definir".

---

## 2. Criterios de cierre e informe

**Criterios de cierre:**

1. La sección 1 está hecha, en un commit.
2. `npm run test:front` en verde, con FE-44 ampliada y FE-46 nueva.
3. `npm run typecheck` y `npm run build:frontend` sin errores.
4. Push en `feat/base-neon`.

**Informe corto:**

1. El hash del commit.
2. La salida final de `test:front`.
3. Typecheck y build.
4. Desvíos.
5. Dudas.
