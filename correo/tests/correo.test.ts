import { test } from 'node:test';
import assert from 'node:assert';
import worker, { type Env, type MensajeEntrante } from '../src/index.ts';

/** Los mails se arman a mano y la API es un fetch de mentira: nada sale a la red. */

const SECRETO = 'secreto-de-prueba-de-mas-de-32-caracteres';
const ENV: Env = { API_ORIGEN: 'https://api.ejemplo.test', ENTRADA_COSTOS_SECRETO: SECRETO };
const REMITENTE = 'administracion@ejemplo.com';
const CASILLA = 'costos@sistema.test';
const PASA = 'mx.cloudflare.net; dkim=pass header.d=ejemplo.com header.s=s1 header.b=abc; dmarc=pass header.from=ejemplo.com policy.dmarc=none; spf=pass smtp.mailfrom=administracion@ejemplo.com';

/** "Rulemán" en Windows-1252: la á es un solo byte, 0xE1. */
const CSV_1252 = Buffer.from('tipo;letra;descripcion;costo_total\r\nFC;A;Rulem\xe1n 6204 \x80;34000,00\r\n', 'latin1');

interface Parte {
  nombre?: string;
  tipo?: string;
  /** Nulo: sin Content-Disposition. */
  disposicion?: string | null;
  bytes: Buffer;
  codificacion?: 'base64' | '8bit';
}
const csv = (nombre = 'costos-20261228-1030.csv', bytes = CSV_1252): Parte => ({ nombre, bytes, tipo: 'text/csv' });
const firma: Parte = { nombre: 'firma.png', tipo: 'image/png', disposicion: 'inline', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]) };

interface Opciones {
  /** Los Authentication-Results, de arriba para abajo. */
  resultados?: string[];
  /** Los encabezados From; por omisión, uno con el remitente. */
  from?: string[];
  otros?: string[];
  messageId?: string | null;
  asunto?: string;
  partes?: Parte[];
}

function armarMail(o: Opciones = {}): Buffer {
  const lineas = [
    'Received: from mail.ejemplo.com by cloudflare-email.net',
    ...(o.resultados ?? [PASA]).map((r) => `Authentication-Results: ${r}`),
    ...(o.from ?? [`Administración Ejemplo <${REMITENTE}>`]).map((f) => `From: ${f}`),
    `To: ${CASILLA}`,
    `Subject: ${o.asunto ?? 'Costos de la semana'}`,
    ...(o.messageId === null ? [] : [`Message-ID: ${o.messageId ?? '<abc123@ejemplo.com>'}`]),
    ...(o.otros ?? []),
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="LIMITE"',
  ];
  const trozos: Buffer[] = [
    Buffer.from(`${lineas.join('\r\n')}\r\n\r\n--LIMITE\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nVan los costos.\r\n`),
  ];
  for (const p of o.partes ?? [csv()]) {
    const enc = p.codificacion ?? 'base64';
    trozos.push(
      Buffer.from(
        [
          '--LIMITE',
          `Content-Type: ${p.tipo ?? 'application/octet-stream'}${p.nombre ? `; name="${p.nombre}"` : ''}`,
          ...(p.disposicion === null ? [] : [`Content-Disposition: ${p.disposicion ?? 'attachment'}${p.nombre ? `; filename="${p.nombre}"` : ''}`]),
          `Content-Transfer-Encoding: ${enc}`,
          '',
          '',
        ].join('\r\n')
      ),
      enc === 'base64' ? Buffer.from(p.bytes.toString('base64').replace(/.{76}/g, '$&\r\n')) : p.bytes,
      Buffer.from('\r\n')
    );
  }
  trozos.push(Buffer.from('--LIMITE--\r\n'));
  return Buffer.concat(trozos);
}

interface PedidoApi {
  url: string;
  autorizacion: string | null;
  redirect: string | undefined;
  remitente: string;
  messageId: string;
  archivo: { nombre: string; bytes: Buffer } | null;
}
type RespuestaApi = { status: number; cuerpo?: unknown } | 'corte';

