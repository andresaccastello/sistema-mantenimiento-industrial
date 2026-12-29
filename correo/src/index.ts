/**
 * CO2b (D-049): el Worker que recibe por mail los costos del sistema contable. Lo llama Email Routing.
 * Controla que el mail sea auténtico, saca los .csv y se los pasa a la API, que decide si quien lo
 * manda está autorizado y los importa. Después contesta con el resultado.
 *
 * - Lo definitivo se rechaza (`setReject`), sin decir por qué.
 * - Un fallo pasajero sale como error: el servidor de quien lo mandó lo vuelve a intentar.
 * - Los registros nunca llevan el contenido, los importes ni el secreto (2.7).
 */
import PostalMime, { type Email } from 'postal-mime';
import { esAutomatico, remitenteAutentico } from './autenticidad.ts';
import {
  CIRCUITO_APAGADO,
  DEMASIADOS,
  ES_UN_EXCEL,
  SIN_CSV,
  armarRespuesta,
  bloqueImportacion,
  bloqueMuyGrande,
  bloqueSimple,
  type Bloque,
  type Respuesta,
  type ResultadoImportacion,
} from './respuesta.ts';

export interface Env {
  /** La dirección de la API, sin `/` al final. No es un secreto. */
  API_ORIGEN: string;
  /** El mismo que tiene la API. Se carga en el panel de Cloudflare. */
  ENTRADA_COSTOS_SECRETO: string;
}

/** De `ForwardableEmailMessage`, lo que se usa. */
export interface MensajeEntrante {
  /** Las direcciones del sobre. */
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  setReject(motivo: string): void;
  reply(respuesta: { from: { name: string; email: string }; subject: string; text: string; html: string }): Promise<unknown>;
}

const MAXIMO_MAIL = 3 * 1024 * 1024;
const MAXIMO_ARCHIVOS = 5;
const ESPERA_MS = 30_000;
/** El mismo que acepta la API. */
const MAXIMO_MESSAGE_ID = 998;

/** CO4, 4.1: el nombre de quien contesta. */
const NOMBRE = 'Sistema de Mantenimiento';

const NO_SE_ACEPTA = 'Este mail no se puede recibir en esta dirección.';

interface Csv {
  nombre: string;
  bytes: ArrayBuffer;
}

const registrar = (evento: string, datos: Record<string, string | number | null> = {}) =>
  console.log(JSON.stringify({ evento, ...datos }));

const terminaEn = (nombre: string | null | undefined, extension: RegExp) => extension.test((nombre ?? '').trim());
const ES_CSV = /\.csv$/i;
const ES_EXCEL = /\.(xls|xlsx|xlsm|xlsb|ods)$/i;

/** 4.5: un .csv declarado como texto y sin `attachment` también es un adjunto, y no parte del mensaje. */
class LectorMail extends PostalMime {
  isInlineTextNode(parte: any): boolean {
    const nombre = parte.contentDisposition?.parsed?.params?.filename || parte.contentType?.parsed?.params?.name;
    if (terminaEn(nombre, ES_CSV)) return false;
    return (PostalMime.prototype as any).isInlineTextNode.call(this, parte);
  }
}

type RespuestaApi =
  | { tipo: 'IMPORTADO'; resultado: ResultadoImportacion }
  | { tipo: 'NO_AUTORIZADO' | 'APAGADO' | 'MUY_GRANDE' | 'SIN_ARCHIVO' };

/**
 * Un archivo a la API. Sin archivo, solo pregunta si el remitente está autorizado: así, a quien no lo
 * está tampoco se le contesta que faltó el adjunto (2.3).
 */
