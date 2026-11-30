import { AwsClient } from 'aws4fetch';

/**
 * Etapa MQ2, sección 1: el almacenamiento de objetos de los archivos (D-038), con dos transportes,
 * como el mail.
 * - `r2`: Cloudflare R2, compatible con S3, firmado con aws4fetch. Necesita R2_ACCOUNT_ID,
 *   R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY y R2_BUCKET.
 * - `simulado`: guarda en memoria lo que "se subió". Es el de las pruebas: nunca tocan R2.
 * Sin ALMACENAMIENTO, o con `simulado`, va el simulado. En producción tiene que estar en `r2`.
 */

export interface UrlFirmada {
  url: string;
  /** ISO 8601 */
  expira_en: string;
}

export interface ObjetoAlmacenado {
  tamano: number;
  tipo: string | null;
}

export interface Almacenamiento {
  /** Una URL PUT prefirmada de 10 minutos, con el Content-Type firmado. */
  firmarSubida(clave: string, tipoMime: string, tamano: number): Promise<UrlFirmada>;
  /** Una URL GET prefirmada de 5 minutos, que abre el archivo con su nombre y su tipo. */
  firmarDescarga(clave: string, nombreArchivo: string, tipoMime: string): Promise<UrlFirmada>;
  /** El tamaño y el tipo del objeto, o null si no existe. */
  consultar(clave: string): Promise<ObjetoAlmacenado | null>;
  /** Borra el objeto. Si no existe, no es un error. */
  borrar(clave: string): Promise<void>;
}

export interface EstadoAlmacenamiento {
  habilitado: boolean;
  transporte: 'r2' | 'simulado' | null;
}

export const SEGUNDOS_SUBIDA = 10 * 60;
export const SEGUNDOS_DESCARGA = 5 * 60;

const VARIABLES_R2 = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'] as const;

const presente = (nombre: string) => (process.env[nombre] ?? '').trim().length > 0;

/** Cuál se usa. Si falta alguna variable de R2, el servidor sigue: la subida queda deshabilitada. */
export function estadoAlmacenamiento(): EstadoAlmacenamiento {
  const tipo = (process.env.ALMACENAMIENTO ?? '').trim();
  if (tipo === '' || tipo === 'simulado') return { habilitado: true, transporte: 'simulado' };
  if (tipo === 'r2') return { habilitado: VARIABLES_R2.every(presente), transporte: 'r2' };
  return { habilitado: false, transporte: null };
}

/** El almacenamiento activo, o null si la subida está deshabilitada. */
export function obtenerAlmacenamiento(): Almacenamiento | null {
  const estado = estadoAlmacenamiento();
  if (!estado.habilitado) return null;
  return estado.transporte === 'r2' ? almacenamientoR2() : almacenamientoSimulado;
}

/**
 * Saca de un error las credenciales de R2 y las partes de una firma (X-Amz-Signature,
 * X-Amz-Credential…), y lo recorta a 500 caracteres, como sanitizarError del mail.
 */