const resultado = (o: Record<string, unknown> = {}) => ({
  id: 7, simulada: false, estado: 'IMPORTADA', nuevos: 4, repetidos: 0, distintos: 0, con_error: 0, renglones: 5,
  sin_intervencion: 0, asignados: 5, por_revisar: 0, al_stock: 0, total: 237500, errores: [], advertencias: [], ...o,
});
const ok = (o: Record<string, unknown> = {}): RespuestaApi => ({ status: 201, cuerpo: resultado(o) });
const NO_AUTORIZADO: RespuestaApi = { status: 403, cuerpo: { error: 'x', codigo: 'REMITENTE_NO_AUTORIZADO' } };
const APAGADO: RespuestaApi = { status: 409, cuerpo: { error: 'x', codigo: 'COMPRAS_NO_CONFIGURADO' } };
const FALTA_ARCHIVO: RespuestaApi = { status: 422, cuerpo: { error: 'x', codigo: 'DATOS_INVALIDOS', campo: 'archivo' } };

/** Pasa un mail por el Worker, con lo que contesta la API en cada pedido. */
async function recibir(
  crudo: Buffer,
  respuestas: RespuestaApi[] = [ok()],
  o: { sobre?: string; rawSize?: number; fallaRespuesta?: boolean; env?: Env } = {}
) {
  const pedidos: PedidoApi[] = [];
  const rechazos: string[] = [];
  const contestados: { from: string; subject: string; text: string }[] = [];
  const registros: string[] = [];
  let lecturas = 0;

  const fetchReal = globalThis.fetch;
  const consola = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  globalThis.fetch = (async (url: string | URL, init: RequestInit) => {
    const cuerpo = init.body as FormData;
    const archivo = cuerpo.get('archivo') as File | null;
    pedidos.push({
      url: String(url),
      autorizacion: new Headers(init.headers).get('Authorization'),
      redirect: init.redirect,
      remitente: String(cuerpo.get('remitente')),
      messageId: String(cuerpo.get('message_id')),
      archivo: archivo ? { nombre: archivo.name, bytes: Buffer.from(await archivo.arrayBuffer()) } : null,
    });
    const r = respuestas[pedidos.length - 1];
    assert.ok(r, `Un pedido de más a la API (${pedidos.length})`);
    if (r === 'corte') throw new TypeError('fetch failed');
    return r.cuerpo === undefined ? new Response('no es JSON', { status: r.status }) : Response.json(r.cuerpo, { status: r.status });
  }) as typeof fetch;
  for (const k of ['log', 'error', 'warn', 'info'] as const) console[k] = (...a: unknown[]) => void registros.push(a.map(String).join(' '));

  const mensaje: MensajeEntrante = {
    from: o.sobre ?? REMITENTE,
    to: CASILLA,
    rawSize: o.rawSize ?? crudo.length,
    get raw() {
      lecturas++;
      return new Blob([new Uint8Array(crudo)]).stream() as ReadableStream<Uint8Array>;
    },
    setReject: (motivo) => void rechazos.push(motivo),
    reply: async (r) => {
      if (o.fallaRespuesta) throw new Error('could not send reply');
      contestados.push(r);
    },
  };
  let error: Error | null = null;
  try {
    await worker.email(mensaje, o.env ?? ENV);
  } catch (e) {
    error = e as Error;
  } finally {
    globalThis.fetch = fetchReal;
    Object.assign(console, consola);
  }
  return { pedidos, rechazos, contestados, registros, lecturas, error };
}

const GENERAL = 'Este mail no se puede recibir en esta dirección.';
type Resultado = Awaited<ReturnType<typeof recibir>>;
function rechazadoSinApi(r: Resultado, caso: string) {
  assert.strictEqual(r.error, null, caso);
  assert.deepStrictEqual(r.rechazos, [GENERAL], caso);
  assert.strictEqual(r.pedidos.length, 0, `${caso}: sin llamar a la API`);
  assert.strictEqual(r.contestados.length, 0, `${caso}: sin respuesta`);
}
const textoDe = (r: Resultado) => {
  assert.strictEqual(r.error, null, String(r.error));
  assert.deepStrictEqual(r.rechazos, []);
  assert.strictEqual(r.contestados.length, 1, 'Una sola respuesta');
  return r.contestados[0].text;
};

