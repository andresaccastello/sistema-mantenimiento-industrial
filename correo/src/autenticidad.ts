/**
 * CO2b, 2.1 (D-049): si el mail es de quien dice ser. Se mira solo el primer `Authentication-Results`
 * del mail crudo, el que puso Cloudflare al recibirlo: los de más abajo los pudo escribir cualquiera.
 * Lo que no se entiende, no se acepta.
 */

/** El identificador con el que Cloudflare firma su encabezado. */
const IDENTIFICADOR = 'mx.cloudflare.net';

export interface Encabezado {
  /** En minúscula. */
  key: string;
  value: string;
}

/**
 * Saca los comentarios y deja las comillas como un texto vacío (`""`): lo que va ahí adentro lo puede
 * escribir quien manda el mail. Nulo si algo quedó sin cerrar.
 */
function sinTextoLibre(valor: string): string | null {
  let salida = '';
  let comentarios = 0;
  let comillas = false;
  for (let i = 0; i < valor.length; i++) {
    const c = valor[i];
    if (c === '\\' && (comentarios > 0 || comillas)) {
      i++;
    } else if (comillas) {
      if (c === '"') comillas = false;
    } else if (comentarios > 0) {
      if (c === '(') comentarios++;
      else if (c === ')') comentarios--;
    } else if (c === '"') {
      comillas = true;
      salida += '""';
    } else if (c === '(') {
      comentarios++;
      salida += ' ';
    } else if (c === ')') {
      return null;
    } else {
      salida += c;
    }
  }
  return comillas || comentarios > 0 ? null : salida;
}

const DIRECCION = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/;

/** La única dirección de un encabezado `From`, en minúscula. Vacío, con varias o dudoso, nulo. */
export function direccionDe(from: string): string | null {
  const limpio = sinTextoLibre(from)?.trim();
  if (!limpio) return null;
  // `Nombre <direccion>` o la dirección sola. Una coma, un grupo o un segundo < > no se aceptan
  const conNombre = /^([^<>@,;:]*)<([^<>]*)>$/.exec(limpio);
  const direccion = (conNombre ? conNombre[2] : limpio).trim().toLowerCase();
  return DIRECCION.test(direccion) ? direccion : null;
}

/** `dmarc=pass`, y si dice de qué dominio, que sea ese. */
function pasaDmarc(resultados: string, dominio: string): boolean {
  const partes = sinTextoLibre(resultados)?.split(';').map((p) => p.trim().toLowerCase());
  if (!partes || partes[0].split(/\s+/)[0] !== IDENTIFICADOR) return false;
  const dmarc = partes.slice(1).filter((p) => /^dmarc\b/.test(p));
  if (dmarc.length !== 1) return false;
  const [resultado, ...propiedades] = dmarc[0].replace(/\s*=\s*/g, '=').split(/\s+/);
  if (resultado !== 'dmarc=pass') return false;
  return propiedades.filter((p) => p.startsWith('header.from=')).every((p) => p === `header.from=${dominio}`);
}

/** La dirección de quien manda el mail, si es auténtico. Si no, nulo. */
export function remitenteAutentico(encabezados: readonly Encabezado[]): string | null {
  const from = encabezados.filter((e) => e.key === 'from');
  if (from.length !== 1) return null;
  const direccion = direccionDe(from[0].value);
  if (direccion === null) return null;
  const resultados = encabezados.find((e) => e.key === 'authentication-results');
  if (!resultados || !pasaDmarc(resultados.value, direccion.split('@')[1])) return null;
  return direccion;
}

/** 2.6: una respuesta automática o una lista. No se contesta. */
export function esAutomatico(encabezados: readonly Encabezado[]): boolean {
  const valores = (key: string) =>
    encabezados.filter((e) => e.key === key).map((e) => (sinTextoLibre(e.value) ?? e.value).trim().toLowerCase());
  return (
    valores('auto-submitted').some((v) => v.split(/[;\s]/)[0] !== 'no') ||
    valores('precedence').some((v) => ['bulk', 'list', 'junk'].includes(v)) ||
    !valores('message-id').some((v) => v !== '')
  );
}
