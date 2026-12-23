/**
 * CF1 (D-045): el Worker del front en Cloudflare. Solo corre para /api/* (`run_worker_first` en
 * wrangler.jsonc): pasa el pedido a la API de Neon y devuelve la respuesta tal cual, así el
 * navegador ve un solo origen. Los archivos y la navegación del front los sirve Cloudflare sin él.
 */

import { ENCABEZADO_DISPARADOR, ENCABEZADOS_SEGURIDAD } from './encabezados';

export interface Env {
  /** La dirección de la API, sin `/` al final. No es un secreto. */
  API_ORIGEN: string;
}

function conSeguridad(respuesta: Response): Response {
  for (const [nombre, valor] of Object.entries(ENCABEZADOS_SEGURIDAD)) respuesta.headers.set(nombre, valor);
  return respuesta;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    // Fuera de /api/ no atiende nada: eso es de los archivos estáticos
    if (!url.pathname.startsWith('/api/')) return new Response(null, { status: 404 });

    const destino = new URL(url.pathname + url.search, env.API_ORIGEN);
    const pedido = new Request(destino, request);
    pedido.headers.delete(ENCABEZADO_DISPARADOR);
    // El Host lo pone la dirección de destino, no el del front
    pedido.headers.delete('host');

    let respuesta: Response;
    try {
      respuesta = await fetch(pedido, { cache: 'no-store', redirect: 'manual' });
    } catch {
      // Sin detalles internos: el mismo formato de error que el resto de la API
      return conSeguridad(
        Response.json(
          { error: 'No se pudo conectar con el servidor. Probá de nuevo en un rato.', codigo: 'API_NO_DISPONIBLE' },
          { status: 502 }
        )
      );
    }
    // Una copia, porque los encabezados de la respuesta de fetch no se pueden cambiar
    return conSeguridad(new Response(respuesta.body, respuesta));
  },
};