test('CW-01: Un mail correcto llama una vez a la API, con los bytes exactos del CSV en Windows-1252', async () => {
  const casos: [string, Parte][] = [
    ['base64', csv()],
    ['8bit', { ...csv(), codificacion: '8bit' }],
    ['en mayúsculas y con otro tipo', { ...csv('COSTOS.CSV'), tipo: 'application/vnd.ms-excel' }],
    ['declarado como texto, sin ser adjunto', { ...csv(), tipo: 'text/plain', disposicion: 'inline' }],
    ['declarado como texto, sin disposición', { ...csv(), tipo: 'text/plain', disposicion: null }],
  ];
  for (const [caso, parte] of casos) {
    const r = await recibir(armarMail({ partes: [parte] }));
    assert.strictEqual(r.error, null, `${caso}: ${r.error}`);
    assert.strictEqual(r.pedidos.length, 1, caso);
    const [p] = r.pedidos;
    assert.strictEqual(p.url, 'https://api.ejemplo.test/api/costos-recibidos/entrada');
    assert.strictEqual(p.autorizacion, `Bearer ${SECRETO}`);
    assert.strictEqual(p.redirect, 'manual');
    assert.deepStrictEqual([p.remitente, p.messageId, p.archivo?.nombre], [REMITENTE, '<abc123@ejemplo.com>', parte.nombre], caso);
    assert.ok(p.archivo!.bytes.equals(CSV_1252), `${caso}: los bytes, tal cual`);
    assert.strictEqual(r.lecturas, 1, 'raw se lee una sola vez');
    assert.deepStrictEqual(r.rechazos, []);
    assert.deepStrictEqual(r.contestados, [
      { from: CASILLA, subject: 'Re: Costos de la semana', text: `Se leyó ${parte.nombre}: 4 comprobantes nuevos por $237.500.` },
    ], caso);
  }
});

test('CW-02: Sin un dmarc=pass de Cloudflare en el primer encabezado: rechazado, sin llamar a la API', async () => {
  const falla = PASA.replace('dmarc=pass', 'dmarc=fail');
  const casos: [string, string[]][] = [
    ['dmarc=fail', [falla]],
    ['dmarc=none', [PASA.replace('dmarc=pass', 'dmarc=none')]],
    ['sin dmarc', ['mx.cloudflare.net; spf=pass smtp.mailfrom=a@ejemplo.com']],
    ['sin el encabezado', []],
    ['con otro identificador', [PASA.replace('mx.cloudflare.net', 'mx.ejemplo.com')]],
    ['un identificador parecido', [PASA.replace('mx.cloudflare.net', 'mx.cloudflare.net.ejemplo.com')]],
    ['uno falso más abajo que dice pass', [falla, PASA]],
    ['otro identificador arriba y uno falso abajo', ['mx.ejemplo.com; dmarc=pass', PASA]],
    ['pass adentro de un comentario', ['mx.cloudflare.net; spf=pass (dominio de x; dmarc=pass header.from=ejemplo.com); dmarc=fail']],
    ['pass adentro de comillas', ['mx.cloudflare.net; spf=pass smtp.mailfrom="x; dmarc=pass header.from=ejemplo.com"@otro.com']],
    ['dos resultados de dmarc', ['mx.cloudflare.net; dmarc=pass header.from=ejemplo.com; dmarc=fail header.from=ejemplo.com']],
    ['comillas sin cerrar', [`${PASA}; x="`]],
    ['vacío', ['']],
  ];
  for (const [caso, resultados] of casos) rechazadoSinApi(await recibir(armarMail({ resultados })), caso);

  // Los que sí: con comentarios, en mayúsculas o cortado en varias líneas
  for (const bueno of [
    'mx.cloudflare.net; dmarc=pass (p=none sp=none; dis=none) header.from=EJEMPLO.COM',
    'mx.cloudflare.net;\r\n\tspf=pass smtp.mailfrom=a@ejemplo.com;\r\n\tdmarc=pass\r\n\t header.from=ejemplo.com',
  ]) {
    assert.strictEqual((await recibir(armarMail({ resultados: [bueno] }))).pedidos.length, 1, bueno);
  }
});

test('CW-03: 403: rechazado con un texto general y sin respuesta, con archivo o sin él', async () => {
  for (const partes of [[csv()], [], [firma]]) {
    const r = await recibir(armarMail({ partes }), [NO_AUTORIZADO]);
    assert.strictEqual(r.error, null);
    assert.deepStrictEqual(r.rechazos, [GENERAL]);
    assert.strictEqual(r.pedidos.length, 1);
    assert.strictEqual(r.contestados.length, 0);
  }
});

