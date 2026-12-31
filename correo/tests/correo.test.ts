import { test } from 'node:test';
import assert from 'node:assert';
import worker, { type Env, type MensajeEntrante } from '../src/index.ts';
import { bloqueImportacion, armarRespuesta } from '../src/respuesta.ts';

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
  sin_intervencion: 0, asignados: 5, por_revisar: 0, al_stock: 0, total: 237500, errores: [], advertencias: [],
  por_intervencion: [{ intervencion: { id: 29607, maquina: { codigo: 'PRUEBA-01', nombre: 'prueba' } }, importe: 237500 }],
  comprobantes_distintos: [], ...o,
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
  const contestados: Parameters<MensajeEntrante['reply']>[0][] = [];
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
const PIE = 'Este mail es automático: no lo respondas, porque nadie lo lee. Si algo no coincide, avisale a mantenimiento.';
const NADA_MAS = 'No tenés que hacer nada más.';
const CORREGIR = 'en el sistema contable y volvé a mandar el archivo. Lo que ya entró no se repite.';
const parrafos = (...p: string[]) => p.join('\n\n');
/** La fila de `resultado()`. */
const FILA = '- N.º 29607, PRUEBA-01 prueba: $237.500';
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
    assert.strictEqual(r.contestados.length, 1, caso);
    const { html, ...contestado } = r.contestados[0];
    assert.deepStrictEqual(contestado, {
      from: { name: 'Sistema de Mantenimiento', email: CASILLA },
      subject: 'Re: Costos de la semana',
      text: parrafos('Los costos se cargaron bien.', `Archivo: ${parte.nombre}\n4 comprobantes nuevos por $237.500`, FILA, NADA_MAS, PIE),
    }, caso);
    assert.ok(html.startsWith('<p><strong>Los costos se cargaron bien.</strong></p>'), html);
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
    parrafos(
      'Los costos se cargaron bien.',
      `Archivo: ${N}\n4 comprobantes nuevos por $237.500\n1 comprobante ya estaba cargado`,
      `${FILA}\n2 renglones los va a revisar mantenimiento.`,
      NADA_MAS,
      PIE
    )
  );
  assert.strictEqual(
    await contesta(ok({
      nuevos: 1, total: -8500.5, repetidos: 3, distintos: 1, por_revisar: 1,
      por_intervencion: [], comprobantes_distintos: ['la factura A 0003-00001542'],
    })),
    parrafos(
      'Los costos se cargaron bien.',
      `Archivo: ${N}\n1 comprobante nuevo por -$8.500,50\n3 comprobantes ya estaban cargados`,
      'La factura A 0003-00001542 ya estaba cargada con otros datos y no se cambió.\n1 renglón lo va a revisar mantenimiento.',
      'Avisale a mantenimiento.',
      PIE
    )
  );
  assert.strictEqual(
    await contesta(ok({ nuevos: 0, repetidos: 4, total: 0, por_intervencion: [] })),
    parrafos('Este archivo ya estaba cargado: no se cambió nada.', `Archivo: ${N}`, NADA_MAS, PIE)
  );

  // Con errores
  assert.strictEqual(
    await contesta(ok({ estado: 'CON_ERRORES', con_error: 2, errores: ['Línea 3: la fecha no es válida', 'Línea 5: falta el número'] })),
    parrafos(
      'Se cargó una parte: hay 2 comprobantes para corregir.',
      `Archivo: ${N}\n4 comprobantes nuevos por $237.500`,
      FILA,
      '- Línea 3: la fecha no es válida\n- Línea 5: falta el número',
      `Corregilos ${CORREGIR}`,
      PIE
    )
  );
  assert.ok(
    (await contesta(ok({ estado: 'CON_ERRORES', con_error: 1, errores: ['Línea 3: la fecha no es válida'] }))).endsWith(
      parrafos('', '- Línea 3: la fecha no es válida', `Corregilo ${CORREGIR}`, PIE)
    )
  );
  const muchos = await contesta(ok({ estado: 'CON_ERRORES', con_error: 30, errores: Array.from({ length: 30 }, (_, i) => `Línea ${i + 2}: mal`) }));
  assert.strictEqual(muchos.split('\n').filter((l) => l.startsWith('- Línea ')).length, 20, 'Las primeras 20');
  assert.ok(muchos.includes('Hay más errores'));

  // Rechazado
  assert.strictEqual(
    await contesta(ok({ estado: 'RECHAZADA', nuevos: 0, total: 0, errores: ['Falta la columna numero'], por_intervencion: [] })),
    parrafos(
      'No se pudo leer el archivo.',
      `Archivo: ${N}`,
      '- Falta la columna numero',
      'Volvé a exportarlo del sistema contable, sin abrirlo en Excel.',
      PIE
    )
  );
  // Muy grande
  assert.strictEqual(await contesta({ status: 413, cuerpo: { codigo: 'ARCHIVO_MUY_GRANDE' } }), parrafos(`${N}: el archivo pesa más de 1 MB y no se leyó.`, PIE));

  // Sin CSV, y con un Excel
  assert.strictEqual(await contesta(FALTA_ARCHIVO, [firma]), parrafos('El mail no traía ningún archivo .csv.', PIE));
  assert.strictEqual(
    await contesta(FALTA_ARCHIVO, [{ nombre: 'costos.XLSX', bytes: Buffer.from('PK') }]),
    parrafos('El mail no traía ningún archivo .csv. Mandá el archivo como lo genera el sistema contable, sin abrirlo ni guardarlo en Excel.', PIE)
  );
  // Apagado, con archivo y sin él
  assert.strictEqual(await contesta(APAGADO), parrafos('El sistema todavía no está recibiendo costos.', PIE));
  assert.strictEqual(await contesta(APAGADO, []), parrafos('El sistema todavía no está recibiendo costos.', PIE));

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
  const r = await recibir(armarMail({ partes: [csv('a.csv'), firma, csv('b.csv', otro)] }), [ok(), ok({ nuevos: 1, total: 100, por_intervencion: [] })]);
  assert.strictEqual(
    textoDe(r),
    parrafos(
      'Los costos se cargaron bien.', 'Archivo: a.csv\n4 comprobantes nuevos por $237.500', FILA,
      'Los costos se cargaron bien.', 'Archivo: b.csv\n1 comprobante nuevo por $100',
      NADA_MAS, PIE
    )
  );
  assert.deepStrictEqual(r.pedidos.map((p) => p.archivo?.nombre), ['a.csv', 'b.csv']);
  assert.ok(r.pedidos[1].archivo!.bytes.equals(otro));

  // Más de 5: los primeros 5, y lo dice
  const siete = await recibir(armarMail({ partes: Array.from({ length: 7 }, (_, i) => csv(`${i}.csv`)) }), Array.from({ length: 5 }, () => ok()));
  assert.strictEqual(siete.pedidos.length, 5);
  assert.ok(textoDe(siete).endsWith(parrafos('', 'Se leen hasta 5 archivos por mail: mandá los demás en otro.', PIE)));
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

