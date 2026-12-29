# Etapa CO2b — La casilla que recibe los costos

## 0. Por qué

Última pieza del circuito. Hoy el archivo de costos se sube a mano desde una pantalla. Acá **entra solo**: administración lo manda por mail a una dirección del sistema, y le vuelve una respuesta que dice qué se leyó.

**Requisito previo:** la CO3 aprobada. **Rama:** `feat/compras`.

Decisión nueva: **D-049**. Migración nueva: **037**. Pruebas: prefijos **BUZ** (API), **CW** (Worker) y **M37**; de front, desde el primer número FE libre. Si alguno ya está usado, frenar y avisar.

## 1. El camino

1. Administración manda un mail con el CSV adjunto a la dirección del sistema.
2. Cloudflare Email Routing lo recibe y llama a un **Worker nuevo**, aparte del front.
3. El Worker controla que el mail sea auténtico, saca el adjunto y se lo pasa a la API.
4. La API controla que el remitente esté autorizado e importa con **el mismo motor de la CO2**.
5. El Worker le responde al remitente con el resultado.

**Sin mails no hay pedidos a la API ni a la base:** nada sondea nada (D-042).

## 2. Las reglas

2.1. **Doble control de quién lo manda:**
- **El Worker controla que sea auténtico:** `dmarc=pass`. Se lee **solo el primer** encabezado `Authentication-Results` del mail crudo, y solo si su identificador es `mx.cloudflare.net`. No se usa `message.headers.get(...)`, que junta todos los encabezados repetidos: cualquiera puede agregar uno falso. Si falta o no se entiende, no se acepta.
- **La API controla que esté autorizado,** por la dirección del encabezado `From` (la que cubre DMARC), no por la del sobre. Con más de un `From`, no se acepta.

2.2. **Los autorizados:** el email de administración que ya está configurado, y hasta 5 más.

2.3. **Un mail no autorizado se rechaza** (`setReject`), con un texto general que no dice quiénes sí. No se le responde ni se guarda nada.

2.4. **Un fallo pasajero no pierde el mail.** Si la API no responde o da 5xx, el Worker deja salir el error: el servidor de quien lo mandó lo reintenta. `setReject` es solo para lo definitivo.

2.5. **Si el mail se entrega dos veces, no pasa nada:** la importación ya saltea lo repetido.

2.6. **Nunca se responde a una respuesta automática** (`Auto-Submitted` distinto de `no`, `Precedence: bulk`, `list` o `junk`, o sin `Message-ID`).

2.7. **Los registros del Worker** no llevan el contenido del archivo, los importes ni el secreto.

## 3. API

3.1. **`POST /api/costos-recibidos/entrada`:** `multipart/form-data` con `archivo`, `remitente` y `message_id`. Sin sesión: se autentica con el encabezado `Authorization: Bearer <ENTRADA_COSTOS_SECRETO>`, comparado en tiempo constante. Sin la variable, o con menos de 32 caracteres, la ruta da 503 y no compara nada.

| Respuesta | Cuándo |
|---|---|
| 201 | Se leyó. El mismo resultado que la importación a mano, también si fue `RECHAZADA` o `CON_ERRORES` |
| 401 | Secreto incorrecto |
| 403 `REMITENTE_NO_AUTORIZADO` | No está en la lista |
| 409 `COMPRAS_NO_CONFIGURADO` | El circuito está apagado |
| 413 | Más de 1 MB |

Se guarda con origen `MAIL` y su `remitente`; lo que hoy va a nombre de quien sube el archivo, a nombre del usuario del sistema.

3.2. **Configuración:** `GET` y `PUT /api/configuracion/compras` suman `remitentes` (hasta 5 emails, sin repetir, en minúscula) y `direccion_costos`, de solo lectura, que sale de la variable `ENTRADA_COSTOS_DIRECCION`.

3.3. **Migración 037:** `configuracion_sistema.costos_remitentes`, `text[]`, vacía por omisión, con su `CHECK` de cantidad.

3.4. Las dos variables nuevas van en los `.env.example`, sin valores. **Nunca abrir un `.env`.**

## 4. El Worker

En una carpeta nueva, `correo/`, como otro workspace: `wrangler.jsonc`, `src/index.ts` y sus pruebas.

4.1. **Nombre `costos-entrada`, y un entorno `prueba`** (`costos-entrada-prueba`). Cada uno con su `API_ORIGEN` en `vars` y su secreto `ENTRADA_COSTOS_SECRETO`, que se carga en el panel. `workers_dev` y `preview_urls` en `false`: no tiene dirección web.

4.2. **La dirección no va en el repositorio:** la regla se crea en el panel de Cloudflare.

4.3. **Una dependencia nueva autorizada:** `postal-mime`, versión exacta, para leer el mail. El `npm install` lo corre Andrés: pedírselo. Que entre en el lockfile de la raíz sin cambiar otras versiones.

La versión es la **4.3.1** y se instala con `--ignore-scripts`. La 4.2.1 no: con dos direcciones entre `< >` en el `From` devuelve la primera, y la 4.3.1 ninguna.

**Además, un control propio del `From`,** sin confiar solo en `postal-mime`: un solo encabezado, con una sola dirección. Vacío, con varias o dudoso, se rechaza. Si el resultado de DMARC trae `header.from`, tiene que ser el dominio de esa dirección.

4.4. **Antes de leer nada,** un mail de más de 3 MB se rechaza por su `rawSize`. El plan gratis tiene poco tiempo de CPU por mail: `message.raw` se lee una sola vez.

4.5. **Los adjuntos:**
- valen los que terminan en `.csv`, sin importar mayúsculas ni el tipo que declare el mail. Hasta 5, uno por vez;
- **los bytes van tal cual,** sin convertir la codificación: el archivo viene en Windows-1252;
- los demás adjuntos (la imagen de una firma) se ignoran.

