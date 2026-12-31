/**
 * CO2b, 4.6 (D-049) y CO4, 4: lo que se le contesta a quien mandó los costos, en texto y en HTML.
 * Primero qué pasó, después el detalle y al final qué tiene que hacer. Sin links, imágenes ni scripts.
 */

/** De la respuesta de la API (backend/functions/compras/importarCostos.ts), lo que se usa acá. */
export interface ResultadoImportacion {
  id: number | null;
  estado: 'IMPORTADA' | 'CON_ERRORES' | 'RECHAZADA';
  nuevos: number;
  repetidos: number;
  distintos: number;
  con_error: number;
  por_revisar: number;
  total: number;
  errores: string[];
  /** Nula la intervención: lo que fue al stock. Una API anterior a la CO4 no manda estos dos. */
  por_intervencion?: { intervencion: { id: number; maquina: { codigo: string | null; nombre: string } } | null; importe: number }[];
  /** "la factura A 0003-00001542". */
  comprobantes_distintos?: string[];
}

export interface Respuesta {
  texto: string;
  html: string;
}

/** De menos a más grave: el cierre de la respuesta es el del caso más grave. */
const GRAVEDAD = { BIEN: 0, SIN_CIERRE: 1, DISTINTOS: 2, ERRORES: 3, RECHAZADO: 4 } as const;

/** Lo que pasó con un archivo. Todo sin escapar: se escapa al armar el HTML. */
export interface Bloque {
  gravedad: (typeof GRAVEDAD)[keyof typeof GRAVEDAD];
  /** La línea principal. */
  titulo: string;
  lineas: string[];
  /** Intervención e importe. */
  tabla: [string, string][];
  /** Debajo de la tabla. */
  notas: string[];
  errores: string[];
  conError: number;
}

const MAXIMO_ERRORES = 20;
const MAXIMO_INTERVENCIONES = 10;
const MAXIMO_DISTINTOS = 10;

export const CIRCUITO_APAGADO = 'El sistema todavía no está recibiendo costos.';
export const SIN_CSV = 'El mail no traía ningún archivo .csv.';
export const ES_UN_EXCEL = 'Mandá el archivo como lo genera el sistema contable, sin abrirlo ni guardarlo en Excel.';
export const DEMASIADOS = 'Se leen hasta 5 archivos por mail: mandá los demás en otro.';
const PIE = 'Este mail es automático: no lo respondas, porque nadie lo lee. Si algo no coincide, avisale a mantenimiento.';

/** 237500 -> "$237.500"; -8500.5 -> "-$8.500,50" */
export function pesos(importe: number): string {
  const [entera, decimales] = Math.abs(importe).toFixed(2).split('.');
  const miles = entera.replace(/\B(?=(\d{3})+$)/g, '.');
  return `${importe < 0 ? '-' : ''}$${miles}${decimales === '00' ? '' : `,${decimales}`}`;
}

/** Lo que viene del mail o del archivo, en una sola línea. */
// eslint-disable-next-line no-control-regex
const enUnaLinea = (texto: string) => texto.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();

/** El nombre del archivo viene del mail: en una línea y corto. */
export function nombreCorto(nombre: string): string {
  const limpio = enUnaLinea(nombre);
  return limpio.length > 100 ? `${limpio.slice(0, 90)}….csv` : limpio;
}

const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : `${n} ${varios}`);

/** Un texto solo, sin cierre: qué hacer ya lo dice, o no hay nada que hacer. */
export const bloqueSimple = (titulo: string): Bloque => ({
  gravedad: GRAVEDAD.SIN_CIERRE,
  titulo,
  lineas: [],
  tabla: [],
  notas: [],
  errores: [],
  conError: 0,
});

export const bloqueMuyGrande = (archivo: string) =>
  bloqueSimple(`${nombreCorto(archivo)}: el archivo pesa más de 1 MB y no se leyó.`);

/** "La factura A 0003-00001542 ya estaba cargada con otros datos y no se cambió." */
function textoDistinto(comprobante: string): string {
  const limpio = enUnaLinea(comprobante);
  const cargado = limpio.startsWith('el ') ? 'cargado' : 'cargada';
  return `${limpio.charAt(0).toUpperCase()}${limpio.slice(1)} ya estaba ${cargado} con otros datos y no se cambió.`;
}

function lineasDistintos(r: ResultadoImportacion): string[] {
  const conNombre = (r.comprobantes_distintos ?? []).slice(0, MAXIMO_DISTINTOS);
  const faltan = r.distintos - conNombre.length;
  const lineas = conNombre.map(textoDistinto);
  if (faltan > 0) {
    lineas.push(
      `${plural(faltan, '1 comprobante', 'comprobantes')}${lineas.length > 0 ? ' más' : ''} ya ${
        faltan === 1 ? 'estaba cargado con otros datos y no se cambió' : 'estaban cargados con otros datos y no se cambiaron'
      }.`
    );
  }
  return lineas;
}