test('CW-11: Cada caso, en HTML: lo mismo que en texto, sin links, imágenes ni scripts', async () => {
  const casos: [string, RespuestaApi, string, string | null, Parte[]?][] = [
    ['bien', ok(), 'Los costos se cargaron bien.', NADA_MAS],
    ['ya estaba', ok({ nuevos: 0, repetidos: 4, total: 0, por_intervencion: [] }), 'Este archivo ya estaba cargado: no se cambió nada.', NADA_MAS],
    ['con errores', ok({ estado: 'CON_ERRORES', con_error: 2, errores: ['Línea 3: mal', 'Línea 5: mal'] }), 'Se cargó una parte: hay 2 comprobantes para corregir.', `Corregilos ${CORREGIR}`],
    ['con errores y nada nuevo', ok({ estado: 'CON_ERRORES', nuevos: 0, con_error: 1, errores: ['Línea 3: mal'], por_intervencion: [] }), 'No se cargó ningún comprobante: hay 1 para corregir.', `Corregilo ${CORREGIR}`],
    ['rechazado', ok({ estado: 'RECHAZADA', nuevos: 0, total: 0, errores: ['Falta la columna numero'], por_intervencion: [] }), 'No se pudo leer el archivo.', 'Volvé a exportarlo del sistema contable, sin abrirlo en Excel.'],
    ['por revisar', ok({ por_revisar: 1 }), 'Los costos se cargaron bien.', NADA_MAS],
    ['con otros datos', ok({ nuevos: 0, distintos: 1, total: 0, por_intervencion: [], comprobantes_distintos: ['el remito interno 0000-00000215'] }), 'No se cargó nada nuevo.', 'Avisale a mantenimiento.'],
    ['muy grande', { status: 413 }, 'costos-20261228-1030.csv: el archivo pesa más de 1 MB y no se leyó.', null],
    ['sin CSV', FALTA_ARCHIVO, 'El mail no traía ningún archivo .csv.', null, []],
    ['apagado', APAGADO, 'El sistema todavía no está recibiendo costos.', null],
  ];
  const plano = (html: string) => html.replace(/<li>/g, '- ').replace(/<[^>]+>/g, '\n').replace(/\n+/g, '\n').trim();
  for (const [caso, respuesta, primera, cierre, partes] of casos) {
    const r = await recibir(armarMail({ partes }), [respuesta]);
    const texto = textoDe(r);
    const { html, from } = r.contestados[0];
    assert.deepStrictEqual(from, { name: 'Sistema de Mantenimiento', email: CASILLA }, caso);
    assert.strictEqual(texto.split('\n')[0], primera, caso);
    assert.ok(html.startsWith(`<p><strong>${primera}</strong></p>`), `${caso}: ${html}`);
    const final = texto.split('\n\n').slice(-2);
    assert.strictEqual(final[1], PIE, caso);
    if (cierre) {
      assert.strictEqual(final[0], cierre, caso);
      assert.ok(html.includes(`<p>${cierre}</p>`), caso);
    } else {
      assert.strictEqual(final[0], primera, `${caso}: sin cierre`);
    }
    // Cada línea del texto está en el HTML; la tabla parte la suya en dos celdas
    const enHtml = plano(html);
    for (const linea of texto.split('\n').filter(Boolean)) {
      for (const trozo of linea.startsWith('- N.º') ? linea.slice(2).split(': ') : [linea]) assert.ok(enHtml.includes(trozo), `${caso}: falta "${trozo}" en ${html}`);
    }
    assert.ok(!/<(a|img|script|link|iframe)\b|href|src=|http/i.test(html), `${caso}: ${html}`);
  }
  const distinto = await recibir(armarMail(), [casos[6][1]]);
  assert.ok(textoDe(distinto).includes('El remito interno 0000-00000215 ya estaba cargado con otros datos y no se cambió.'));
});

