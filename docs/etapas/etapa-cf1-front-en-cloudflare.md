# Etapa CF1 — El front en Cloudflare Workers

## 0. Por qué

El plan gratis de Vercel es solo para uso personal o no comercial, y GI-RE es una empresa. Se pasa el front a **Cloudflare Workers con archivos estáticos**, donde ya están los archivos (R2). Se hace ahora porque cambia la dirección web y GI-RE todavía casi no usa el sistema.

La API y la base no se mueven: siguen en Neon. **Vercel queda andando** hasta que Andrés confirme que lo nuevo funciona.

Decisión nueva: **D-045**. Sin migraciones y sin cambios en el backend.

## 1. Lo que hay que replicar

Hoy `frontend/vercel.json` hace tres cosas, y el Worker tiene que hacer las mismas:

1. Pasar `/api/*` a la función de Neon, para que el navegador vea un solo origen.
2. Devolver `index.html` en cualquier otra ruta que no sea un archivo (la navegación es del front).
3. Poner los encabezados `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` y `Referrer-Policy: strict-origin-when-cross-origin`.

`frontend/vercel.json` no se toca en esta etapa.

## 2. El Worker

2.1. Antes de escribir, leer la documentación actual de Cloudflare: *Workers static assets*, *Single Page Application*, *Headers* y *Workers Builds*.

2.2. `frontend/wrangler.jsonc`:
- `name`: `mantenimiento-industrial`;
- `compatibility_date`: la del día;
- `main`: `./worker/index.ts`;
- `assets`: `directory` `./dist`, `not_found_handling` `single-page-application`, y `run_worker_first` **solo** para `/api/*`, así los archivos no gastan pedidos del plan gratis;
- la dirección de la API, en `vars.API_ORIGEN`. No es un secreto: ya está en `vercel.json`.

2.3. `frontend/worker/index.ts`, lo más chico posible y sin dependencias:
- pasa el pedido a `API_ORIGEN` con el mismo método, ruta, parámetros, encabezados y cuerpo, y devuelve la respuesta tal cual, incluidos el estado, `X-Total-Count` y `Content-Disposition`;
- **saca el encabezado `x-neon-trigger-invocation-id`** de lo que llega del navegador: es el que identifica al disparador interno;
- no guarda en caché nada de `/api/*`;
- si la API no responde, devuelve 502 con el formato de error que ya usa el front (`error` y `codigo`), sin detalles internos;
- cualquier ruta fuera de `/api/` no la atiende.

2.4. Los tres encabezados de seguridad, en `frontend/public/_headers` para los archivos, y en el Worker para `/api/*`. Los archivos con hash de `/assets/` pueden guardarse en caché; `index.html`, no.

2.5. **Dependencia autorizada:** `wrangler`, solo de desarrollo, en `frontend`, con versión exacta. Si `npm install` está bloqueado, lo corre Andrés. Si TypeScript necesita tipos del Worker, usar los que genera `wrangler types`, sin otra dependencia.

2.6. `npm run dev`, el proxy de Vite y el build actual no cambian.

## 3. Pruebas

- Pruebas del Worker con `node:test`, con un `fetch` simulado: pasa método, ruta, parámetros y cuerpo; devuelve estado y encabezados; saca `x-neon-trigger-invocation-id`; 502 si la API no responde.
- `wrangler deploy --dry-run` sin errores. **No desplegar.**
- En local, con `wrangler dev` y `API_ORIGEN` apuntando al backend local (nunca a producción): ingresar, recargar en una ruta interna como `/intervenciones`, y bajar un CSV.
- `typecheck`, `build` y `test:front` en verde.

No hace falta `test:todo` por esta etapa: no toca la API ni la base.

## 4. Documentación

- `docs/decisiones.md`, **D-045 — El front en Cloudflare Workers**: el porqué, y que la API sigue en Neon.
- `docs/publicacion.md`: una sección nueva con la publicación en Cloudflare (sección 5 de esta etapa). Lo de Vercel queda, marcado como el camino anterior, hasta el corte.
- `docs/archivos-r2.md`: que el CORS lleva la dirección de Cloudflare.

## 5. Publicación (Andrés, guiado por Claude)

1. En Cloudflare, crear el Worker conectado al repositorio de GitHub: rama `main`, carpeta raíz `frontend`. Los comandos de build y de despliegue los deja escritos esta etapa. El nombre tiene que ser el mismo que el de `wrangler.jsonc`.
2. Anotar la dirección `https://mantenimiento-industrial.<cuenta>.workers.dev`.
3. **CORS de R2:** agregar la dirección nueva, sin sacar la de Vercel.
4. **Probar la dirección nueva** con Vercel todavía andando: ingreso, recarga en una ruta interna, reportar una falla, subir y ver una foto, descargar un CSV, y todo desde el celular.
5. **El corte:** en `.env.funcion`, `APP_URL_PUBLICA` y `CORS_ORIGIN` con la dirección nueva, y desplegar la API. Desde ahí, los enlaces de los mails llevan a la nueva.
6. Avisar a GI-RE y cambiar la dirección en la guía de Drive.
7. Una semana después, sin problemas: sacar la dirección de Vercel del CORS, borrar el proyecto de Vercel y `vercel.json`.

**Si algo sale mal** antes del paso 5, no hay nada que deshacer: Vercel nunca dejó de andar.