/** Lo que pasó con un archivo que la API recibió (CO4, 4.4). */
export function bloqueImportacion(archivo: string, r: ResultadoImportacion): Bloque {
  const bloque: Bloque = { ...bloqueSimple(''), lineas: [`Archivo: ${nombreCorto(archivo)}`], errores: r.errores.map(enUnaLinea), conError: r.con_error };
  if (r.estado === 'RECHAZADA') return { ...bloque, gravedad: GRAVEDAD.RECHAZADO, titulo: 'No se pudo leer el archivo.' };

  if (r.con_error > 0) {
    bloque.gravedad = GRAVEDAD.ERRORES;
    const hay = `hay ${plural(r.con_error, '1 comprobante', 'comprobantes')} para corregir.`;
    if (r.nuevos > 0) bloque.titulo = `Se cargó una parte: ${hay}`;
    else bloque.titulo = `No se cargó ningún comprobante${r.repetidos + r.distintos > 0 ? ' nuevo' : ''}: hay ${r.con_error} para corregir.`;
  } else {
    bloque.gravedad = r.distintos > 0 ? GRAVEDAD.DISTINTOS : GRAVEDAD.BIEN;
    if (r.nuevos > 0) bloque.titulo = 'Los costos se cargaron bien.';
    else if (r.distintos > 0) bloque.titulo = 'No se cargó nada nuevo.';
    else bloque.titulo = 'Este archivo ya estaba cargado: no se cambió nada.';
  }

  if (r.nuevos > 0) bloque.lineas.push(`${plural(r.nuevos, '1 comprobante nuevo', 'comprobantes nuevos')} por ${pesos(r.total)}`);
  // Si ya estaba todo, el título alcanza
  if (r.repetidos > 0 && bloque.titulo !== 'Este archivo ya estaba cargado: no se cambió nada.') {
    bloque.lineas.push(plural(r.repetidos, '1 comprobante ya estaba cargado', 'comprobantes ya estaban cargados'));
  }

  const filas = r.por_intervencion ?? [];
  const intervenciones = filas.filter((f) => f.intervencion !== null);
  for (const { intervencion: i, importe } of intervenciones.slice(0, MAXIMO_INTERVENCIONES)) {
    const maquina = enUnaLinea([i!.maquina.codigo, i!.maquina.nombre].filter(Boolean).join(' '));
    bloque.tabla.push([`N.º ${i!.id}, ${maquina}`, pesos(importe)]);
  }
  for (const f of filas) if (f.intervencion === null) bloque.tabla.push(['Para stock', pesos(f.importe)]);

  const faltan = intervenciones.length - MAXIMO_INTERVENCIONES;
  if (faltan > 0) bloque.notas.push(`y ${plural(faltan, '1 intervención más', 'intervenciones más')}`);
  bloque.notas.push(...lineasDistintos(r));
  if (r.por_revisar > 0) {
    bloque.notas.push(r.por_revisar === 1 ? '1 renglón lo va a revisar mantenimiento.' : `${r.por_revisar} renglones los va a revisar mantenimiento.`);
  }
  return bloque;
}

function textoCierre(bloques: Bloque[]): string | null {
  switch (Math.max(...bloques.map((b) => b.gravedad))) {
    case GRAVEDAD.RECHAZADO:
      return 'Volvé a exportarlo del sistema contable, sin abrirlo en Excel.';
    case GRAVEDAD.ERRORES: {
      const cuantos = bloques.reduce((s, b) => s + b.conError, 0);
      return `${cuantos === 1 ? 'Corregilo' : 'Corregilos'} en el sistema contable y volvé a mandar el archivo. Lo que ya entró no se repite.`;
    }
    case GRAVEDAD.DISTINTOS:
      return 'Avisale a mantenimiento.';
    case GRAVEDAD.BIEN:
      return 'No tenés que hacer nada más.';
    default:
      return null;
  }
}

function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const listaErrores = (b: Bloque) => b.errores.slice(0, MAXIMO_ERRORES);
const HAY_MAS = 'Hay más errores: estos son los primeros 20.';

function bloqueTexto(b: Bloque): string {
  const partes = [
    [b.titulo],
    b.lineas,
    b.tabla.map(([donde, importe]) => `- ${donde}: ${importe}`).concat(b.notas),
    listaErrores(b).map((e) => `- ${e}`).concat(b.errores.length > MAXIMO_ERRORES ? [HAY_MAS] : []),
  ];
  return partes.filter((p) => p.length > 0).map((p) => p.join('\n')).join('\n\n');
}

/** El mismo aspecto que el mail del requerimiento (backend/functions/compras/mailSolicitud.ts). */
function bloqueHtml(b: Bloque): string {
  const parrafo = (lineas: string[]) => (lineas.length > 0 ? `<p>${lineas.map(escaparHtml).join('<br />')}</p>` : '');
  const encabezado = (s: string, lado: string) => `<th style="border:1px solid #ccc;padding:4px 8px;text-align:${lado}">${s}</th>`;
  const celda = (s: string, lado: string) =>
    `<td style="border:1px solid #ccc;padding:4px 8px;vertical-align:top;text-align:${lado}">${escaparHtml(s)}</td>`;
  return [
    `<p><strong>${escaparHtml(b.titulo)}</strong></p>`,
    parrafo(b.lineas),
    b.tabla.length > 0
      ? `<table style="border-collapse:collapse"><thead><tr>${encabezado('Intervención', 'left')}${encabezado('Importe', 'right')}</tr></thead><tbody>${b.tabla
          .map(([donde, importe]) => `<tr>${celda(donde, 'left')}${celda(importe, 'right')}</tr>`)
          .join('')}</tbody></table>`
      : '',
    parrafo(b.notas),
    b.errores.length > 0 ? `<ul>${listaErrores(b).map((e) => `<li>${escaparHtml(e)}</li>`).join('')}</ul>` : '',
    b.errores.length > MAXIMO_ERRORES ? parrafo([HAY_MAS]) : '',
  ].join('');
}

/** Un bloque por archivo, un solo cierre y el pie. */
export function armarRespuesta(bloques: Bloque[]): Respuesta {
  const cierre = textoCierre(bloques);
  return {
    texto: [...bloques.map(bloqueTexto), ...(cierre ? [cierre] : []), PIE].join('\n\n'),
    html: [
      ...bloques.map(bloqueHtml),
      cierre ? `<p>${escaparHtml(cierre)}</p>` : '',
      `<p style="color:#666;font-size:12px">${PIE}</p>`,
    ].join(''),
  };
}
