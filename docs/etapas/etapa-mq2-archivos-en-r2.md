# Etapa MQ2 — Archivos de la máquina en Cloudflare R2

> **Estado:** requerimiento para implementar. Etapa de día.
> **Requisito previo:** PUB1, parte A, terminada.
> **Origen:** GI-RE no tiene carpetas compartidas en la nube, así que pegar enlaces no le sirve (Andrés, 26/11). Los documentos se suben al sistema.

**La idea en una línea:** en la ficha de la máquina se suben PDF y fotos, también desde el celular. El archivo va directo del navegador a **Cloudflare R2** con un permiso temporal que firma la API. La base guarda solo los datos del archivo.

**Las reglas:**
- **Los enlaces siguen,** para videos (un YouTube no listado) o para un manual en la web del fabricante;
- **el bucket es privado:** se descarga con un enlace firmado que dura 5 minutos;
- **las fotos se achican en el navegador** antes de subirse: un máximo de 1600 px y JPEG al 80 %;
- **cada archivo, como mucho 25 MB.**

**Qué no entra:**
- fotos en las intervenciones o en los reportes de falla: eso va en otra etapa, con lo mismo que se arma acá;
- videos subidos;
- vista previa de los PDF dentro del sistema.

---

## 0. Reglas de trabajo

1. **Leé `CLAUDE.md` entero y seguí sus reglas.**
   - **Nunca abras, leas, muestres ni modifiques ningún `.env`.**
   - **Las credenciales de R2 van solo en variables de entorno.**
   - Rama `feat/base-neon`.
2. **Dependencias:** se autoriza **una**, `aws4fetch`, en el backend, en la última versión estable, con versión exacta.
   - Firma pedidos S3 con `fetch` y `crypto.subtle`, y anda en Node 24 y en Neon Functions.
   - Si `npm install` está bloqueado, frená y pedile a Andrés que lo corra.
3. **Tres commits.** Cada uno tiene que pasar `npm run typecheck` solo:

   | N.º | Secciones | Mensaje |
   | :-: | :--- | :--- |
   | 1 | 1, 2, 3 y 7.1 | `feat(api): archivos de la máquina en almacenamiento de objetos` |
   | 2 | 4, 5 y 7.2 | `feat(front): subir y descargar archivos de la máquina` |
   | 3 | 6 | `docs: configurar R2` |

4. **Pruebas:**
   - **en Neon:** la migración nueva y `test:archivos` (nueva, con IDs AR-xx), además de `test:maquina-extras` y `test:migration-026`;
   - **además:** `test:front`, `typecheck` y `build:frontend`;
   - **las pruebas corren siempre con `ALMACENAMIENTO=simulado`:** nunca tocan R2;
   - **no correr `test:todo`.**
5. **Ante cualquier duda, frenar y preguntar.**
6. **Los números:** la decisión, la migración y las FE son las siguientes libres.

Guardar este archivo como `docs/etapas/etapa-mq2-archivos-en-r2.md`.

---

## 1. El almacenamiento (primer commit)

**`backend/functions/archivos/almacenamiento.ts`,** con dos transportes, como el mail.

**`r2`:** con `aws4fetch` y estas variables:
- `R2_ACCOUNT_ID`;
- `R2_ACCESS_KEY_ID`;
- `R2_SECRET_ACCESS_KEY`;
- `R2_BUCKET`.

El endpoint es `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`. Sus funciones:
- **`firmarSubida(clave, tipoMime, tamano)`:** una URL `PUT` prefirmada de 10 minutos, con `Content-Type` firmado. Si R2 deja firmar también el largo, se firma; si no, el control de tamaño lo hace la confirmación (sección 2).
- **`firmarDescarga(clave, nombreArchivo)`:** una URL `GET` prefirmada de 5 minutos, con `response-content-disposition` (`inline`, con el nombre original) y el tipo.
- **`consultar(clave)`:** un `HEAD`, que devuelve el tamaño y el tipo, o `null`.
- **`borrar(clave)`:** un `DELETE`.