test('CW-04: 5xx y corte de red: sale el error, sin setReject', async () => {
  const casos: [string, RespuestaApi][] = [
    ['500', { status: 500, cuerpo: { codigo: 'ERROR_INTERNO' } }],
    ['502 sin JSON', { status: 502 }],
    ['503', { status: 503, cuerpo: { codigo: 'ENTRADA_NO_CONFIGURADA' } }],
    ['corte', 'corte'],
    ['401: el secreto mal cargado', { status: 401, cuerpo: { codigo: 'NO_AUTORIZADO' } }],
    ['403 de otra cosa', { status: 403 }],
    ['302', { status: 302 }],
    ['422', { status: 422, cuerpo: { codigo: 'DATOS_INVALIDOS', campo: 'archivo' } }],
  ];
  for (const [caso, respuesta] of casos) {
    const r = await recibir(armarMail(), [respuesta]);
    assert.ok(r.error, `${caso}: sale el error`);
    assert.ok(!r.error.message.includes(SECRETO), caso);
    assert.deepStrictEqual([r.rechazos, r.contestados], [[], []], caso);
  }
  // El segundo archivo falla: también sale el error, y al reintentar el primero ya está
  const dos = await recibir(armarMail({ partes: [csv('a.csv'), csv('b.csv')] }), [ok(), 'corte']);
  assert.ok(dos.error);
  assert.deepStrictEqual([dos.rechazos, dos.contestados], [[], []]);
  // Sin el secreto cargado en el panel
  const sinSecreto = await recibir(armarMail(), [], { env: { ...ENV, ENTRADA_COSTOS_SECRETO: '' } });
  assert.ok(sinSecreto.error);
  assert.deepStrictEqual(sinSecreto.rechazos, []);
});

test('CW-05: Cada respuesta, con su texto', async () => {
  const N = 'costos-20261228-1030.csv';
  const contesta = async (respuesta: RespuestaApi, partes?: Parte[]) => textoDe(await recibir(armarMail({ partes }), [respuesta]));

  // Bien
  assert.strictEqual(
    await contesta(ok({ repetidos: 1, por_revisar: 2 })),
    `Se leyó ${N}: 4 comprobantes nuevos por $237.500. 1 ya estaba. 2 renglones quedaron por revisar por mantenimiento.`
  );
  assert.strictEqual(
    await contesta(ok({ nuevos: 1, total: -8500.5, repetidos: 3, distintos: 1, por_revisar: 1 })),
    `Se leyó ${N}: 1 comprobante nuevo por -$8.500,50. 3 ya estaban. 1 ya estaba con otros datos y no se cambió. 1 renglón quedó por revisar por mantenimiento.`
  );
  assert.strictEqual(await contesta(ok({ nuevos: 0, repetidos: 4, total: 0 })), `Se leyó ${N}. No había nada nuevo: 4 ya estaban.`);

  // Con errores
  assert.strictEqual(
    await contesta(ok({ estado: 'CON_ERRORES', con_error: 2, errores: ['Línea 3: la fecha no es válida', 'Línea 5: falta el número'] })),
    [
      `Se leyó ${N}: 4 comprobantes nuevos por $237.500.`,
      'No se pudieron leer 2 comprobantes:',
      '- Línea 3: la fecha no es válida',
      '- Línea 5: falta el número',
      'Corregilos y volvé a mandar el archivo: lo que ya entró no se repite.',
    ].join('\n')
  );
  assert.ok(
    (await contesta(ok({ estado: 'CON_ERRORES', con_error: 1, errores: ['Línea 3: la fecha no es válida'] }))).endsWith(
      'No se pudo leer 1 comprobante:\n- Línea 3: la fecha no es válida\nCorregilo y volvé a mandar el archivo: lo que ya entró no se repite.'
    )
  );
  const muchos = await contesta(ok({ estado: 'CON_ERRORES', con_error: 30, errores: Array.from({ length: 30 }, (_, i) => `Línea ${i + 2}: mal`) }));
  assert.strictEqual(muchos.split('\n').filter((l) => l.startsWith('- ')).length, 20, 'Las primeras 20');
  assert.ok(muchos.includes('Hay más errores'));

  // Rechazado
  assert.strictEqual(
    await contesta(ok({ estado: 'RECHAZADA', nuevos: 0, total: 0, errores: ['Falta la columna numero'] })),
    `No se pudo leer ${N}:\n- Falta la columna numero`
  );
  // Muy grande
  assert.strictEqual(await contesta({ status: 413, cuerpo: { codigo: 'ARCHIVO_MUY_GRANDE' } }), `${N}: el archivo pesa más de 1 MB y no se leyó.`);

  // Sin CSV, y con un Excel
  assert.strictEqual(await contesta(FALTA_ARCHIVO, [firma]), 'El mail no traía ningún archivo .csv.');
  assert.strictEqual(
    await contesta(FALTA_ARCHIVO, [{ nombre: 'costos.XLSX', bytes: Buffer.from('PK') }]),
    'El mail no traía ningún archivo .csv. Mandá el archivo como lo genera el sistema contable, sin abrirlo ni guardarlo en Excel.'
  );
  // Apagado, con archivo y sin él
  assert.strictEqual(await contesta(APAGADO), 'El sistema todavía no está recibiendo costos.');
  assert.strictEqual(await contesta(APAGADO, []), 'El sistema todavía no está recibiendo costos.');

  // El asunto
  const asunto = async (a: string) => (await recibir(armarMail({ asunto: a }))).contestados[0].subject;
  assert.strictEqual(await asunto('RE: Costos'), 'RE: Costos');
  assert.strictEqual(await asunto(''), 'Costos recibidos');

  // Si no se puede mandar: se registra y nada más
  const falla = await recibir(armarMail(), [ok()], { fallaRespuesta: true });
  assert.deepStrictEqual([falla.error, falla.rechazos], [null, []]);
  assert.ok(falla.registros.some((l) => l.includes('respuesta_fallida')));
});