4.6. **La respuesta** (`message.reply`), corta, en castellano y sin links al sistema:
- **Bien:** "Se leyó costos-20261228-1030.csv: 4 comprobantes nuevos por $237.500. 1 ya estaba. 2 renglones quedaron por revisar por mantenimiento."
- **Con errores:** lo mismo, y "No se pudieron leer 2 comprobantes:" con las primeras 20 líneas de error. "Corregilos y volvé a mandar el archivo: lo que ya entró no se repite."
- **Rechazado:** qué le pasa al archivo.
- **Sin CSV:** "El mail no traía ningún archivo .csv." Si trae un Excel: "Mandá el archivo como lo genera el sistema contable, sin abrirlo ni guardarlo en Excel."
- **Circuito apagado:** "El sistema todavía no está recibiendo costos."

Si la respuesta no se puede mandar, se registra y nada más: la importación ya está hecha.

4.7. En el front, `frontend/wrangler.jsonc` suma `"preview_urls": false` y `"workers_dev": true`, para que no se vuelvan a prender las vistas previas.

## 5. Pantallas

5.1. **En la tarjeta "Requerimientos de materiales"** de Configuración, una parte nueva, "Recibir los costos":
- "Los costos se mandan a:" con la dirección y un botón para copiarla. Sin la variable, "Falta configurar la dirección de recepción";
- "También pueden mandarlos:", la lista de emails, para agregar y sacar. Aclara que el email de administración ya está autorizado.

5.2. **En "Costos recibidos",** la última importación y la lista de archivos dicen si llegó por mail y de quién.

## 6. El entorno para ensayar

Andrés va a probar el circuito entero haciendo de administración con su mail, sobre la **rama de pruebas** y nunca sobre producción. Hace falta:

6.1. **Que la API se pueda desplegar en la rama de pruebas** con su propio archivo de variables. Si ya hay un camino documentado (el de `preprod` en `docs/publicacion.md`), usar ese y adaptarlo.

6.2. **Que el front local pueda usar esa API** en vez de la de la PC, con una variable de `vite` y sin cambiar nada si no está.

6.3. **Una guía, `docs/ensayo-circuito-compras.md`,** paso a paso y para PowerShell (`npm.cmd`, `neon.cmd`): las variables que hay que cargar (los nombres, nunca los valores), el deploy, el Worker de prueba desde GitHub con la rama `feat/compras`, la dirección en Cloudflare, el recorrido completo y cómo dejar todo como estaba. **Con una advertencia al principio:** en el ensayo los mails son de verdad, así que antes hay que revisar qué emails tienen los usuarios de la rama de pruebas. Con una consulta que los liste, para que la corra Andrés.

No desplegar nada: la guía la sigue Andrés.

## 7. Pruebas

**API, `test:entrada-costos` (BUZ):**

| ID | Caso |
|---|---|
| BUZ-01 | Sin secreto, con uno incorrecto y sin la variable: 401 y 503, sin guardar nada |
| BUZ-02 | El email de administración y uno de la lista: 201, con origen y remitente; las mayúsculas no importan |
| BUZ-03 | Otro remitente: 403, sin guardar nada |
| BUZ-04 | El mismo archivo dos veces: todo repetido |
| BUZ-05 | Apagado, 409; muy grande, 413 |
| BUZ-06 | Queda asignado igual que subido a mano, con el historial a nombre del usuario del sistema |
| BUZ-07 | Configuración: agregar, sacar, repetido, inválido y más de 5; permiso |

**Worker, `test:correo` (CW),** con mails armados a mano, sin red:

| ID | Caso |
|---|---|
| CW-01 | Un mail correcto: llama una vez a la API, con los bytes exactos del CSV en Windows-1252 |
| CW-02 | `dmarc=fail`, sin el encabezado, con otro identificador, o con uno falso más abajo que dice `pass`: rechazado, sin llamar a la API |
| CW-03 | 403: rechazado y sin respuesta |
| CW-04 | 5xx y corte de red: sale el error, sin `setReject` |
| CW-05 | Cada respuesta de 4.6, con su texto |
| CW-06 | Dos CSV y la imagen de una firma: dos importaciones y una sola respuesta |
| CW-07 | Una respuesta automática: no se contesta |
| CW-08 | Nada de contenido, importes ni secretos en los registros |
| CW-09 | Un mail de más de 3 MB: rechazado sin leerlo |
| CW-10 | El `From`: vacío, repetido, con varias direcciones o dudoso, o de otro dominio que el `header.from` de DMARC: rechazado, sin llamar a la API |

Y una vuelta completa en local: `wrangler dev` con un mail de prueba contra la API local.

Además `test:migration-037`, `test:importar-costos`, `test:costos-asignados`, `test:solicitudes-compra`, `test:front`, typecheck (con `correo/` incluido), build y los dos dry-run de wrangler. **No se corre `test:todo`.**

## 8. Documentación y entrega

- **D-049 — Los costos entran por mail**: las reglas de la 2 y por qué un Worker y no revisar una casilla cada tanto.
- `docs/publicacion.md`: cómo se publica el Worker, siempre desde GitHub y nunca con `wrangler deploy` desde la PC.
- La guía de 6.3.

Tres commits en `feat/compras`: `feat(api): recibir los costos por mail (D-049)`, `feat(correo): el Worker que recibe los costos` y `feat(front): la dirección y los remitentes de los costos`.

No se empuja a `main`, no se mezcla con `feat/base-neon` y no se despliega.

**Informe:** las salidas tal cual, los hashes, un mail de prueba completo con su respuesta, y los desvíos y dudas.
