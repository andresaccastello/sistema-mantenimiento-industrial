# Ensayo del circuito de compras

Cómo probar el circuito completo con mails de verdad: el requerimiento sale por mail, los costos vuelven por mail y el costo queda en su intervención. En el ensayo, **administración sos vos, con tu mail**.

> **Los mails de este ensayo son de verdad.** La API desplegada manda por SMTP a cada usuario de la rama de pruebas que tenga email. Antes de desplegar hacé el paso 1: si aparece un email que no es tuyo, frená.

**Todo va contra la rama de pruebas de Neon, `test-intervenciones`. Nunca contra `production`.** Los comandos son para PowerShell, desde la raíz del proyecto (`npm.cmd` y `neon.cmd`, no `npm` ni `neon`). Las reglas del principio de `docs/publicacion.md` valen acá también.

**Mientras dure el ensayo no se corre ninguna prueba** (`npm run test:…`): usan la misma rama, y varias cambian el email de compras mientras corren.

---

## 1. Revisar a quién le puede llegar un mail

En la consola de Neon, **SQL Editor**. **Fijate dos veces que la rama del selector diga `test-intervenciones`.** Corré:

```sql
SELECT legajo, nombre, apellido, email, activo FROM usuarios WHERE email IS NOT NULL ORDER BY legajo;
```

**Todos los emails tienen que ser tuyos.** Si hay otro, sacalo desde el sistema (Usuarios) antes de seguir.

Después, lo que quedó sin mandar, porque saldría con la primera corrida del disparador:

```sql
SELECT 'avisos' AS que, count(*) FROM notificacion_envios WHERE estado = 'PENDIENTE' AND canal = 'EMAIL'
UNION ALL
SELECT 'requerimientos', count(*) FROM solicitudes_compra WHERE estado_envio = 'PENDIENTE';
```

Las dos cuentas tienen que dar 0. Si no, frená y averiguá de qué son.

Y anotá cómo está la configuración, para dejarla igual al final:

```sql
SELECT compras_email, costos_remitentes FROM configuracion_sistema WHERE id = 1;
```

Si dice que `costos_remitentes` no existe, falta aplicar la migración 037 en la rama de pruebas: frená.

## 2. Las variables de la API

1. Generá dos valores distintos, uno para `JWT_SECRET` y otro para `ENTRADA_COSTOS_SECRETO`. Corré esto dos veces:
   ```
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```
2. Creá el archivo `.env.circuito` en la raíz del proyecto, con un editor. Git lo ignora, por la regla `.env.*`. Los valores no van en ningún otro lado:

   | Variable | Qué va |
   |---|---|
   | `JWT_SECRET` | El primer valor. Distinto del de producción |
   | `EMAIL_TRANSPORTE` | `smtp` |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SEGURO`, `SMTP_USUARIO`, `SMTP_PASSWORD`, `EMAIL_REMITENTE` | Los del correo del sistema |
   | `APP_URL_PUBLICA` | `http://localhost:5173` |
   | `CORS_ORIGIN` | `http://localhost:5173` |
   | `ENTRADA_COSTOS_SECRETO` | El segundo valor. Con menos de 32 caracteres, la entrada da 503 |
   | `ENTRADA_COSTOS_DIRECCION` | La dirección del paso 5, por ejemplo `costos-prueba@gruposoltec.ar` |

   **No pongas `DATABASE_URL`** (Neon la da sola, la de la rama donde se despliega) **ni las `R2_*`**: sin ellas, la subida de archivos queda apagada y el ensayo no toca los archivos de producción.
