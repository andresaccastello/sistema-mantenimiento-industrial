/** CO2b, 4.6 (D-049): lo que se le contesta a quien mandó los costos. Corto y sin links al sistema. */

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
}

const MAXIMO_ERRORES = 20;

export const CIRCUITO_APAGADO = 'El sistema todavía no está recibiendo costos.';
export const SIN_CSV = 'El mail no traía ningún archivo .csv.';
export const ES_UN_EXCEL = 'Mandá el archivo como lo genera el sistema contable, sin abrirlo ni guardarlo en Excel.';
export const DEMASIADOS = 'Se leen hasta 5 archivos por mail: mandá los demás en otro.';
const corregir = (cuantos: number) =>
  `${cuantos === 1 ? 'Corregilo' : 'Corregilos'} y volvé a mandar el archivo: lo que ya entró no se repite.`;

/** 237500 -> "$237.500"; -8500.5 -> "-$8.500,50" */
export function pesos(importe: number): string {
  const [entera, decimales] = Math.abs(importe).toFixed(2).split('.');
  const miles = entera.replace(/\B(?=(\d{3})+$)/g, '.');
  return `${importe < 0 ? '-' : ''}$${miles}${decimales === '00' ? '' : `,${decimales}`}`;
}

/** El nombre del archivo viene del mail: en una línea y corto. */
export function nombreCorto(nombre: string): string {
  // eslint-disable-next-line no-control-regex
  const limpio = nombre.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return limpio.length > 100 ? `${limpio.slice(0, 90)}….csv` : limpio;
}

const listaDeErrores = (errores: string[]) => [
  ...errores.slice(0, MAXIMO_ERRORES).map((e) => `- ${e}`),
  ...(errores.length > MAXIMO_ERRORES ? ['Hay más errores: estos son los primeros 20.'] : []),
];

export const textoMuyGrande = (archivo: string) => `${nombreCorto(archivo)}: el archivo pesa más de 1 MB y no se leyó.`;

/** Lo que pasó con un archivo que la API recibió. */
export function textoImportacion(archivo: string, r: ResultadoImportacion): string {
  const nombre = nombreCorto(archivo);
  if (r.estado === 'RECHAZADA') return [`No se pudo leer ${nombre}:`, ...listaDeErrores(r.errores)].join('\n');

  const frases: string[] = [];
  const yaEstaban = r.repetidos === 1 ? '1 ya estaba' : `${r.repetidos} ya estaban`;
  if (r.nuevos > 0) {
    frases.push(`Se leyó ${nombre}: ${r.nuevos === 1 ? '1 comprobante nuevo' : `${r.nuevos} comprobantes nuevos`} por ${pesos(r.total)}.`);
    if (r.repetidos > 0) frases.push(`${yaEstaban}.`);
  } else {
    frases.push(`Se leyó ${nombre}.`, r.repetidos > 0 ? `No había nada nuevo: ${yaEstaban}.` : 'No entró nada nuevo.');
  }
  if (r.distintos > 0) {
    frases.push(
      r.distintos === 1
        ? '1 ya estaba con otros datos y no se cambió.'
        : `${r.distintos} ya estaban con otros datos y no se cambiaron.`
    );
  }
  if (r.por_revisar > 0) {
    frases.push(
      r.por_revisar === 1
        ? '1 renglón quedó por revisar por mantenimiento.'
        : `${r.por_revisar} renglones quedaron por revisar por mantenimiento.`
    );
  }
  const lineas = [frases.join(' ')];
  if (r.con_error > 0) {
    lineas.push(
      r.con_error === 1 ? 'No se pudo leer 1 comprobante:' : `No se pudieron leer ${r.con_error} comprobantes:`,
      ...listaDeErrores(r.errores),
      corregir(r.con_error)
    );
  }
  return lineas.join('\n');
}
