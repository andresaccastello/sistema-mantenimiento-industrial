/**
 * MQ2, 4: los archivos de la máquina (D-038). Lo que se puede subir, el tamaño y el título.
 * Las mismas reglas que la API: PDF o fotos JPEG, PNG o WEBP, hasta 25 MB.
 */

/** 25 MB (26.214.400 bytes) */
export const TAMANO_MAXIMO = 25 * 1024 * 1024;

export const TIPOS_SUBIBLES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;

/** Lo que ofrece el selector: en el celular, con image/* aparece la cámara. */
export const ACEPTA_ARCHIVOS = 'application/pdf,image/*';

export const MENSAJE_SUBIDA_FALLIDA = 'No se pudo subir el archivo. Revisá la conexión y probá de nuevo';

export function esFoto(tipoMime: string | null | undefined): boolean {
  return typeof tipoMime === 'string' && tipoMime.startsWith('image/');
}

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

const numero = (n: number, decimales: number) =>
  n.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: decimales });

/** "800 bytes", "512 KB", "2,4 MB", "1,2 GB": con coma decimal y un decimal como mucho. */
export function formatearTamano(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < KB) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`;
  if (bytes < MB) return `${numero(Math.max(1, Math.round(bytes / KB)), 0)} KB`;
  if (bytes < GB) return `${numero(bytes / MB, 1)} MB`;
  return `${numero(bytes / GB, 1)} GB`;
}

/** El título que se propone: el nombre del archivo sin la extensión, hasta 150 caracteres. */
export function tituloDesdeNombre(nombreArchivo: string): string {
  const nombre = nombreArchivo.trim();
  const punto = nombre.lastIndexOf('.');
  const sinExtension = punto > 0 ? nombre.slice(0, punto).trim() : nombre;
  return sinExtension.slice(0, 150);
}

/**
 * El nombre que se manda a la API, que no acepta "/", "\", ".." ni caracteres de control: se
 * cambian por "_" o por un solo punto, y se recorta a 255 caracteres sin perder la extensión.
 */
export function nombreParaSubir(nombreArchivo: string): string {
  // eslint-disable-next-line no-control-regex
  let nombre = nombreArchivo.replace(/[/\\\u0000-\u001f\u007f]/g, '_').replace(/\.{2,}/g, '.').trim();
  if (nombre === '' || nombre === '.') nombre = 'archivo';
  if (nombre.length <= 255) return nombre;
  const punto = nombre.lastIndexOf('.');
  const extension = punto > 0 && nombre.length - punto <= 10 ? nombre.slice(punto) : '';
  return nombre.slice(0, 255 - extension.length) + extension;
}

/** null si el tipo se puede subir; si no, el mensaje. Se controla al elegir el archivo. */
export function errorTipoArchivo(tipoMime: string): string | null {
  return (TIPOS_SUBIBLES as readonly string[]).includes(tipoMime)
    ? null
    : 'Ese tipo de archivo no se puede subir: solo PDF o fotos JPEG, PNG o WEBP';
}

/** null si el tamaño sirve; si no, el mensaje. En una foto, se controla después de achicarla. */
export function errorTamanoArchivo(bytes: number): string | null {
  if (bytes <= 0) return 'El archivo está vacío';
  if (bytes > TAMANO_MAXIMO) return `El archivo pesa ${formatearTamano(bytes)}: el máximo es 25 MB`;
  return null;
}

/** Lo que se lleva usado del espacio gratis, de 0 a 100, para la barra. */
export function porcentajeUso(bytes: number, limite: number): number {
  if (limite <= 0) return 0;
  return Math.min(100, Math.max(0, (bytes / limite) * 100));
}
