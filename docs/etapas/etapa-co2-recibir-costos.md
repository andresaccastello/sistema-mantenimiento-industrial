# Etapa CO2 — Leer los costos del sistema contable

## 0. Por qué

Segunda parte del circuito. El sistema contable exporta un archivo con las facturas de compra y los remitos internos de mantenimiento, y el sistema lo lee y lo guarda. Así mantenimiento no carga facturas y administración no entra al sistema.

| Etapa | Qué hace |
|---|---|
| CO1 | El requerimiento sale por mail (hecha) |
| **CO2 (esta)** | Leer el archivo de costos, validarlo y guardarlo. Se sube desde una pantalla |
| CO2b | La casilla: el mismo archivo entra solo por mail. Va aparte porque depende del dominio |
| CO3 | Cada renglón se asocia a su intervención y confirma el costo |

**Esta etapa no cambia ningún costo:** guarda lo que llegó y lo muestra. Ni la intervención, ni el stock, ni los reportes cambian.

**Requisito previo:** CO1 terminada, con la sección 8 aprobada. **Rama:** `feat/compras`, como la CO1.

Decisión nueva: **D-047**. Migración nueva: **035**. Pruebas: prefijos **IC**, **LC** y **M35**; de front, desde el primer número FE libre. Si alguno ya está usado, frenar y avisar.

El formato del archivo es el de `docs/formatos-compras.md`, sección 2. En el código y en las pantallas se dice "sistema contable" y "costos recibidos".

## 1. Las reglas

1.1. **Se habilita igual que la CO1** (`estadoCompras().habilitado`). Apagada, no se ve nada y las rutas dan 409 `COMPRAS_NO_CONFIGURADO`.

1.2. **Un solo motor de importación,** en `backend/functions/compras/`: recibe los bytes, el nombre y el origen (`ARCHIVO` o `MAIL`), y no sabe cómo llegó. La CO2b va a usar el mismo.

1.3. **Quién sube un archivo:** `CONFIGURACION_GESTIONAR`. Es para probar y de respaldo, no el camino normal. **Quién ve lo recibido:** `REPUESTOS_GESTIONAR`. Sin permisos nuevos.

1.4. **Un comprobante entra entero o no entra.** Si un renglón tiene un error, ese comprobante no se guarda y se informa; los demás del archivo sí.

1.5. **No se importa dos veces.** Clave: `tipo` + `letra` + `punto_venta` + `numero` + `proveedor_cuit`. Si ya existe:
- con el mismo contenido, se cuenta como **repetido**;
- con otro contenido, no se cambia nada y se informa como **"ya estaba, con datos distintos"**.

1.6. **El número de intervención se guarda como vino,** exista o no. Si no existe o está eliminada, el comprobante entra igual y se informa como advertencia. No es un error.

1.7. **Repuesto y proveedor se buscan solo por su código del sistema contable** (`codigo_externo`), sin distinguir mayúsculas ni espacios de los bordes. Si no está, quedan vacíos y se conserva el texto que vino. **No se crean repuestos ni proveedores,** y no se modifica ninguno.

1.8. **Lo recibido no se edita ni se borra** desde la pantalla. Una corrección llega como nota de crédito.

## 2. Base de datos

`database/migrations/035_costos_recibidos.sql`, reaplicable.

**`importaciones_costos`** (cada archivo): `origen` (`ARCHIVO`, `MAIL`), `nombre_archivo`, `remitente` (nulo), `huella` (SHA-256), `contenido` (el archivo como texto), `estado` (`IMPORTADA`, `CON_ERRORES`, `RECHAZADA`), las cantidades (`nuevos`, `repetidos`, `distintos`, `con_error`), `detalle` (`jsonb`, con errores y advertencias), `creado_por_usuario_id` (nulo si vino por mail) y `creado_en`.

