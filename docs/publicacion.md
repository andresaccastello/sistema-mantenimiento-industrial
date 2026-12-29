# Publicación

Los pasos para dejar el sistema en internet (parte B de la Etapa PUB1), escritos según lo que pasó de verdad al publicarlo. Se siguen en orden y desde la raíz del proyecto. Si un paso no sale como dice, **frená ahí** y no sigas con el siguiente.

**Todo se corre en PowerShell, no en cmd.**
- Las variables de proceso se ponen con `$env:NOMBRE="valor"`, no con `set NOMBRE=valor`, y se sacan con `Remove-Item Env:NOMBRE`.
- Los comandos de este instructivo están escritos para PowerShell: en cmd algunos no andan.
- **`neon.cmd` y `npx.cmd`, no `neon` ni `npx`.** Con la ejecución de scripts bloqueada (PowerShell dice que "la ejecución de scripts está deshabilitada en este sistema"), `neon` y `npx` no arrancan; `neon.cmd` y `npx.cmd` sí. Los comandos de este instructivo ya vienen así.
- Los archivos `.env.*` creálos con un editor (por ejemplo, VS Code), guardados en UTF-8. No los armes con `echo … > archivo`: en Windows PowerShell 5.1 eso los escribe en UTF-16 y node no los lee.
- **Un archivo que se pasa con `--env` a la CLI de Neon va con saltos de línea LF, no CRLF.** La CLI de Neon 9.10.0 corta las líneas solo por LF: con CRLF (el salto de línea de Windows) lee una sola línea, la última, y las demás variables no llegan. Antes de cada `neon.cmd deploy`, convertilo con esta línea (hoy, el único es `.env.funcion`):
  ```
  $p = "$PWD\.env.funcion"; [IO.File]::WriteAllText($p, ([IO.File]::ReadAllText($p) -replace "`r`n","`n"), (New-Object System.Text.UTF8Encoding $false))
  ```
  Lo deja con LF y en UTF-8 sin BOM. Hay que repetirlo cada vez que el editor lo guarde de nuevo.

**Cómo queda:**
- la base y la API, en Neon: la rama principal del proyecto se llama **`production`** (no `main`), y la API corre en **Neon Functions** sobre esa rama;
- el front, en **Vercel**, que publica desde la rama **`main` de GitHub**;
- Vercel manda `/api/*` a la función, así el navegador ve un solo origen.

> **El front se pasa a Cloudflare Workers (D-045, sección 17).** Lo de Vercel (secciones 9 y 10) es el camino anterior: queda andando hasta el corte de la sección 17 y después se borra.

**Dos ramas con nombres parecidos, no confundirlas:** `production` es la rama de **Neon** (la base). `main` es la rama de **git** (el código que publica Vercel). El trabajo se hace en `feat/base-neon`, y `main` se adelanta con:
```
git push origin feat/base-neon:main
```

**Ningún secreto va en un archivo del repositorio ni en un chat.** Los archivos de este instructivo con secretos (`.env.ensayo`, `.env.produccion`, `.env.preprod` y `.env.funcion`) ya están ignorados por git: no los subas ni los copies a ningún lado.

> **Todo `neon.cmd deploy` de este instructivo lleva `--no-env-pull`. Sin eso, la CLI escribe en un `.env` local las variables de la rama, incluida la `DATABASE_URL` de `production`: el `.env` de desarrollo pasaría a apuntar a la base principal, y las pruebas correrían contra ella.**

---

## 1. Antes de empezar

1. **La región.** En la consola de Neon, abrí el proyecto y fijate la región. Tiene que ser una de estas:
   - `aws-us-east-1`
   - `aws-us-east-2`
   - `aws-eu-central-1`
   - `aws-ap-southeast-1`

   **Si es otra, frená:** Neon Functions no está en esa región, hace falta otro lugar para la API y se decide aparte.
2. **La CLI de Neon, versión 9.2.0 o mayor.** Revisala con:
   ```
   neon.cmd --version
   ```
   Si es menor, actualizala antes de seguir. Con la 9.10.0, los archivos de `--env` van con LF (ver arriba). Después, iniciá la sesión:
   ```
   neon.cmd auth
   ```
3. **Una cuenta en Vercel**, conectada al repositorio de GitHub.

## 2. El respaldo

En la consola de Neon, creá una rama desde `production` con el nombre `respaldo-AAAA-MM-DD` (la fecha de hoy). Si algo sale mal, se vuelve a ella.

## 3. La conexión

1. En la consola de Neon, copiá la cadena de conexión de la rama **`production`**.
2. Creá el archivo `.env.produccion` en la raíz del proyecto, **solo con** esa línea:
   ```
   DATABASE_URL=<la cadena de conexión de production>
   ```

## 4. El ensayo de la migración

La base principal tenía solo la migración 001, así que el camino es **vaciar el esquema y migrar todo, con `--desde 001`**. Antes de tocar `production`, eso se ensaya en una copia. **Recién si el ensayo termina sin errores se sigue con el paso 5.**

1. **La rama.** En la consola de Neon, creá una rama `ensayo` **desde `production`**.
2. **Vaciar el esquema de `ensayo`.** En la consola de Neon, **SQL Editor**:
   1. Elegí la rama **`ensayo`** en el selector de ramas del editor. **Fijate dos veces que diga `ensayo`, no `production`.**
   2. Corré:
      ```
      DROP SCHEMA public CASCADE; CREATE SCHEMA public;
      ```
3. **La conexión.** Copiá la cadena de conexión de la rama **`ensayo`** y creá el archivo `.env.ensayo` en la raíz del proyecto, **solo con** esa línea:
   ```
   DATABASE_URL=<la cadena de conexión de ensayo>
   ```
4. **La migración completa,** contra `ensayo`:
   ```
   node --env-file=.env.ensayo scripts/migrar.mjs --desde 001
   ```
5. **El Endpoint.** Compará el `ep-…` que muestra el script con el de la rama **`ensayo`**: en la consola de Neon, **Branches → `ensayo`**, sección **Computes**, o el botón **Connect** de `ensayo`. Tiene que ser el de `ensayo`, **no el de `production`**.

   **Si no coincide, no escribas nada:** cortá con Ctrl+C y revisá `.env.ensayo`.
6. Escribí `MIGRAR` y Enter.
7. **El resultado.** Tiene que salir una línea `✔` por archivo, sin ningún `✖`, y al final **Usuarios**, **ADMIN001** y **Usuario del sistema: `existe`**.

   **Si sale `✖`, frená:** `production` no se tocó. Anotá el archivo y el error de Postgres, y no sigas con el paso 5 hasta que esté resuelto.

La rama `ensayo` queda hasta el final: se borra en el paso 13, junto con `preprod`.

## 5. La migración

1. **El respaldo del paso 2 tiene que existir.** Revisá en **Branches** que esté `respaldo-AAAA-MM-DD`, creada desde `production`.
2. **Vaciar el esquema de `production`.** En la consola de Neon, **SQL Editor**:
   1. Elegí la rama **`production`** en el selector de ramas del editor. **Fijate dos veces que diga `production`.**
   2. Corré:
      ```
      DROP SCHEMA public CASCADE; CREATE SCHEMA public;
      ```
3. Corré:
   ```
   node --env-file=.env.produccion scripts/migrar.mjs --desde 001
   ```
4. El script lista los archivos que va a aplicar y muestra **Base**, **Usuario** y **Endpoint**.
   - **Base** y **Usuario** pueden ser iguales en todas las ramas (por ejemplo, `neondb` y `neondb_owner`): no alcanzan para saber cuál es.
   - **El Endpoint (`ep-…`) es el que dice la rama.** En la consola de Neon, entrá a **Branches → `production`** y mirá el id de su cómputo en la sección **Computes**. También es el principio del host que muestra el botón **Connect** de `production`. Tienen que ser iguales.

   **Si el Endpoint no es el de `production`, no escribas nada:** cortá con Ctrl+C y revisá `.env.produccion`.
5. Escribí `MIGRAR` y Enter.
6. Tiene que salir una línea `✔` por archivo, y al final:
   - **Usuarios:** la cantidad;
   - **ADMIN001:** `existe` o `NO existe`;
   - **Usuario del sistema:** `existe`.

   **Si sale `✖`, frená:** el script muestra el archivo y el error de Postgres. Los archivos siguientes no se aplicaron.

## 6. El administrador

**Solo si el paso 5 dijo `ADMIN001: NO existe`.** En PowerShell, corré estas tres líneas. La primera te pide la contraseña inicial: escribí una fuerte. Queda solo en esa terminal, no en un archivo ni en el historial.

```
$env:ADMIN_INITIAL_PASSWORD = Read-Host 'Contraseña inicial de ADMIN001'
npx.cmd tsx --env-file=.env.produccion backend/functions/seed_admin.ts
Remove-Item Env:ADMIN_INITIAL_PASSWORD
```

Tiene que decir "Usuario administrador procesado con éxito."

## 7. La prueba en preprod

Antes de desplegar en `production`, se despliega en una rama de prueba con el correo simulado. **Recién si todo esto anda se sigue con el paso 8.**

1. **La rama.** En la consola de Neon, creá una rama `preprod` **desde `production`** (ya migrada, con el paso 5 hecho).
2. **Un `JWT_SECRET` para preprod:**
   ```
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```
3. **Las variables.** Creá el archivo `.env.preprod` en la raíz del proyecto con estas líneas:
   ```
   JWT_SECRET=<el del punto 2>
   EMAIL_TRANSPORTE=simulado
   APP_URL_PUBLICA=https://provisorio.invalid
   ```
   Con `simulado` no se manda ningún mail, y no hacen falta las `SMTP_*`.
4. **Desplegar en preprod:**
   ```
   neon.cmd deploy --branch preprod --env .env.preprod --no-env-pull
   ```
   > **`--no-env-pull` no se saca: sin eso, la CLI escribe en un `.env` local las variables de la rama.**

   Si falta `JWT_SECRET`, `EMAIL_TRANSPORTE` o `APP_URL_PUBLICA`, el despliegue frena antes de cambiar nada: completá `.env.preprod` y repetilo.
5. **Anotar la URL de la función de preprod.** Sale al desplegar y también con:
   ```
   neon.cmd functions get api --branch preprod
   ```
6. **Las pruebas,** con el resultado anotado:
   1. `<URL de preprod>/health` responde `{"status":"ok", …}`.
   2. `<URL de preprod>/health/db` responde `{"status":"ok","database":"connected"}`.
   3. **El ingreso de ADMIN001.** En PowerShell (la contraseña se pide y no queda en el historial):
      ```
      $clave = Read-Host 'Contraseña de ADMIN001'
      $cuerpo = @{ legajo = 'ADMIN001'; password = $clave } | ConvertTo-Json
      (Invoke-RestMethod -Method Post -Uri '<URL de preprod>/api/auth/login' -ContentType 'application/json' -Body $cuerpo).user.legajo
      Remove-Variable clave, cuerpo
      ```
      Tiene que imprimir `ADMIN001`.
   4. **El disparador.** En la consola de Neon, **Functions → ⋮ → Manage Triggers** de la función `api` de la rama `preprod`, `avisos-envios` figura con el cron `0 0,9-23 * * *` (D-042: una vez por hora, de 6 a 21 de Argentina). Pasada la próxima hora en punto dentro de ese horario, en los logs de la función figura la llamada a `/api/avisos/procesar`.

   **Si algo de esto falla, frená:** no se despliega en `production`. Anotá el error de los logs.

## 8. La API en production

1. **Un `JWT_SECRET` nuevo**, distinto del de desarrollo y del de preprod:
   ```
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```
2. **Las variables de la función.** Creá el archivo `.env.funcion` en la raíz del proyecto con estas líneas:
   ```
   JWT_SECRET=<el del punto 1>
   EMAIL_TRANSPORTE=smtp
   SMTP_HOST=<servidor de correo>
   SMTP_PORT=<puerto>
   SMTP_SEGURO=<true o false, según el puerto>
   SMTP_USUARIO=<usuario del correo>
   SMTP_PASSWORD=<contraseña del correo>
   EMAIL_REMITENTE=<dirección que figura como remitente>
   APP_URL_PUBLICA=https://provisorio.invalid
   CORS_ORIGIN=https://provisorio.invalid
   ALMACENAMIENTO=r2
   R2_ACCOUNT_ID=<el Account ID de Cloudflare>
   R2_ACCESS_KEY_ID=<el del token de producción>
   R2_SECRET_ACCESS_KEY=<el del token de producción>
   R2_BUCKET=mantenimiento-archivos
   ENTRADA_COSTOS_SECRETO=<el de la sección 18>
   ENTRADA_COSTOS_DIRECCION=<la dirección de la sección 18>
   ```
   - `JWT_SECRET`, `EMAIL_TRANSPORTE` y `APP_URL_PUBLICA` son **obligatorias**: sin alguna, el despliegue frena antes de cambiar nada.
   - Las otras son opcionales: si una falta, la función se queda con el valor que ya tenía.
   - `APP_URL_PUBLICA` y `CORS_ORIGIN` van provisorias: se corrigen en el paso 10.
   - **Las cuatro `R2_*`** son las de `docs/archivos-r2.md`:
     - `R2_BUCKET` es `mantenimiento-archivos`, el bucket de producción;
     - el token es **propio de producción**, **distinto del de pruebas**: crealo como en el paso 3 de `docs/archivos-r2.md`, con **Object Read & Write** solo sobre `mantenimiento-archivos`.
   - `DATABASE_URL` **no va**: Neon le pasa a la función la de la rama donde se despliega.
3. **Pasarlo a LF**, con la línea del principio:
   ```
   $p = "$PWD\.env.funcion"; [IO.File]::WriteAllText($p, ([IO.File]::ReadAllText($p) -replace "`r`n","`n"), (New-Object System.Text.UTF8Encoding $false))
   ```
4. **Desplegar en la rama `production`:**
   ```
   neon.cmd deploy --branch production --env .env.funcion --no-env-pull
   ```
   > **`--no-env-pull` no se saca: sin eso, la CLI escribe en un `.env` local las variables de la rama, incluida la `DATABASE_URL` de `production`.**

   `neon.ts` toma esas variables por su nombre: el archivo no se sube.
5. **Controlar las variables.** Corré:
   ```
   neon.cmd functions get api --branch production -E
   ```
   Tienen que figurar los 15 nombres del punto 2. **Si falta alguno, frená:** revisá que la línea esté en `.env.funcion`, que el archivo esté con LF (punto 3) y desplegá de nuevo. Si figura uno solo, el último del archivo, es que estaba con CRLF.
6. **Anotar la URL de la función.** Sale al desplegar y también con `neon.cmd functions get api --branch production`. Tiene una forma parecida a esta:
   ```
   https://br-xxxx-api.compute.c-1.us-east-2.aws.neon.tech/
   ```
7. **Una primera prueba:** abrí en el navegador `<URL de la función>/health`. Tiene que responder `{"status":"ok", …}`. Si no, frená y anotá el error de los logs de Neon.

## 9. El front

> **Camino anterior (D-045).** El front se pasa a Cloudflare Workers con la sección 17. Esto queda hasta el corte.

Vercel publica desde la rama **`main` de git**. El trabajo está en `feat/base-neon`: cada cambio se sube ahí y después se adelanta `main`.

1. En `frontend/vercel.json`, reemplazá `URL-DE-LA-FUNCION` por la URL de la función, **sin** `https://` adelante ni `/` al final. Por ejemplo:
   ```
   "destination": "https://br-xxxx-api.compute.c-1.us-east-2.aws.neon.tech/api/:path*"
   ```
   Hacé un commit con ese cambio en `feat/base-neon`, subilo y adelantá `main`:
   ```
   git push origin feat/base-neon
   git push origin feat/base-neon:main
   ```
2. En Vercel, importá el repositorio con:
   - **Root Directory:** `frontend`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - **sin** la variable `VITE_API_URL`.
3. Desplegá y **anotá la URL de Vercel**.

**Si con `frontend` no instala** (por ejemplo, falla `npm install` porque el `package-lock.json` está en la raíz), usá esta alternativa:
1. Mové el archivo a la raíz, hacé un commit, subilo y adelantá `main`:
   ```
   git mv frontend/vercel.json vercel.json
   ```
   ```
   git push origin feat/base-neon
   git push origin feat/base-neon:main
   ```
2. En Vercel, en la configuración del proyecto:
   - **Root Directory:** la raíz del repositorio (vacío);
   - **Build Command:** `npm run build:frontend`
   - **Output Directory:** `frontend/dist`
   - **sin** la variable `VITE_API_URL`.
3. Desplegá de nuevo y anotá la URL de Vercel.

## 10. Las URL definitivas

1. En `.env.funcion`, cambiá `APP_URL_PUBLICA` y `CORS_ORIGIN` por la URL de Vercel, sin `/` al final. Al guardar, el editor puede volver a dejarlo con CRLF: pasalo a LF otra vez (paso 8.3).
2. Desplegá la API de nuevo:
   ```
   neon.cmd deploy --branch production --env .env.funcion --no-env-pull
   ```
   > **Con `--no-env-pull`, como siempre: sin eso, la CLI escribe en un `.env` local las variables de la rama, incluida la `DATABASE_URL` de `production`.**
3. Repetí el control del paso 8.5.
4. **El CORS del bucket `mantenimiento-archivos`.** Cargalo con el JSON del paso 4 de `docs/archivos-r2.md`, pero en `AllowedOrigins` va **solo la URL de Vercel**, sin `/` al final y **sin `http://localhost:5173`**:
   ```json
   "AllowedOrigins": ["https://TU-APP.vercel.app"],
   ```

## 11. Primer ingreso

1. Entrá a la URL de Vercel con `ADMIN001` y **cambiá la contraseña** por una fuerte.
2. En **Configuración**:
   - el nombre del sistema, la empresa y el logo;
   - el canal de email, activo;
   - "Enviar prueba".
3. Creá los usuarios de Laura y Ángel, como **administradores** y con su email.

## 12. La prueba de humo

Anotá el resultado de cada punto (bien o mal, y qué se vio):

1. `<URL de la función>/health` y `<URL de la función>/health/db` responden `ok`. Van contra la URL de la función: Vercel solo pasa `/api/*`.
2. El ingreso funciona, y al recargar una ruta interna (por ejemplo `/maquinas`) la página sigue ahí.
3. Cargar una máquina, reportar una falla y ver el tablero.
4. El mail de prueba del paso 11 llega.
5. Pasada la próxima hora en punto, de 6 a 21 (D-042), el disparador `avisos-envios` figura en los logs de Neon de la rama `production`.

## 13. Borrar preprod y ensayo

Con la prueba de humo bien:
1. En la consola de Neon, borrá la rama `preprod`. Se lleva con ella su función y su disparador.
2. En la consola de Neon, borrá la rama `ensayo` del paso 4.
3. Borrá los archivos `.env.preprod` y `.env.ensayo`.

## 14. Aplicar una migración nueva

Con el sistema ya publicado, una migración nueva (por ejemplo, la 029) se aplica sola, sin vaciar nada. **Antes, `npm run test:todo` tiene que estar en verde.**

El camino es el **SQL Editor** de la consola de Neon, sobre la rama **`production`**:

1. **La rama.** En la consola de Neon, **SQL Editor**, elegí la rama **`production`** en el selector de ramas del editor. **Fijate dos veces que diga `production`.**
2. **El archivo.** Abrí el archivo de la migración en `database/migrations/` (para la 029, `029_permisos_perfiles.sql`) y copiá **todo** su contenido, **con su `BEGIN` del principio y su `COMMIT` del final**.
3. Pegalo en el editor y corrélo con **Run**.
4. **El resultado.** Tiene que terminar sin errores. **Si sale un error, frená:** anotá el mensaje de Postgres. Como el archivo va entre `BEGIN` y `COMMIT`, la migración no se aplicó, ni siquiera una parte.

**La alternativa, con `migrar.mjs`.** Hace lo mismo desde tu PC:

1. Creá en la raíz del proyecto un archivo para el `--env`, con un nombre que no se suba al repositorio (por ejemplo, `.env.produccion`), **solo con** esta línea:
   ```
   DATABASE_URL=<la cadena de conexión de production>
   ```
   La cadena se copia en la consola de Neon, con el botón **Connect** de la rama `production`.
2. Corré el script con ese archivo, y con el número de la migración en `--desde` y en `--hasta`. Para la 029:
   ```
   node --env-file=.env.produccion scripts/migrar.mjs --desde 029 --hasta 029
   ```
3. **El Endpoint.** El script muestra **Base**, **Usuario** y **Endpoint**. El `ep-…` tiene que ser el de **`production`**: en la consola de Neon, **Branches → `production`**, sección **Computes**, o el principio del host que muestra el botón **Connect** de `production`.

   **Si no coincide, no escribas nada:** cortá con Ctrl+C y revisá el archivo del paso 1.
4. Escribí `MIGRAR` y Enter.
5. Tiene que salir **una sola línea `✔`**, la de la migración. **Si sale `✖`, frená:** anotá el error de Postgres; la migración no se aplicó.
6. Al terminar, borrá el archivo del paso 1: tiene la cadena de conexión de `production`.

## 15. Si algo falla

- **El front:** en Vercel, volvé a una versión anterior desde la lista de despliegues. Con Cloudflare (sección 17), antes del corte no hay nada que deshacer: Vercel sigue andando.
- **La base:** volvé a la rama `respaldo-AAAA-MM-DD` del paso 2.

## 16. El disparador de avisos (D-042)

El disparador `avisos-envios` llama a `/api/avisos/procesar` **una vez por hora, de 6 a 21 hora de Argentina, todos los días** (`0 0,9-23 * * *` en `neon.ts`: Neon evalúa el cron en UTC). Los mails no esperan al disparador: salen con el pedido que los genera. El disparador hace la revisión diaria de vencimientos y rutinas en la primera corrida del día, y reintenta los envíos pendientes.

**Un cambio en `neon.ts` llega a producción solo al redesplegar.** Con `npm run test:todo` en verde y el archivo de variables de la función en LF (ver el principio de este instructivo), el mismo comando del paso 8:
```
neon.cmd deploy --branch production --env .env.funcion --no-env-pull
```
Después, en la consola de Neon, **Functions → ⋮ → Manage Triggers** de la función `api`: `avisos-envios` tiene que mostrar el cron nuevo, y la próxima corrida, la próxima hora en punto dentro del horario (en UTC).

## 17. El front en Cloudflare Workers (D-045)

El front pasa de Vercel a **Cloudflare Workers con archivos estáticos**. La API y la base siguen en Neon. **Vercel queda andando** hasta el paso 5 de esta sección: si algo sale mal antes, no hay nada que deshacer.

**El dominio propio ya está:** `gruposoltec.ar` está activo en Cloudflare y el front anda en **`https://mantenimiento.gruposoltec.ar`**. Esa es la dirección nueva que se usa en los pasos de abajo. La `workers.dev` queda solo para probar: no se le pasa a nadie.

En el repositorio ya está todo: `frontend/wrangler.jsonc` (el nombre `sistema-mantenimiento-industrial` y la dirección de la API en `API_ORIGEN`), el Worker de `/api/*` en `frontend/worker/` y los encabezados de los archivos en `frontend/public/_headers`.

1. **Crear el Worker conectado a GitHub.** En Cloudflare, creá un Worker importando el repositorio del sistema, con:
   - **Nombre del Worker:** `sistema-mantenimiento-industrial`. Tiene que ser igual al `name` de `frontend/wrangler.jsonc`; si no, el build falla.
   - **Rama:** `main`.
   - **Root directory:** `frontend`
   - **Build command:**
     ```
     cd .. && npm ci && cd frontend && npm run build
     ```
   - **Deploy command:**
     ```
     npx wrangler deploy
     ```
   - **Build variable:** `SKIP_DEPENDENCY_INSTALL` con el valor `1`. Así Cloudflare no instala por su cuenta: el build instala desde la raíz, con el `package-lock.json` de la raíz (está ahí porque el repositorio usa workspaces).
   - Sin `VITE_API_URL` ni otras variables: la dirección de la API ya está en `wrangler.jsonc`.

   Node no hace falta fijarlo: la imagen de build de Cloudflare trae Node 24.
2. **La dirección** es `https://mantenimiento.gruposoltec.ar`, el dominio propio de ese Worker. La `https://sistema-mantenimiento-industrial.<cuenta>.workers.dev` sigue andando, porque `frontend/wrangler.jsonc` la deja prendida (`workers_dev`). Las vistas previas quedan apagadas (`preview_urls`).
3. **CORS de R2:** agregá la dirección nueva en `AllowedOrigins`, **sin sacar la de Vercel** (`docs/archivos-r2.md`, paso 4).
4. **Probá la dirección nueva**, con Vercel todavía andando:
   - el ingreso;
   - recargar en una ruta interna (por ejemplo `/intervenciones`): la página sigue ahí;
   - reportar una falla;
   - subir y ver una foto;
   - descargar un CSV;
   - y todo eso también desde el celular.
5. **El corte:** en `.env.funcion`, `APP_URL_PUBLICA` y `CORS_ORIGIN` con `https://mantenimiento.gruposoltec.ar`, sin `/` al final (y con LF, ver el principio de este instructivo), y desplegá la API:
   ```
   neon.cmd deploy --branch production --env .env.funcion --no-env-pull
   ```
   Desde ahí, los enlaces de los mails llevan a la dirección nueva.
6. Avisá a GI-RE y cambiá la dirección en la guía de Drive.
7. **Una semana después, sin problemas:** sacá la dirección de Vercel del CORS de R2, borrá el proyecto de Vercel y `frontend/vercel.json`.

**Si el build falla en `npm ci`** con un error del lockfile, lo más probable es que el `package-lock.json` lo haya escrito un npm más nuevo que el de la imagen de Cloudflare. Cloudflare indica fijar la versión con `"packageManager": "npm@<versión exacta>"` en el `package.json` de la raíz.

**Para probarlo en tu PC** (opcional), con el backend local andando en el puerto 3000 y el front compilado (`npm run build:frontend`), desde `frontend`:
```
$env:CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV="false"; npx.cmd wrangler dev --var API_ORIGEN:http://localhost:3000
```
Sin esa variable, `wrangler dev` carga como secretos del Worker el archivo de variables que encuentre. `API_ORIGEN` va siempre al backend local, nunca a producción.

## 18. Los costos por mail (D-049)

El Worker `costos-entrada` (carpeta `correo/`) recibe los mails con los costos del sistema contable y se los pasa a la API. Antes de publicarlo en producción, ensayalo en la rama de pruebas: `docs/ensayo-circuito-compras.md`.

**Se publica siempre desde GitHub, nunca con `wrangler deploy` desde la PC:** así lo que corre es lo que está en `main`, y ninguna variable de la PC termina en el Worker.

El orden importa: primero la base, después la API, después el Worker y al final la dirección. Con la dirección creada antes que el resto, los mails quedarían rebotando.

1. **La migración 037** en `production`, con el respaldo hecho (sección 2) y mirando el Endpoint como en la sección 5. **Acá no se vacía nada:**
   ```
   node --env-file=.env.produccion scripts/migrar.mjs --desde 037
   ```
   Si las anteriores todavía no están aplicadas, `--desde` lleva el número de la primera que falte.
2. **El secreto.** Generá uno nuevo, distinto del del ensayo:
   ```
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```
3. **La API:** en `.env.funcion`, `ENTRADA_COSTOS_SECRETO` con ese valor y `ENTRADA_COSTOS_DIRECCION` con la dirección que va a recibir los mails (con LF, ver el principio de este instructivo). Desplegá con el comando de la sección 16. Sin el secreto, o con menos de 32 caracteres, la entrada da 503. Sin la dirección, Configuración dice que falta.
4. **El Worker.** En Cloudflare, creá un Worker importando el repositorio, con:
   - **Nombre del Worker:** `costos-entrada`, igual al `name` de `correo/wrangler.jsonc`.
   - **Rama:** `main`.
   - **Root directory:** `correo`
   - **Build command:**
     ```
     cd .. && npm ci
     ```
   - **Deploy command.** El `--env=""` dice que es el de producción y no el de prueba:
     ```
     npx wrangler deploy --env=""
     ```
   - **Build variable:** `SKIP_DEPENDENCY_INSTALL` con el valor `1`.
5. **El secreto del Worker:** en **Settings → Variables and Secrets**, `ENTRADA_COSTOS_SECRETO` como secreto, con el mismo valor que en la API.
6. **La dirección.** En **Compute → Email Service → Email Routing → Routing Rules**, una regla con esa dirección, la acción *Send to a Worker* y el Worker `costos-entrada`. **Si el dominio ya recibe mails con otro proveedor, no borres sus `MX`:** se cortaría ese correo.
7. **Probalo** con un archivo de costos desde el email de administración, y mirá la respuesta y Repuestos → Costos recibidos.

**Para cambiar el secreto:** primero en la API y enseguida en el Worker. Los mails que lleguen en el medio fallan y el servidor de quien los mandó los reintenta.

**Para cortarlo:** desactivá la regla de Email Routing. Subir el archivo a mano sigue andando.
