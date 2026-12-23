# Configurar R2

Los pasos para que la ficha de la máquina pueda subir PDF y fotos (Etapa MQ2, decisión D-038). Los archivos se guardan en **Cloudflare R2**, en un bucket privado; la base guarda solo sus datos. Se siguen en orden; si un paso no sale como dice, **frená ahí**.

**Ningún secreto va en un archivo del repositorio ni en un chat.** El Access Key ID y el Secret del paso 3 van solo en variables de entorno.

El mismo bucket guarda también las **fotos de las intervenciones** (Etapa FT1, D-044), en la carpeta `intervenciones/<id de la intervención>/`; los archivos de las máquinas van en `maquinas/<id de la máquina>/`. Para las fotos el CORS no cambia: es el mismo bucket. Lo que sí cambia es la dirección del front, que pasa a Cloudflare (D-045, paso 4).

Mientras R2 no esté configurado, el sistema anda igual: el botón "Subir archivo" no aparece, los enlaces siguen funcionando, y en **Configuración → Archivos** dice "La subida de archivos no está configurada".

---

## 1. La cuenta

1. Creá una cuenta en [Cloudflare](https://dash.cloudflare.com/sign-up), o entrá con la que tengas.
2. En el menú, entrá a **R2 Object Storage** y activalo. Cloudflare pide una tarjeta aunque el uso entre en lo gratis (10 GB guardados, sin costo de descarga).
3. Anotá el **Account ID**: está en la página de R2, a la derecha ("Account details"). Es el `R2_ACCOUNT_ID`.

## 2. El bucket

1. En **R2 → Create bucket**, creá uno con el nombre `mantenimiento-archivos`.
2. Dejalo **privado**: no actives "Public access" ni un dominio público. Los archivos se abren con enlaces firmados que duran 5 minutos.

## 3. El token

1. En **R2 → Manage API tokens → Create API token**:
   - **Permissions:** **Object Read & Write**;
   - **Specify bucket(s):** **solo** `mantenimiento-archivos`;
   - **TTL:** sin vencimiento, o la fecha que prefieras (si vence, la subida deja de andar).
2. Al crearlo, Cloudflare muestra el **Access Key ID** y el **Secret Access Key** **una sola vez**. Guardalos en tu gestor de contraseñas: son `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY`.
   - De lo que muestra Cloudflare se usan **solo esos dos**: el **Access Key ID** tiene 32 caracteres hexadecimales y el **Secret Access Key**, 64.
   - El **"Token value"** que aparece en la misma pantalla **no se usa**.

## 4. El CORS del bucket

El navegador sube el archivo directo a R2, así que el bucket tiene que aceptar pedidos del front.

1. En el bucket `mantenimiento-archivos`, entrá a **Settings → CORS Policy → Add CORS policy**.
2. Pegá esto, con la URL de Vercel en lugar de `https://TU-APP.vercel.app` (sin `/` al final):
   ```json
   [
     {
       "AllowedOrigins": ["https://TU-APP.vercel.app", "http://localhost:5173"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["content-type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
   `http://localhost:5173` es para probar en tu PC; si no lo vas a usar, sacalo.
3. Guardá.

**El front en Cloudflare (D-045).** Con el front en Cloudflare Workers, `AllowedOrigins` lleva también su dirección, sin `/` al final. Hasta el corte (`docs/publicacion.md`, sección 17) conviven las dos. La dirección `workers.dev` es provisoria: el corte queda en espera de un dominio propio, y mientras tanto Vercel sigue siendo la dirección oficial. Hasta entonces:
```json
"AllowedOrigins": ["https://TU-APP.vercel.app", "https://sistema-mantenimiento-industrial.<cuenta>.workers.dev"],
```
Una semana después del corte, sin problemas, se saca la de Vercel.

## 5. Las variables

**En el despliegue de Neon (producción).** Sumá estas cinco líneas a `.env.funcion` (el del paso 8 de `docs/publicacion.md`), con un editor y guardado en UTF-8:
```
ALMACENAMIENTO=r2
R2_ACCOUNT_ID=<el del paso 1>
R2_ACCESS_KEY_ID=<el del paso 3>
R2_SECRET_ACCESS_KEY=<el del paso 3>
R2_BUCKET=mantenimiento-archivos
```
Después, en PowerShell, desplegá la API de nuevo:
```
neon deploy --branch main --env .env.funcion --no-env-pull
```
> **`--no-env-pull` no se saca: sin eso, la CLI escribe en un `.env` local las variables de la rama, incluida la `DATABASE_URL` de `main`.**

Controlá que estén las cinco:
```
neon functions get api --branch main -E
```

**Si querés probarlo en tu PC,** sumá las mismas cinco líneas al `.env` de desarrollo, **a mano** y sin pasarlas por ningún chat. Las pruebas automáticas no se enteran: siempre corren con `ALMACENAMIENTO=simulado` y nunca tocan R2.

Si falta alguna de las cuatro `R2_*`, el servidor no se cae: la subida queda deshabilitada, como antes de configurarla.

## 6. La prueba

Anotá el resultado de cada punto (bien o mal, y qué se vio):

1. En **Configuración → Archivos** dice "Usados 0 bytes de 10 GB gratis" (o lo que ya haya).
2. **Desde el celular,** en la ficha de una máquina, **Subir archivo**:
   - un **PDF**: la barra avanza y, al terminar, aparece en la lista con su tamaño;
   - una **foto sacada con la cámara**: aparece con su miniatura, derecha (no girada), y pesa bastante menos que el original.
3. **Descargarlos:** al tocar cada uno, se abre en otra pestaña.
4. **Borrarlos** desde la ficha.
5. **En Cloudflare,** en el bucket `mantenimiento-archivos`, los objetos de la carpeta `maquinas/<id de la máquina>/` **desaparecieron**.

Si la subida falla con "No se pudo subir el archivo", lo más probable es el CORS del paso 4: revisá que la URL de Vercel esté bien escrita y sin `/` al final.

Si R2 responde **400** y el navegador lo muestra como un **error de CORS**, lo más probable es que en `R2_ACCESS_KEY_ID` hayas puesto el **"Token value"** en lugar del **Access Key ID** (paso 3): el Access Key ID tiene 32 caracteres hexadecimales.