**`comprobantes_costo`:** `importacion_id` (FK), `tipo` (`FC`, `ND`, `NC`, `RI`), `letra`, `punto_venta`, `numero`, `fecha`, `proveedor_id` (FK nula), `proveedor_codigo`, `proveedor_cuit`, `proveedor_nombre` y `creado_en`. `letra` y `proveedor_cuit` no nulos, con `''` por omisión, para que la clave única de 1.5 funcione.

**`comprobante_renglones`:** `comprobante_id` (FK), `orden` (único en el comprobante), `intervencion_numero` (nulo, como vino), `intervencion_id` (FK nula), `requerimiento` (nulo), `repuesto_id` (FK nula), `articulo_codigo`, `descripcion`, `cantidad` `numeric(14,3)` distinta de 0, `costo_unitario` y `costo_total` `numeric(14,2)`. Con índice por `intervencion_id`.

## 3. Leer el archivo

Un módulo puro (`compras/leerCostos.ts`), sin base, con sus pruebas. Recibe el día de hoy (`hoy_instalacion()`) como parámetro.

3.1. **Codificación:** UTF-8 si trae BOM; si no, Windows-1252.

3.2. **Se rechaza el archivo entero** (`RECHAZADA`, no entra nada) si pasa de 1 MB o de 5.000 renglones, está vacío, le falta una columna o tiene una repetida. El orden de las columnas no importa y las que sobran se ignoran.

3.3. **Un renglón está mal** si:
- la cantidad de campos no coincide con la del encabezado (en ese caso el mensaje sugiere que un texto trae un `;`);
- falta un dato obligatorio, el `tipo` no existe, una fecha no existe o es posterior a mañana;
- un número no cumple el formato: enteros sin signo, y decimales con coma, sin separador de miles;
- el CUIT no tiene 11 dígitos (no se controla el dígito verificador);
- en una NC, `cantidad` o `costo_total` son positivos;
- un texto pasa su largo.

3.4. **Un comprobante está mal** si tiene un renglón mal, repite un número de `renglon`, o sus filas no coinciden en los datos del encabezado. Sus filas pueden no estar juntas.

3.5. **Cada error dice la línea del archivo, la columna y qué pasó,** en castellano y sin tecnicismos: "Línea 14, costo_total: «1.500,00» no puede llevar separador de miles". Hasta 200; después, "y 35 más".

3.6. Las líneas vacías del final se ignoran.

## 4. API

Todo en `/api/costos-recibidos`.

| Ruta | Permiso | Qué hace |
|---|---|---|
| `POST /importaciones` | `CONFIGURACION_GESTIONAR` | `multipart/form-data`, campo `archivo`. Con `?simular=true` devuelve el resultado **sin guardar nada**. |
| `GET /importaciones` | `REPUESTOS_GESTIONAR` | Las importaciones, de la más nueva a la más vieja, paginadas. Sin el contenido. |
| `GET /importaciones/:id` | `REPUESTOS_GESTIONAR` | Una, con sus errores y advertencias. |
| `GET /comprobantes` | `REPUESTOS_GESTIONAR` | Los comprobantes con sus renglones, paginados. Filtros: `desde`, `hasta`, `tipo`, `intervencion` y `sin_intervencion=true` (algún renglón sin intervención válida). |

4.1. **La importación es una transacción,** con un bloqueo que impide dos a la vez (`pg_advisory_xact_lock`): dos archivos iguales al mismo tiempo dejan los comprobantes una sola vez.

4.2. **También se guarda la fila de una `RECHAZADA`,** para saber que llegó. Se guarda aunque todo esté repetido.

4.3. La respuesta: `estado`, las cuatro cantidades, `renglones`, `sin_intervencion`, `total` (suma de `costo_total` de los nuevos), `errores` y `advertencias`.

4.4. Los importes salen siempre: `REPUESTOS_GESTIONAR` ya ve costos (`veCostos`).

## 5. Pantallas