async function mandarALaApi(env: Env, remitente: string, messageId: string, csv: Csv | null): Promise<RespuestaApi> {
  if (!env.API_ORIGEN || !env.ENTRADA_COSTOS_SECRETO) throw new Error('Falta configurar API_ORIGEN o ENTRADA_COSTOS_SECRETO');
  const cuerpo = new FormData();
  cuerpo.append('remitente', remitente);
  cuerpo.append('message_id', messageId);
  // 4.5: los bytes tal cual, sin convertir la codificación
  if (csv) cuerpo.append('archivo', new Blob([csv.bytes], { type: 'application/octet-stream' }), csv.nombre);

  let respuesta: Response;
  try {
    respuesta = await fetch(new URL('/api/costos-recibidos/entrada', env.API_ORIGEN), {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.ENTRADA_COSTOS_SECRETO}` },
      body: cuerpo,
      // Con una redirección, el secreto iría a otro lado
      redirect: 'manual',
      signal: AbortSignal.timeout(ESPERA_MS),
    });
  } catch {
    throw new Error('No se pudo conectar con la API');
  }
  if (respuesta.status === 201) return { tipo: 'IMPORTADO', resultado: (await respuesta.json()) as ResultadoImportacion };
  const { codigo, campo } = (await respuesta.json().catch(() => ({}))) as { codigo?: string; campo?: string };
  if (respuesta.status === 403 && codigo === 'REMITENTE_NO_AUTORIZADO') return { tipo: 'NO_AUTORIZADO' };
  if (respuesta.status === 409 && codigo === 'COMPRAS_NO_CONFIGURADO') return { tipo: 'APAGADO' };
  if (respuesta.status === 413) return { tipo: 'MUY_GRANDE' };
  if (respuesta.status === 422 && campo === 'archivo' && !csv) return { tipo: 'SIN_ARCHIVO' };
  // 2.4: también un secreto mal cargado (401). Es de configuración: se arregla y el mail entra
  throw new Error(`La API respondió ${respuesta.status}`);
}

/** La respuesta para quien lo mandó, o nula si no está autorizado. */
async function procesar(mail: Email, env: Env, remitente: string): Promise<Respuesta | null> {
  const messageId = (mail.messageId ?? '').slice(0, MAXIMO_MESSAGE_ID);
  const todos: Csv[] = mail.attachments
    .filter((a) => terminaEn(a.filename, ES_CSV))
    .map((a) => ({ nombre: a.filename!.trim(), bytes: a.content as ArrayBuffer }));

  if (todos.length === 0) {
    const r = await mandarALaApi(env, remitente, messageId, null);
    registrar('sin_csv', { respuesta: r.tipo });
    if (r.tipo === 'NO_AUTORIZADO') return null;
    if (r.tipo === 'APAGADO') return armarRespuesta([bloqueSimple(CIRCUITO_APAGADO)]);
    const conExcel = mail.attachments.some((a) => terminaEn(a.filename, ES_EXCEL));
    return armarRespuesta([bloqueSimple(conExcel ? `${SIN_CSV} ${ES_UN_EXCEL}` : SIN_CSV)]);
  }

  const bloques: Bloque[] = [];
  for (const csv of todos.slice(0, MAXIMO_ARCHIVOS)) {
    const r = await mandarALaApi(env, remitente, messageId, csv);
    if (r.tipo === 'IMPORTADO') {
      registrar('importado', { importacion: r.resultado.id, estado: r.resultado.estado });
      bloques.push(bloqueImportacion(csv.nombre, r.resultado));
      continue;
    }
    registrar('no_importado', { respuesta: r.tipo });
    if (r.tipo === 'NO_AUTORIZADO') return null;
    if (r.tipo === 'APAGADO') return armarRespuesta([bloqueSimple(CIRCUITO_APAGADO)]);
    bloques.push(bloqueMuyGrande(csv.nombre));
  }
  if (todos.length > MAXIMO_ARCHIVOS) bloques.push(bloqueSimple(DEMASIADOS));
  return armarRespuesta(bloques);
}

/** "Re: " y el asunto, en una línea. Con otro asunto, la respuesta puede quedar fuera del hilo (CO4, 4.2). */
function asuntoRespuesta(asunto: string | undefined): string {
  const limpio = (asunto ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (limpio === '') return 'Costos recibidos';
  return /^re:/i.test(limpio) ? limpio : `Re: ${limpio}`;
}

export default {
  async email(mensaje: MensajeEntrante, env: Env): Promise<void> {
    const rechazar = (motivo: string) => {
      registrar('rechazado', { motivo });
      mensaje.setReject(NO_SE_ACEPTA);
    };

    // 4.4: antes de leer nada
    if (mensaje.rawSize > MAXIMO_MAIL) return rechazar('muy_grande');

    // Una sola lectura de `raw`
    const crudo = await new Response(mensaje.raw).arrayBuffer();
    let mail: Email;
    try {
      mail = await new LectorMail().parse(crudo);
    } catch {
      return rechazar('ilegible');
    }

    const remitente = remitenteAutentico(mail.headers);
    // El segundo control: el lector tiene que entender la misma dirección
    if (remitente === null || mail.from?.address?.toLowerCase() !== remitente) return rechazar('no_autentico');

    const respuesta = await procesar(mail, env, remitente);
    if (respuesta === null) return rechazar('no_autorizado');

    // 2.6, y a otra dirección que la del `From` no se le cuenta nada
    if (esAutomatico(mail.headers)) return registrar('sin_respuesta', { motivo: 'automatico' });
    if (mensaje.from.trim().toLowerCase() !== remitente) return registrar('sin_respuesta', { motivo: 'otro_sobre' });

    try {
      await mensaje.reply({
        from: { name: NOMBRE, email: mensaje.to },
        subject: asuntoRespuesta(mail.subject),
        text: respuesta.texto,
        html: respuesta.html,
      });
      registrar('respondido');
    } catch (error) {
      // La importación ya está hecha: que falte la respuesta no la deshace ni la repite
      registrar('respuesta_fallida', { error: String((error as Error)?.message ?? error).slice(0, 200) });
    }
  },
};