**`simulado`:** guarda en memoria las claves que "se subieron". Las pruebas lo cargan con un helper (`simularSubida(clave, tamano, tipo)`) y devuelve URLs falsas reconocibles.

**Cuál se usa:**
- `ALMACENAMIENTO=r2` usa R2, si tiene sus cuatro variables. **Si falta alguna, el servidor no se cae:** la subida queda deshabilitada y lo dice el estado (sección 3).
- **Sin `ALMACENAMIENTO`, o con `simulado`, va el simulado.** En producción tiene que estar en `r2`.

**Los errores de R2** se registran sin credenciales ni firmas: se limpian como en `sanitizarError` del mail.

## 2. La tabla y la API (primer commit)

**`maquina_documentos` suma estas columnas:**

| Columna | Tipo | Regla |
| :--- | :--- | :--- |
| `origen` | `VARCHAR(7) NOT NULL DEFAULT 'ENLACE'` | `CHECK IN ('ENLACE', 'ARCHIVO')` |
| `clave` | `VARCHAR(300) NULL` | Único |
| `nombre_archivo` | `VARCHAR(255) NULL` | |
| `tipo_mime` | `VARCHAR(100) NULL` | |
| `tamano_bytes` | `BIGINT NULL` | `CHECK > 0` |
| `estado` | `VARCHAR(9) NOT NULL DEFAULT 'LISTO'` | `CHECK IN ('PENDIENTE', 'LISTO')` |

**Los `CHECK` de coherencia:**
- `ENLACE` tiene `url` y no tiene `clave`;
- `ARCHIVO` tiene `clave`, `nombre_archivo`, `tipo_mime` y `tamano_bytes`, y `url` es `NULL`.

**`url` pasa a ser `NULL`,** con el `CHECK` de `http` o `https` solo cuando no es nula. Los documentos que ya existen quedan como `ENLACE` y `LISTO`.

**Los tipos permitidos,** controlados en la API:
- `application/pdf`;
- `image/jpeg`, `image/png` e `image/webp`.

**El tamaño:** hasta 25 MB (26.214.400 bytes).

**El flujo de subida:**

