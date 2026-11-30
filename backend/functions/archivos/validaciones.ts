import { ErrorNegocio } from '../intervenciones/errores.ts';

/** Etapa MQ2, sección 2: lo que se puede subir y cómo se nombra. */

/** El tipo y su extensión: la extensión de la clave sale de acá, no del nombre del archivo. */
export const EXTENSIONES: Readonly<Record<string, string>> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const TIPOS_PERMITIDOS = Object.keys(EXTENSIONES);

/** 25 MB */
export const TAMANO_MAXIMO = 25 * 1024 * 1024;

const invalido = (mensaje: string) => new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje);

export function validarTipoMime(val: unknown): string {
  if (typeof val !== 'string' || !TIPOS_PERMITIDOS.includes(val)) {
    throw invalido('Solo se pueden subir PDF o fotos JPEG, PNG o WEBP');
  }
  return val;
}

export function validarTamano(val: unknown): number {
  if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 1) {
    throw invalido('El campo tamano_bytes debe ser un entero mayor que 0');
  }
  if (val > TAMANO_MAXIMO) throw invalido('El archivo no puede pasar de 25 MB');
  return val;
}

/** De 1 a 255 caracteres, sin "/", "\", ".." ni caracteres de control. */
export function validarNombreArchivo(val: unknown): string {
  if (typeof val !== 'string') throw invalido('El campo nombre_archivo es obligatorio');
  const nombre = val.trim();
  if (nombre.length < 1 || nombre.length > 255) {
    throw invalido('El nombre del archivo debe tener entre 1 y 255 caracteres');
  }
  // eslint-disable-next-line no-control-regex
  if (/[/\\\u0000-\u001f\u007f]/.test(nombre) || nombre.includes('..')) {
    throw invalido('El nombre del archivo no puede tener "/", "\\", ".." ni caracteres de control');
  }
  return nombre;
}

/** maquinas/<maquina_id>/<uuid>.<ext> */
export function claveDeArchivo(maquinaId: number, tipoMime: string): string {
  return `maquinas/${maquinaId}/${crypto.randomUUID()}.${EXTENSIONES[tipoMime]}`;
}