export function sanitizarErrorAlmacenamiento(error: unknown): string {
  let texto =
    error instanceof Error ? error.message || String(error) : typeof error === 'string' ? error : String(error ?? 'Error desconocido');
  for (const nombre of ['R2_SECRET_ACCESS_KEY', 'R2_ACCESS_KEY_ID', 'R2_ACCOUNT_ID'] as const) {
    const valor = (process.env[nombre] ?? '').trim();
    if (valor.length >= 4) texto = texto.split(valor).join('***');
  }
  texto = texto.replace(/(X-Amz-[A-Za-z-]+)=[^&\s"'<>]+/gi, '$1=***');
  return texto.slice(0, 500);
}

const expiraEn = (segundos: number) => new Date(Date.now() + segundos * 1000).toISOString();

/** inline, con el nombre original: el ASCII como filename y el completo como filename* (RFC 6266). */
export function disposicionInline(nombreArchivo: string): string {
  const ascii = nombreArchivo.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const completo = encodeURIComponent(nombreArchivo).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `inline; filename="${ascii}"; filename*=UTF-8''${completo}`;
}

/** El tipo sin parámetros y en minúsculas: "image/JPEG; x=1" es "image/jpeg". */
export function tipoBase(tipo: string | null): string | null {
  if (tipo === null) return null;
  return tipo.split(';')[0].trim().toLowerCase();
}

// -------------------------------------------------------------
// r2
// -------------------------------------------------------------

function almacenamientoR2(): Almacenamiento {
  const cuenta = process.env.R2_ACCOUNT_ID!.trim();
  const bucket = process.env.R2_BUCKET!.trim();
  const cliente = new AwsClient({
    accessKeyId: process.env.R2_ACCESS_KEY_ID!.trim(),
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!.trim(),
    service: 's3',
    region: 'auto',
    retries: 1,
  });
  const urlObjeto = (clave: string) =>
    new URL(`https://${cuenta}.r2.cloudflarestorage.com/${encodeURIComponent(bucket)}/${clave.split('/').map(encodeURIComponent).join('/')}`);

  return {
    async firmarSubida(clave, tipoMime) {
      // R2 documenta que firma el Content-Type (allHeaders, para que aws4fetch lo incluya), pero
      // no documenta firmar el largo: el tamaño lo controla la confirmación (sección 2).
      const url = urlObjeto(clave);
      url.searchParams.set('X-Amz-Expires', String(SEGUNDOS_SUBIDA));
      const firmado = await cliente.sign(url.toString(), {
        method: 'PUT',
        headers: { 'Content-Type': tipoMime },
        aws: { signQuery: true, allHeaders: true },
      });
      return { url: firmado.url, expira_en: expiraEn(SEGUNDOS_SUBIDA) };
    },

    async firmarDescarga(clave, nombreArchivo, tipoMime) {
      const url = urlObjeto(clave);
      url.searchParams.set('X-Amz-Expires', String(SEGUNDOS_DESCARGA));
      url.searchParams.set('response-content-disposition', disposicionInline(nombreArchivo));
      url.searchParams.set('response-content-type', tipoMime);
      const firmado = await cliente.sign(url.toString(), { method: 'GET', aws: { signQuery: true } });
      return { url: firmado.url, expira_en: expiraEn(SEGUNDOS_DESCARGA) };
    },

    async consultar(clave) {
      const r = await cliente.fetch(urlObjeto(clave).toString(), { method: 'HEAD' });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`R2 respondió ${r.status} al consultar ${clave}`);
      const largo = r.headers.get('Content-Length');
      return { tamano: largo === null ? 0 : Number(largo), tipo: r.headers.get('Content-Type') };
    },

    async borrar(clave) {
      const r = await cliente.fetch(urlObjeto(clave).toString(), { method: 'DELETE' });
      // S3 responde 204 aunque no exista; un 404 tampoco es un error
      if (!r.ok && r.status !== 404) throw new Error(`R2 respondió ${r.status} al borrar ${clave}`);
    },
  };
}

// -------------------------------------------------------------
// simulado
// -------------------------------------------------------------

const objetosSimulados = new Map<string, ObjetoAlmacenado>();
let fallaBorradoSimulada = false;

/** Lo que haría el PUT del navegador: las pruebas "suben" el objeto con esto. */
export function simularSubida(clave: string, tamano: number, tipo: string): void {
  objetosSimulados.set(clave, { tamano, tipo });
}

/** El objeto simulado, para que las pruebas vean si sigue o desapareció. */
export function objetoSimulado(clave: string): ObjetoAlmacenado | null {
  return objetosSimulados.get(clave) ?? null;
}

/** Con true, borrar falla como si R2 no respondiera. */
export function simularFallaBorrado(activa: boolean): void {
  fallaBorradoSimulada = activa;
}

export function limpiarSimulado(): void {
  objetosSimulados.clear();
  fallaBorradoSimulada = false;
}

/** Las URL falsas son reconocibles: nunca apuntan a un servidor de verdad. */
export const PREFIJO_SIMULADO = 'https://almacenamiento-simulado.invalid';

const almacenamientoSimulado: Almacenamiento = {
  async firmarSubida(clave) {
    return { url: `${PREFIJO_SIMULADO}/subida/${clave}`, expira_en: expiraEn(SEGUNDOS_SUBIDA) };
  },
  async firmarDescarga(clave, nombreArchivo) {
    return {
      url: `${PREFIJO_SIMULADO}/descarga/${clave}?nombre=${encodeURIComponent(nombreArchivo)}`,
      expira_en: expiraEn(SEGUNDOS_DESCARGA),
    };
  },
  async consultar(clave) {
    return objetosSimulados.get(clave) ?? null;
  },
  async borrar(clave) {
    if (fallaBorradoSimulada) {
      const secreto = process.env.R2_SECRET_ACCESS_KEY || 'secreto-simulado';
      throw new Error(`Falla simulada al borrar ${clave} (X-Amz-Signature=abc123, clave ${secreto})`);
    }
    objetosSimulados.delete(clave);
  },
};