test('CW-12: Lo que viene del mail o del archivo sale escapado', async () => {
  const malo = '<script>alert(1)</script>';
  const r = await recibir(armarMail({ partes: [csv(`${malo}.csv`)] }), [
    ok({
      estado: 'CON_ERRORES', con_error: 1, distintos: 1,
      errores: [`Línea 3, fecha: «${malo}» & "otra" no es una fecha`],
      por_intervencion: [{ intervencion: { id: 5, maquina: { codigo: malo, nombre: "<img src=x onerror='x'>" } }, importe: 1 }],
      comprobantes_distintos: [`la factura ${malo}`],
    }),
  ]);
  textoDe(r);
  const { html } = r.contestados[0];
  assert.ok(!/<script|<img/i.test(html), html);
  assert.strictEqual(html.split('&lt;script&gt;alert(1)&lt;/script&gt;').length - 1, 4, 'El archivo, el error, la máquina y el comprobante');
  assert.ok(html.includes('&lt;img src=x onerror=&#039;x&#039;&gt;') && html.includes('&amp; &quot;otra&quot;'), html);
  // Un salto de línea no agrega líneas al texto
  const { texto } = armarRespuesta([bloqueImportacion('a\r\nNo tenés.csv', resultado({ errores: ['x\ny'] }) as any)]);
  assert.ok(texto.includes('Archivo: a No tenés.csv') && texto.includes('- x y'), texto);
});

test('CW-13: A qué intervención fue cada costo: hasta 10, y el stock en su fila', () => {
  const fila = (id: number) => ({ intervencion: { id, maquina: { codigo: id % 2 ? null : `M-${id}`, nombre: 'Máquina' } }, importe: id });
  const con = (n: number) =>
    armarRespuesta([bloqueImportacion('a.csv', resultado({ por_intervencion: [...Array.from({ length: n }, (_, i) => fila(i + 1)), { intervencion: null, importe: 50 }] }) as any)]);
  const diez = con(10);
  assert.ok(diez.texto.includes('- N.º 9, Máquina: $9\n- N.º 10, M-10 Máquina: $10\n- Para stock: $50'), diez.texto);
  assert.ok(!diez.texto.includes('intervenciones más'));
  for (const { texto, html } of [con(14)]) {
    assert.ok(texto.includes('- N.º 10, M-10 Máquina: $10\n- Para stock: $50\ny 4 intervenciones más'), texto);
    assert.ok(!texto.includes('N.º 11'));
    assert.strictEqual(html.split('<tr>').length - 1, 1 + 10 + 1, 'El encabezado, diez y el stock');
  }
  assert.ok(con(11).texto.includes('y 1 intervención más'));
  // Una API que todavía no los manda
  const vieja = resultado({ distintos: 2 }) as any;
  delete vieja.por_intervencion;
  delete vieja.comprobantes_distintos;
  assert.ok(armarRespuesta([bloqueImportacion('a.csv', vieja)]).texto.includes('2 comprobantes ya estaban cargados con otros datos y no se cambiaron.'));
});

test('CW-14: Con varios archivos, un solo cierre: el del caso más grave', async () => {
  const bien = ok();
  const distintos = ok({ distintos: 1, comprobantes_distintos: ['la factura A 0003-00000001'] });
  const errores = ok({ estado: 'CON_ERRORES', con_error: 1, errores: ['Línea 2: mal'] });
  const rechazado = ok({ estado: 'RECHAZADA', nuevos: 0, total: 0, errores: ['Vacío'], por_intervencion: [] });
  const cierreDe = async (...respuestas: RespuestaApi[]) =>
    textoDe(await recibir(armarMail({ partes: respuestas.map((_, i) => csv(`${i}.csv`)) }), respuestas)).split('\n\n').at(-2);
  assert.strictEqual(await cierreDe(bien, bien), NADA_MAS);
  assert.strictEqual(await cierreDe(distintos, bien), 'Avisale a mantenimiento.');
  assert.strictEqual(await cierreDe(bien, errores, distintos), `Corregilo ${CORREGIR}`);
  assert.strictEqual(await cierreDe(errores, errores), `Corregilos ${CORREGIR}`);
  assert.strictEqual(await cierreDe(rechazado, errores, bien), 'Volvé a exportarlo del sistema contable, sin abrirlo en Excel.');
  assert.strictEqual(await cierreDe(bien, { status: 413 }), '1.csv: el archivo pesa más de 1 MB y no se leyó.', 'No dice que no hay nada más que hacer');
});
