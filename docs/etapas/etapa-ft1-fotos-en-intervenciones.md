# Etapa FT1 — Fotos en las intervenciones

## 0. Por qué

Una foto de la pieza rota explica más que la descripción, y deja un antes y un después en el historial. Pedido de Andrés (22/12). Ya existe todo lo necesario: almacenamiento en R2, subida firmada desde el navegador y achicado de fotos (MQ2, D-038). Esta etapa lo reutiliza.

**Requisito previo:** HF1 publicada, con la migración 032 aplicada en producción.

Decisión nueva: **D-044**. Migración nueva: **033**. Pruebas de front: el primer número FE libre. Si alguno ya está usado, frenar y avisar.

**Es la última función nueva antes de la entrega de la tesis.** Hacer solo lo que está acá.

## 1. Las reglas

1.1. **Las fotos son siempre opcionales.** Nunca impiden reportar, iniciar ni finalizar.

1.2. **Primero se guarda el reporte y después suben las fotos.** Si una subida falla, la falla queda reportada igual y la foto se puede reintentar.

1.3. **Hasta 5 fotos por intervención**, contando las confirmadas y las que están subiendo.

1.4. **Solo imágenes** (JPEG, PNG o WEBP), hasta 10 MB después de achicarlas. Un PDF se rechaza con 422 `DATOS_INVALIDOS`. Las facturas y los remitos no se cargan acá: van por administración.

1.5. **Quién las ve:** quien puede ver la intervención, con el mismo alcance que el detalle (`puedeVerIntervencion`). Si no la puede ver, 404, igual que el detalle.

1.6. **Quién las agrega:**

| Estado | Quién |
|---|---|
| PENDIENTE | quien la reportó y quien puede gestionarla |
| EN_PROCESO, EN_ESPERA_REPUESTOS | quien la reportó, el responsable y quien puede gestionarla |
| FINALIZADA | solo con `INTERVENCIONES_CORREGIR` |
| CANCELADA o eliminada | nadie |

"Quien puede gestionarla" es quien tiene `INTERVENCIONES_GESTIONAR` con alcance sobre la intervención. No se usa `DOCUMENTOS_GESTIONAR`, que es de las máquinas y el operario no lo tiene. **No se crean permisos nuevos.**

1.7. **Quién las borra:** quien la subió, mientras la intervención no esté FINALIZADA ni CANCELADA, y quien puede gestionarla, en los mismos estados. Con la intervención FINALIZADA, solo con `INTERVENCIONES_CORREGIR`. Se borra el objeto de R2 y la fila, como en MQ2.

1.8. **Eliminar una intervención cargada por error** (RN-26): tener fotos **no** cuenta como actividad y no la bloquea. Las fotos quedan guardadas y dejan de verse, porque la eliminación es lógica.

## 2. Base de datos

`database/migrations/033_fotos_intervencion.sql`, reaplicable. Tabla `intervencion_fotos`:

- `id`, `intervencion_id` (FK a `intervenciones`, con índice);
- `clave` (única), `nombre_archivo`, `tipo_mime`, `tamano_bytes` (mayor que 0);
- `estado`: `PENDIENTE` o `LISTO`, por omisión `PENDIENTE`;
- `creado_por_usuario_id` (FK a `usuarios`) y `creado_en`.

Los `CHECK` de tipo y de estado, en la base. La tabla vieja `documentos` (de la 001, sin uso) no se toca ni se usa.

El límite de 5 se controla en la API con la intervención bloqueada (`FOR UPDATE`), para que dos subidas a la vez no lo pasen.

## 3. API

| Ruta | Qué hace |
|---|---|
| `GET /api/intervenciones/:id/fotos` | Las confirmadas, por fecha de carga, cada una con quién y cuándo, `puede_borrar` y la URL firmada para verla. Más `puede_agregar` y `restantes`. |
| `POST /api/intervenciones/:id/fotos/subida` | Crea la fila `PENDIENTE` y devuelve la URL para el PUT. Con 5 fotos: 409 `LIMITE_DE_FOTOS`. |
| `POST /api/intervenciones/:id/fotos/:fotoId/confirmar` | La confirma quien la subió. Mismo control de tamaño y tipo que MQ2 (`ARCHIVO_NO_COINCIDE`). |
| `DELETE /api/intervenciones/:id/fotos/:fotoId` | Regla 1.7. |