3. Pasalo a LF. Hay que repetirlo cada vez que lo guardes:
   ```
   $p = "$PWD\.env.circuito"; [IO.File]::WriteAllText($p, ([IO.File]::ReadAllText($p) -replace "`r`n","`n"), (New-Object System.Text.UTF8Encoding $false))
   ```

## 3. Desplegar la API en la rama de pruebas

1. **Fijate que diga `--branch test-intervenciones`,** y corré:
   ```
   neon.cmd deploy --branch test-intervenciones --env .env.circuito --no-env-pull
   ```
   > **`--no-env-pull` no se saca:** sin eso, la CLI escribe en un `.env` local las variables de la rama.
2. **Apagá el disparador enseguida.** El despliegue crea también `avisos-envios`, que corre una vez por hora. En la consola de Neon, rama `test-intervenciones`, **Functions → ⋮ → Manage Triggers** de la función `api`: desactivalo. Los mails del ensayo salen igual, con el pedido que los genera.
3. Anotá la URL de la función:
   ```
   neon.cmd functions get api --branch test-intervenciones
   ```
4. **Compará esa URL con `API_ORIGEN` del entorno `prueba`** en `correo/wrangler.jsonc`. Tienen que ser iguales. Si no, frená: hay que corregir ese archivo y subirlo antes del paso 4.
5. Abrí `<URL>/health/db` en el navegador. Tiene que responder `{"status":"ok","database":"connected"}`.

## 4. El Worker de prueba

Se publica desde GitHub, con la rama `feat/compras`. **Nunca con `wrangler deploy` desde la PC.**

1. En Cloudflare, creá un Worker importando el repositorio, con:
   - **Nombre del Worker:** `costos-entrada-prueba`. Tiene que ser igual al del entorno `prueba` de `correo/wrangler.jsonc`.
   - **Rama:** `feat/compras`.
   - **Root directory:** `correo`
   - **Build command:**
     ```
     cd .. && npm ci
     ```
   - **Deploy command:**
     ```
     npx wrangler deploy --env prueba
     ```
   - **Build variable:** `SKIP_DEPENDENCY_INSTALL` con el valor `1`.
   - Si ofrece publicar también las otras ramas, dejalo desactivado.
2. Cuando termine, en el Worker, **Settings → Variables and Secrets**, agregá `ENTRADA_COSTOS_SECRETO` **como secreto**, con el mismo valor que en `.env.circuito`.
3. No tiene dirección web, y está bien: solo lo llama el correo.

## 5. La dirección

> **Antes, mirá los `MX` de `gruposoltec.ar`** (Cloudflare, **DNS → Records**). Si el dominio ya recibe mails con otro proveedor, **no borres esos registros:** se cortaría ese correo. En ese caso, frená y decidí primero qué dominio o subdominio va a recibir los costos.

1. En Cloudflare, **Compute → Email Service → Email Routing**. Si el dominio no está, **Onboard Domain** y aceptá los registros que agrega.
2. En **Routing Rules**, **Create routing rule**:
   - **Email pattern:** el principio de la dirección (por ejemplo `costos-prueba`) y el dominio;
   - **Action:** *Send to a Worker*;
   - **Worker:** `costos-entrada-prueba`.
3. La dirección tiene que ser la misma de `ENTRADA_COSTOS_DIRECCION`. Si la cambiaste, corregí `.env.circuito` y repetí el paso 3, también el punto del disparador.

## 6. El front en tu PC, contra esa API

En una terminal de PowerShell:

```
$env:VITE_API_URL="<URL de la función del paso 3>"; npm.cmd run dev --workspace frontend
```

Abrí `http://localhost:5173`. La variable vale solo en esa terminal. Sin ella, el front usa la API de tu PC, como siempre.

## 7. El recorrido