test('CW-06: Dos CSV y la imagen de una firma: dos importaciones y una sola respuesta', async () => {
  const otro = Buffer.from('otro;archivo\r\n');
  const r = await recibir(armarMail({ partes: [csv('a.csv'), firma, csv('b.csv', otro)] }), [ok(), ok({ nuevos: 1, total: 100 })]);
  assert.strictEqual(textoDe(r), 'Se leyó a.csv: 4 comprobantes nuevos por $237.500.\n\nSe leyó b.csv: 1 comprobante nuevo por $100.');
  assert.deepStrictEqual(r.pedidos.map((p) => p.archivo?.nombre), ['a.csv', 'b.csv']);
  assert.ok(r.pedidos[1].archivo!.bytes.equals(otro));

  // Más de 5: los primeros 5, y lo dice
  const siete = await recibir(armarMail({ partes: Array.from({ length: 7 }, (_, i) => csv(`${i}.csv`)) }), Array.from({ length: 5 }, () => ok()));
  assert.strictEqual(siete.pedidos.length, 5);
  assert.ok(textoDe(siete).endsWith('\n\nSe leen hasta 5 archivos por mail: mandá los demás en otro.'));
});

test('CW-07: Una respuesta automática no se contesta', async () => {
  const casos: [string, Opciones, string?][] = [
    ['Auto-Submitted: auto-replied', { otros: ['Auto-Submitted: auto-replied'] }],
    ['Auto-Submitted: auto-generated con un comentario', { otros: ['Auto-Submitted: auto-generated (vacaciones)'] }],
    ['Precedence: bulk', { otros: ['Precedence: bulk'] }],
    ['Precedence: list', { otros: ['Precedence: List'] }],
    ['Precedence: junk', { otros: ['Precedence: junk'] }],
    ['sin Message-ID', { messageId: null }],
    ['otra dirección en el sobre', {}, 'rebotes@ejemplo.com'],
    ['sobre vacío', {}, ''],
  ];
  for (const [caso, o, sobre] of casos) {
    const r = await recibir(armarMail(o), [ok()], { sobre });
    assert.strictEqual(r.error, null, caso);
    assert.strictEqual(r.pedidos.length, 1, `${caso}: el archivo entra igual`);
    assert.deepStrictEqual([r.rechazos, r.contestados], [[], []], caso);
  }
  const normal = await recibir(armarMail({ otros: ['Auto-Submitted: no'] }));
  assert.strictEqual(normal.contestados.length, 1, 'Auto-Submitted: no, se contesta');
});