3.1. **Reutilizar lo de MQ2**: `archivos/almacenamiento.ts`, `archivos/validaciones.ts`, el manejo de errores de R2 y la limpieza de pendientes de más de 24 horas. Lo que hoy es privado de `documentos.ts` y sirve para los dos se mueve a `archivos/`, sin copiarlo y sin cambiar cómo se comporta el de máquinas.

3.2. La clave es `intervenciones/<intervencion_id>/<uuid>.<ext>`.

3.3. Con la subida deshabilitada (sin R2), la lista responde vacía con `puede_agregar: false`, y las rutas de subida dan 503 `ARCHIVOS_NO_DISPONIBLES`, como en máquinas.

3.4. El uso de espacio de Configuración → Archivos (`configuracion.ts`) suma también las fotos.

3.5. **No van en la auditoría de la intervención ni generan avisos.** La fila ya dice quién la subió y cuándo.

## 4. Pantallas

4.1. **Reportar falla:** debajo de la descripción, un botón **"Agregar foto"**, con miniaturas y una cruz para sacarlas antes de enviar. En el celular, el selector tiene que ofrecer la cámara y la galería (`accept="image/*"`, sin `capture`, que obliga a usar la cámara). Si la subida no está habilitada, el botón no aparece.

4.2. **Al enviar:** se crea la intervención y se pasa a la pantalla de confirmación, que muestra el número enseguida y el avance de las fotos ("Subiendo 1 de 3"). Si una falla: "No se pudo subir 1 foto. El reporte quedó guardado", con **Reintentar**. Si el usuario quiere irse con subidas en curso, se le avisa.

4.3. **Detalle de la intervención y reporte del operario:** un bloque **"Fotos"** con miniaturas, "Agregar foto" y el borrado con confirmación, según lo que devuelve la API. Sin fotos y sin permiso para agregar, el bloque no se muestra. Al tocar una, se ve grande en una ventana, con quién la subió y cuándo.

4.4. Las miniaturas se cargan con `loading="lazy"`. Las URL firmadas vencen a los 5 minutos: si una imagen falla al cargar, se vuelve a pedir la lista una vez.

4.5. A 390 px, nada se corre de costado. En claro y en oscuro se lee bien.

4.6. `ReportarFalla.tsx` ya tiene 472 líneas: lo nuevo va en componentes aparte.

## 5. Pruebas

Solo en la rama de pruebas y con `ALMACENAMIENTO=simulado`. Datos propios, que se crean y se borran.

- El operario agrega una foto a su reporte, la confirma y la ve en la lista.
- El operario no puede ver ni agregar fotos en una intervención ajena: 404.
- Un PDF y un archivo de más de 10 MB: 422. Una foto que no coincide al confirmar: 422, y no queda nada.
- La sexta foto: 409. Dos subidas a la vez con 4 fotos cargadas: entra una sola.
- La tabla de 1.6 completa, estado por estado.
- El borrado según 1.7, con el objeto borrado del almacenamiento.
- Una intervención con fotos se puede eliminar por error (1.8).
- La limpieza de pendientes de más de 24 horas alcanza a las fotos.
- El uso de espacio suma las fotos.
- Las suites de documentos de máquinas siguen en verde sin cambios.
- Migración 033: se aplica dos veces.
- Front: la cola de subida (éxito, falla parcial y reintento) y los límites.

Sumar `intervencion_fotos` a las tablas que controla `scripts/run-all-tests.mjs`: pasan a ser 29. No se modifican pruebas existentes sin autorización por ID.

Al final, `npm run test:todo` en verde y las 29 tablas en 0.

## 6. Documentación

- `docs/decisiones.md`, **D-044 — Fotos en las intervenciones**: las reglas de 1 y el porqué.
- `docs/modelo-datos.md`: la tabla nueva.
- `docs/archivos-r2.md`: que el bucket guarda también fotos de intervenciones, en `intervenciones/`.
- `docs/analisis-intervenciones.md`, RN-26: una nota que remita a la D-044.

## 7. Publicación, en este orden

1. **La migración 033 en producción**, por el conector de Neon, con el OK de Andrés.
2. **Verificar con una consulta que la tabla existe.** Sin eso no se despliega.
3. API.
4. Front.

El CORS del bucket no cambia: las fotos usan el mismo bucket y la misma dirección del front.