1. **Configuración → Requerimientos de materiales:** poné tu Gmail como email de administración y guardá. Abajo, "Los costos se mandan a:" muestra la dirección del paso 5.
2. **Una intervención en proceso,** en una máquina de prueba: cargá dos pedidos y mandalos a compras. Anotá el número de la intervención y el del requerimiento.
3. **Te llega el mail** con el requerimiento y su CSV adjunto.
4. **Armá el archivo de costos** con el Bloc de notas, como lo haría el sistema contable: el formato y un ejemplo están en `docs/formatos-compras.md`, sección 2. Poné el número de tu intervención y el del requerimiento, y una fecha que no sea futura. **Guardar como**, codificación **ANSI**, con nombre `costos-prueba.csv`.
5. **Mandalo desde tu Gmail** a la dirección del paso 5, como adjunto.
6. **Te llega la respuesta,** de "Sistema de Mantenimiento", en el mismo hilo: "Los costos se cargaron bien.", con el archivo, cuántos comprobantes entraron, cuánto fue a cada intervención y "No tenés que hacer nada más.". Si no aparece, mirá en Spam y después la tabla del final de esta sección.
7. **En el sistema:** Repuestos → Costos recibidos muestra el archivo, "Por mail, de" tu dirección, y la intervención tiene el costo.
8. **Las otras respuestas:**

   | Qué mandás | Qué tiene que pasar |
   |---|---|
   | El mismo archivo otra vez | "Este archivo ya estaba cargado: no se cambió nada." |
   | Un archivo con dos comprobantes nuevos, uno con la fecha mal escrita | "Se cargó una parte: hay 1 comprobante para corregir.", la línea con el error y "Corregilo en el sistema contable y volvé a mandar el archivo." |
   | Ese mismo comprobante que ya entró, con otro importe | "… ya estaba cargada con otros datos y no se cambió." y "Avisale a mantenimiento." |
   | Un archivo de texto cualquiera, con nombre `.csv` | "No se pudo leer el archivo." y "Volvé a exportarlo del sistema contable, sin abrirlo en Excel." |
   | Un archivo con un renglón sin intervención ni requerimiento | Se suma "1 renglón lo va a revisar mantenimiento." |
   | Un mail sin adjunto | "El mail no traía ningún archivo .csv." |
   | Un Excel | Lo mismo, y que lo mandes sin abrirlo en Excel |
   | El archivo, desde otra dirección que no está autorizada | Vuelve rechazado, con un texto general, y no queda nada en el sistema |
   | Desde esa otra dirección, después de agregarla en Configuración | Entra |

**Si algo no llega:** en Cloudflare, la actividad de Email Routing dice si el mail entró y si se rechazó; y los registros del Worker, qué hizo:

| En el registro | Qué es |
|---|---|
| `rechazado`, `no_autentico` | El mail no pasó el control de autenticidad (DMARC) |
| `rechazado`, `no_autorizado` | La dirección no está autorizada en Configuración |
| `La API respondió 401` | El secreto del Worker no es el mismo que el de la API |
| `La API respondió 503` | A la API le falta `ENTRADA_COSTOS_SECRETO`, o tiene menos de 32 caracteres |
| `respuesta_fallida` | El archivo entró, pero la respuesta no se pudo mandar |
| Un error por tiempo de CPU | El mail pidió más tiempo de proceso que el del plan gratis |

## 8. Dejar todo como estaba

1. **La configuración:** en el sistema, volvé a poner el email de administración y los remitentes que anotaste en el paso 1.
2. **La dirección:** en Cloudflare, borrá la regla de Email Routing. Si activaste Email Routing solo para esto, podés desactivarlo: saca los registros que agregó.
3. **El Worker:** borrá `costos-entrada-prueba`. No toques `sistema-mantenimiento-industrial`, que es el front.
4. **La API:** en la consola de Neon, rama `test-intervenciones`, borrá la función `api` y, si sigue ahí, el disparador `avisos-envios`. **Fijate dos veces que la rama no sea `production`.**
5. **El archivo:** borrá `.env.circuito`.
6. **La terminal del front:** cerrala, o corré `Remove-Item Env:VITE_API_URL`.
7. **Los datos del ensayo** (las intervenciones, los requerimientos y los costos) quedan en la rama de pruebas. Si los querés sacar, pedí primero la lista y borrá solo esos.