**1. `POST /api/maquinas/:id/documentos/subida`**
- **El cuerpo:** `{ titulo, tipo, nombre_archivo, tipo_mime, tamano_bytes }`.
- **Permisos:** `DOCUMENTOS_GESTIONAR`, y la máquina tiene que estar activa.
- **Valida** el tipo, el tamaño y el nombre (largo; sin `/`, `\` ni caracteres de control).
- **Crea la fila en `PENDIENTE`,** con la clave `maquinas/<maquina_id>/<uuid>.<ext>`. La extensión sale del tipo, no del nombre.
- **Responde 201** con `{ id, url_subida, expira_en }`.
- **Si la subida está deshabilitada,** 503 `ARCHIVOS_NO_DISPONIBLES`.

**2. El navegador hace `PUT` a `url_subida`.**

**3. `POST /api/documentos/:id/confirmar`**
- Lo hace **el mismo usuario que creó la fila,** y la fila tiene que estar en `PENDIENTE`.
- **Hace `consultar(clave)`:**
  - el objeto tiene que existir;
  - su tamaño tiene que coincidir con `tamano_bytes`;
  - su tipo tiene que coincidir con `tipo_mime`.
- **Si todo coincide,** pasa a `LISTO` y responde el documento.
- **Si no,** borra el objeto (si existe) y la fila, y responde 422 `ARCHIVO_NO_COINCIDE`.

**La descarga, `GET /api/documentos/:id/descarga`:**
- la puede pedir quien puede ver la máquina, y el documento tiene que estar en `LISTO` y ser `ARCHIVO`;
- responde `{ url, expira_en }`.

**El borrado, `DELETE /api/documentos/:id`** (el de MQ1):
- si es `ARCHIVO`, primero borra el objeto y después la fila;
- si R2 falla al borrar, la fila se borra igual y se registra la clave huérfana en el log.

**El listado (`GET /api/maquinas/:id/documentos`):**
- **suma** `origen`, `nombre_archivo`, `tipo_mime` y `tamano_bytes`;
- **no muestra los `PENDIENTE`.**

**La limpieza:** al pedir una subida nueva, se borran (objeto y fila) los `PENDIENTE` de más de 24 horas, de cualquier máquina.

## 3. El estado y el uso (primer commit)

**`GET /api/configuracion/almacenamiento`,** con `CONFIGURACION_GESTIONAR`:

```json
{ "habilitado": true, "transporte": "r2", "archivos": 42, "bytes": 1288490188, "limite_gratis_bytes": 10737418240 }
```

**`GET /api/configuracion/publica`** suma `archivos_habilitados`, para que el front sepa si muestra "Subir".

**La decisión (D-0xx), en `docs/decisiones.md`: archivos en almacenamiento de objetos.**
1. **Los archivos de las máquinas se guardan en un almacenamiento de objetos compatible con S3** (Cloudflare R2), no en la base.
2. **El navegador sube y descarga directo,** con permisos temporales firmados por la API.
3. **Las fotos se achican antes de subirse.**
4. **Los videos van como enlace.**

**Motivo:** GI-RE no tiene carpetas compartidas en la nube. Además, la base no es lugar para archivos pesados, y R2 tiene 10 GB gratis, sin costo de descarga. Al ser compatible con S3, se puede mover al almacenamiento que use SAE.

---

## 4. Pantallas (segundo commit)

**`BloqueDocumentosMaquina`:**
- **Dos botones:** "Subir archivo", si `archivos_habilitados`, y "Agregar enlace", el de hoy.
- **Al subir:**
  - **se elige el archivo:** `accept="application/pdf,image/*"`; en el celular, el selector ofrece la cámara;
  - **se cargan el título y el tipo de documento.** El título viene del nombre del archivo, sin la extensión;
  - **si es una foto, se achica** (sección 5);
  - **una barra de progreso** muestra el avance del `PUT`, con `XMLHttpRequest` porque `fetch` no informa el avance;
  - **al terminar, se confirma.**
- **Los errores, con su mensaje:** tipo no permitido, más de 25 MB, la subida que falló (con "Reintentar") y `ARCHIVO_NO_COINCIDE`.
- **Cada archivo listado muestra:**
  - un ícono por tipo;
  - el tamaño ("2,4 MB");
  - para las fotos, **una miniatura** que pide su URL de descarga al mostrarse.
- **Al tocar un archivo,** se pide la URL de descarga y se abre en otra pestaña.
- **"Agregar enlace"** queda como hoy, con la ayuda: "Para videos o manuales en la web del fabricante".

**Configuración:** una tarjeta "Archivos" con "Usados 1,2 GB de 10 GB gratis" y una barra. Si no está habilitado: "La subida de archivos no está configurada".

**Las reglas de pantalla:**
- **modo claro y modo oscuro,** solo con variables `--sm-*`;
- **a 390 px, nada se sale de costado,** y la cámara del celular anda.

## 5. Achicar las fotos (segundo commit)

**En `lib/imagenes.ts`, con pruebas FE de lo que es cálculo puro:**
- **`medidasDestino(ancho, alto, maximo = 1600)`:** respeta la proporción y nunca agranda;
- **`achicarFoto(file)`:**
  - **cómo achica:** usa `createImageBitmap` y un `canvas`, y exporta en JPEG al 0,8;
  - **los PNG con transparencia** quedan en PNG, solo achicados;
  - **si la foto ya es más chica que 1600 px y pesa menos de 1 MB,** se sube tal cual;
  - **la orientación:** se respeta con `imageOrientation: 'from-image'`.

**El tamaño que se declara en el paso 1 es el del archivo ya achicado.**

## 6. El instructivo (tercer commit)

**`docs/archivos-r2.md`,** para Andrés:

1. **La cuenta:** crear una cuenta en Cloudflare y activar R2.
2. **El bucket:** crear el bucket **privado** `mantenimiento-archivos`.
3. **El token:** en R2, crear un token de API con permiso **Object Read & Write solo sobre ese bucket**. Anotar el Access Key ID y el Secret, que se muestran una sola vez.
4. **El CORS del bucket,** con el JSON listo para pegar:
   - **`AllowedOrigins`:** la URL de Vercel y, para desarrollo, `http://localhost:5173`;
   - **`AllowedMethods`:** `PUT`, `GET` y `HEAD`;
   - **`AllowedHeaders`:** `content-type`;
   - **`MaxAgeSeconds`:** 3600.
5. **Las variables:** `ALMACENAMIENTO=r2` y las cuatro `R2_*`, en el despliegue de Neon. Si querés probarlo en tu PC, también en el `.env` de desarrollo, a mano y sin pasarlas por ningún chat.
6. **La prueba:** subir un PDF y una foto desde el celular, descargarlos, borrarlos, y ver en Cloudflare que el objeto desapareció.

---

## 7. Pruebas

### 7.1 `test:archivos` (AR), con el transporte simulado, y la migración

**De la migración:**
- las columnas nuevas y sus `CHECK` de coherencia;
- un `ENLACE` sin `url` falla;
- un `ARCHIVO` con `url` falla;
- los documentos de MQ1 quedan en `ENLACE` y `LISTO`;
- reaplicar la migración no da error.

**Las pruebas AR:**

| N.º | Qué se prueba |
| :-: | :--- |
| AR-01 | El pedido de subida: con tipo y tamaño válidos responde 201 con la URL simulada, y la fila queda en `PENDIENTE`. La clave tiene la forma esperada y la extensión sale del tipo. |
| AR-02 | Las validaciones dan 422: un tipo no permitido (`application/zip`, `text/html`, `image/svg+xml`), más de 25 MB, tamaño 0, un nombre con `/` o con `..`. Sin `DOCUMENTOS_GESTIONAR`, 403. Una máquina inactiva, 422. |
| AR-03 | Confirmar: con el objeto "subido" del mismo tamaño y tipo, pasa a `LISTO`. Sin el objeto, o con otro tamaño, da 422: la fila y el objeto desaparecen. |
| AR-04 | Confirmar lo de otro usuario da 403; confirmar dos veces da 409. |
| AR-05 | La descarga de un `LISTO` devuelve la URL; la de un `PENDIENTE`, 404; la de un `ENLACE`, 422. |
| AR-06 | El borrado: borra el objeto simulado y la fila. Con una falla simulada del borrado en R2, la fila se borra igual. |
| AR-07 | La limpieza: un `PENDIENTE` corrido 25 horas atrás desaparece al pedir otra subida. |
| AR-08 | El listado no muestra los `PENDIENTE` y trae los campos nuevos. Los enlaces de MQ1 siguen funcionando igual. |
| AR-09 | Deshabilitado: sin las variables de R2 y con `ALMACENAMIENTO=r2`, la subida da 503 y `/publica` dice `archivos_habilitados: false`. |
| AR-10 | El uso: `/configuracion/almacenamiento` suma solo los `LISTO`, y pide `CONFIGURACION_GESTIONAR`. |

### 7.2 El front

**Las FE de `medidasDestino`,** con estos casos:
- una foto apaisada;
- una foto vertical;
- una ya chica (no se agranda);
- un cuadrado.

**Las FE de:**
- el formato del tamaño;
- el título que sale del nombre del archivo;
- la validación de tipo y tamaño antes de subir.

---

## 8. Cierre e informe

**Criterios de cierre:**
1. Las secciones 1 a 7 están hechas, en tres commits que compilan solos.
2. Las pruebas de la regla 4 están en verde, en Neon.
3. Se hizo push en `feat/base-neon`.

**El informe.** Las salidas van pegadas tal cual:
1. Los hashes, los números que se usaron y la versión de `aws4fetch`.
2. La salida de cada suite, el typecheck y el build.
3. Cómo se firma el tamaño en la subida: si R2 lo deja firmar o si lo controla solo la confirmación.
4. Los desvíos y las dudas.

**La prueba contra R2 de verdad la hace Andrés,** con el instructivo de la sección 6.