test('CW-08: Nada de contenido, importes ni secretos en los registros', async () => {
  const corridas = [
    await recibir(armarMail(), [ok({ estado: 'CON_ERRORES', con_error: 1, errores: ['Línea 3: "Rulemán" no es un número'] })]),
    await recibir(armarMail(), [NO_AUTORIZADO]),
    await recibir(armarMail(), [{ status: 500, cuerpo: { error: 'Rulemán 34000,00' } }]),
    await recibir(armarMail(), ['corte']),
    await recibir(armarMail({ resultados: [] })),
    await recibir(armarMail({ partes: [] }), [FALTA_ARCHIVO]),
    await recibir(armarMail(), [ok()], { fallaRespuesta: true }),
  ];
  const todo = corridas.flatMap((r) => [...r.registros, r.error?.message ?? '']).join('\n');
  assert.ok(todo.includes('importado') && todo.includes('rechazado'), 'Algo se registra');
  for (const prohibido of [SECRETO, 'Rulem', '34000', '237500', '237.500', 'Van los costos']) {
    assert.ok(!todo.includes(prohibido), `En los registros aparece "${prohibido}":\n${todo}`);
  }
});

test('CW-09: Un mail de más de 3 MB: rechazado sin leerlo', async () => {
  const r = await recibir(armarMail(), [], { rawSize: 3 * 1024 * 1024 + 1 });
  rechazadoSinApi(r, 'más de 3 MB');
  assert.strictEqual(r.lecturas, 0, 'Sin leer raw');
  const justo = await recibir(armarMail(), [ok()], { rawSize: 3 * 1024 * 1024 });
  assert.strictEqual(justo.pedidos.length, 1, 'Con 3 MB justos entra');
});

test('CW-10: El From: un solo encabezado, con una sola dirección, y del dominio que controló DMARC', async () => {
  const casos: [string, string[]][] = [
    ['sin From', []],
    ['vacío', ['']],
    ['dos From', [REMITENTE, 'otro@ejemplo.com']],
    ['dos From iguales', [REMITENTE, REMITENTE]],
    ['dos direcciones', [`${REMITENTE}, otro@ejemplo.com`]],
    ['dos direcciones entre < >', [`<${REMITENTE}> <otro@ejemplo.com>`]],
    ['dos adentro de los mismos < >', [`<${REMITENTE}, otro@ejemplo.com>`]],
    ['un grupo', [`Equipo: ${REMITENTE};`]],
    ['una dirección en el nombre, sin comillas', [`otro@ejemplo.com <${REMITENTE}>`]],
    ['algo después de los < >', [`<${REMITENTE}> otro@ejemplo.com`]],
    ['sin arroba', ['administracion']],
    ['sin dominio', ['administracion@']],
    ['< > vacíos', ['Administración <>']],
    ['comillas sin cerrar', [`"Administración <${REMITENTE}>`]],
    ['la parte local entre comillas', ['"administracion"@ejemplo.com']],
    ['otro dominio que el de header.from', ['administracion@otro.com']],
    ['un subdominio', ['administracion@mail.ejemplo.com']],
  ];
  for (const [caso, from] of casos) rechazadoSinApi(await recibir(armarMail({ from })), caso);

  const buenos: [string, string][] = [
    ['sola', REMITENTE],
    ['entre < >', `<${REMITENTE}>`],
    ['con mayúsculas', 'Administracion@Ejemplo.COM'],
    ['un nombre entre comillas, con coma y arroba', `"Ejemplo, S.A. (otro@otro.com)" <${REMITENTE}>`],
    ['un nombre codificado', `=?UTF-8?Q?Administraci=C3=B3n?= <${REMITENTE}>`],
    ['con un comentario', `${REMITENTE} (Administración)`],
  ];
  for (const [caso, from] of buenos) {
    const r = await recibir(armarMail({ from: [from] }));
    assert.deepStrictEqual(r.pedidos.map((p) => p.remitente), [REMITENTE], caso);
  }

  // Sin header.from en el resultado, alcanza con dmarc=pass; con dos distintos, no
  const sin = await recibir(armarMail({ resultados: ['mx.cloudflare.net; dmarc=pass policy.dmarc=none'] }));
  assert.strictEqual(sin.pedidos.length, 1);
  rechazadoSinApi(
    await recibir(armarMail({ resultados: ['mx.cloudflare.net; dmarc=pass header.from=ejemplo.com header.from=otro.com'] })),
    'dos header.from'
  );
});
