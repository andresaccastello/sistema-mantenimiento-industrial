import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import worker, { type Env } from './index';
import { ENCABEZADOS_SEGURIDAD } from './encabezados';

const ENV: Env = { API_ORIGEN: 'https://api.ejemplo.test' };
const FRONT = 'https://front.ejemplo.test';
const fetchReal = globalThis.fetch;

/** Reemplaza fetch: anota el pedido que llega a la API y contesta con `responder`. */
function simularApi(responder: (pedido: Request) => Response | Promise<Response>) {
  const pedidos: Request[] = [];
  const inits: Array<RequestInit | undefined> = [];
  globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const pedido = entrada instanceof Request ? entrada : new Request(entrada, init);
    pedidos.push(pedido);
    inits.push(init);
    return responder(pedido);
  }) as typeof fetch;
  return { pedidos, inits };
}

afterEach(() => {
  globalThis.fetch = fetchReal;
});

test('CF-01: pasa a la API el método, la ruta, los parámetros, los encabezados y el cuerpo', async () => {
  const api = simularApi(() => new Response('{}', { status: 201, headers: { 'Content-Type': 'application/json' } }));
  const cuerpo = JSON.stringify({ maquina_id: 7, descripcion: 'Pierde aceite' });
  await worker.fetch(
    new Request(`${FRONT}/api/intervenciones?pagina=2&orden=fecha`, {
      method: 'POST',
      headers: { Authorization: 'Bearer abc', 'Content-Type': 'application/json' },
      body: cuerpo,
    }),
    ENV
  );
  assert.strictEqual(api.pedidos.length, 1);
  const p = api.pedidos[0];
  assert.strictEqual(p.method, 'POST');
  assert.strictEqual(p.url, 'https://api.ejemplo.test/api/intervenciones?pagina=2&orden=fecha');
  assert.strictEqual(p.headers.get('authorization'), 'Bearer abc');
  assert.strictEqual(p.headers.get('content-type'), 'application/json');
  assert.strictEqual(await p.text(), cuerpo);
  // Nada de /api/* se guarda en caché, y las redirecciones vuelven tal cual
  assert.strictEqual(api.inits[0]?.cache, 'no-store');
  assert.strictEqual(api.inits[0]?.redirect, 'manual');
});

test('CF-02: GET, PATCH y DELETE pasan con su método; un GET va sin cuerpo', async () => {
  const api = simularApi(() => new Response(null, { status: 204 }));
  for (const metodo of ['GET', 'PATCH', 'DELETE']) {
    await worker.fetch(
      new Request(`${FRONT}/api/maquinas/3`, { method: metodo, body: metodo === 'GET' ? undefined : '{"activo":false}' }),
      ENV
    );
  }
  assert.deepStrictEqual(api.pedidos.map((p) => p.method), ['GET', 'PATCH', 'DELETE']);
  assert.strictEqual(api.pedidos[0].body, null);
  assert.strictEqual(await api.pedidos[1].text(), '{"activo":false}');
});

test('CF-03: devuelve la respuesta tal cual: estado, cuerpo, X-Total-Count y Content-Disposition, más los de seguridad', async () => {
  simularApi(
    () =>
      new Response('a;b\n1;2\n', {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'X-Total-Count': '42',
          'Content-Disposition': 'attachment; filename="intervenciones.csv"',
        },
      })
  );
  const r = await worker.fetch(new Request(`${FRONT}/api/reportes/intervenciones.csv`), ENV);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(await r.text(), 'a;b\n1;2\n');
  assert.strictEqual(r.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.strictEqual(r.headers.get('x-total-count'), '42');
  assert.strictEqual(r.headers.get('content-disposition'), 'attachment; filename="intervenciones.csv"');
  for (const [nombre, valor] of Object.entries(ENCABEZADOS_SEGURIDAD)) assert.strictEqual(r.headers.get(nombre), valor);
});

test('CF-04: los errores de la API vuelven con su estado y su cuerpo', async () => {
  simularApi(() => Response.json({ error: 'No tenés permiso', codigo: 'PERMISO_INSUFICIENTE' }, { status: 403 }));
  const r = await worker.fetch(new Request(`${FRONT}/api/usuarios`), ENV);
  assert.strictEqual(r.status, 403);
  assert.deepStrictEqual(await r.json(), { error: 'No tenés permiso', codigo: 'PERMISO_INSUFICIENTE' });
});

test('CF-05: saca x-neon-trigger-invocation-id de lo que llega del navegador', async () => {
  const api = simularApi(() => new Response('ok'));
  await worker.fetch(
    new Request(`${FRONT}/api/avisos/procesar`, {
      method: 'POST',
      headers: { 'x-neon-trigger-invocation-id': 'falso', 'X-Neon-Trigger-Invocation-Id': 'falso2', Accept: 'application/json' },
    }),
    ENV
  );
  assert.strictEqual(api.pedidos[0].headers.get('x-neon-trigger-invocation-id'), null);
  assert.strictEqual(api.pedidos[0].headers.get('accept'), 'application/json');
});

test('CF-06: si la API no responde, 502 con error y código, sin detalles internos', async () => {
  simularApi(() => {
    throw new TypeError('connect ECONNREFUSED 10.0.0.1:443 api.ejemplo.test');
  });
  const r = await worker.fetch(new Request(`${FRONT}/api/intervenciones`), ENV);
  assert.strictEqual(r.status, 502);
  const cuerpo = await r.json();
  assert.deepStrictEqual(Object.keys(cuerpo).sort(), ['codigo', 'error']);
  assert.strictEqual(cuerpo.codigo, 'API_NO_DISPONIBLE');
  assert.doesNotMatch(JSON.stringify(cuerpo), /ECONNREFUSED|10\.0\.0\.1|api\.ejemplo/);
  for (const [nombre, valor] of Object.entries(ENCABEZADOS_SEGURIDAD)) assert.strictEqual(r.headers.get(nombre), valor);
});

test('CF-07: fuera de /api/ no atiende nada ni llama a la API', async () => {
  const api = simularApi(() => new Response('no debería'));
  for (const ruta of ['/', '/intervenciones', '/apix', '/api']) {
    const r = await worker.fetch(new Request(`${FRONT}${ruta}`), ENV);
    assert.strictEqual(r.status, 404, ruta);
  }
  assert.strictEqual(api.pedidos.length, 0);
});