5.1. **Una pestaña nueva en Repuestos, "Costos recibidos",** solo con la función habilitada y con el permiso de 1.3.

5.2. **Arriba, la última importación:** cuándo, cómo llegó y su resultado. Con errores, en amarillo, con "Ver detalle".

5.3. **La tabla de comprobantes:** fecha, tipo ("Factura", "Nota de crédito", "Nota de débito", "Remito interno"), número (`A 0003-00001542`), proveedor (en un remito, "Depósito"), intervenciones y total. Al abrir uno, sus renglones, con enlace a la intervención y al repuesto. Un renglón sin intervención válida dice "Sin intervención"; si vino un número que no existe, "N.º 999: no existe".

5.4. **Los filtros** de 4, más "Solo sin intervención".

5.5. **"Subir archivo",** para quien puede: elige el CSV, muestra **la vista previa** (`simular`) con lo que va a entrar, lo repetido y los errores, y recién ahí "Importar". Si no hay nada nuevo, el botón no se habilita.

5.6. Los archivos recibidos se ven desde un botón "Archivos", con su resultado y su detalle.

5.7. A 390 px, sin corrimiento de costado; en claro y en oscuro se lee bien. Lo nuevo, en `componentes/compras/`.

## 6. Pruebas

En la rama de pruebas de Neon, con datos genéricos propios. Dejan `compras_email` como estaba.

**Puras, `test:leer-costos` (LC):** el ejemplo de `docs/formatos-compras.md`, sección 2, leído entero y con sus importes; Windows-1252 y UTF-8 con BOM; columnas en otro orden y de más; cada caso de 3.2 y 3.3; filas de un comprobante separadas; encabezados que no coinciden; el tope de 200 errores.

**De la API, `test:importar-costos` (IC):**

| ID | Caso |
|---|---|
| IC-01 | Apagada: 409. Sin permiso para subir o para ver: 403 |
| IC-02 | El ejemplo entra: cantidades, total, renglones y repuesto y proveedor por su código |
| IC-03 | `simular` da el mismo resultado y no guarda nada |
| IC-04 | El mismo archivo dos veces: todo repetido, sin filas nuevas |
| IC-05 | El mismo comprobante con otro importe: distinto, sin cambiar lo guardado |
| IC-06 | Un comprobante mal y dos bien: entran dos, con el error y su línea |
| IC-07 | Archivo rechazado: queda registrado y no entra nada |
| IC-08 | Intervención inexistente, eliminada y vacía: entra, con la advertencia que corresponde |
| IC-09 | Códigos sin coincidencia: no se crea ni se modifica ningún repuesto ni proveedor |
| IC-10 | Dos importaciones iguales a la vez: los comprobantes quedan una vez |
| IC-11 | Los filtros y la paginación de comprobantes |
| IC-12 | Los costos de la intervención, el stock y los reportes no cambian |

Además: `test:migration-035` (dos veces, `CHECK` y claves), las de `lib/` y el contrato del front. **En verde sin cambios:** `test:solicitudes-compra`, `test:repuestos`, `test:costos`, `test:reportes`, `test:front`, typecheck y build.

Sumar las tres tablas a `scripts/run-all-tests.mjs`: pasan a ser 33. **No se corre `test:todo`.**

## 7. Documentación y entrega

- `docs/decisiones.md`, **D-047 — Los costos vienen del sistema contable**: las reglas de 1, y que los importes van en pesos y sin IVA.
- `docs/modelo-datos.md`: las tablas nuevas.
- `docs/formatos-compras.md`: la sección 2 ya está escrita; va en el commit, sin cambios.

Dos commits en `feat/compras`: `feat(api): importar los costos del sistema contable (D-047)` y `feat(front): costos recibidos`. No se empuja a `main`, no se mezcla con `feat/base-neon` y no se despliega.

**Informe:** las salidas tal cual, los hashes, la respuesta completa de la importación del ejemplo y de un archivo con errores, y los desvíos y dudas.
