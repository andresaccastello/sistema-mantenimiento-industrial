/**
 * Etapa CO1, 3.9: el CSV de la solicitud de compra, con el formato de
 * `docs/formatos-compras.md`, sección 1, al pie de la letra. Puro: sin base ni red.
 *
 * Se arma como texto (así se guarda en la base) y se pasa a Windows-1252 al adjuntarlo
 * y al bajarlo, con `aWindows1252`.
 */

export const COLUMNAS_CSV = [
  'solicitud',
  'fecha',
  'intervencion',
  'renglon',
  'tipo',
  'articulo_codigo',
  'descripcion',
  'cantidad',
  'unidad',
  'proveedor_codigo',
  'proveedor_nombre',
  'necesario_para',
  'maquina',
  'solicitante',
  'observacion',
  'observacion_general',
] as const;

/** CO5, 2 (D-051): un trabajo que ya se hizo: quién, cuándo y, si se cargaron, las horas. */
export interface TrabajoRealizado {
  por: string;
  /** YYYY-MM-DD. */
  fecha: string;
  horas: number | null;
}

export interface RenglonCsv {
  tipo: 'MATERIAL' | 'SERVICIO';
  articuloCodigo: string | null;
  /** Ya armada: el nombre del repuesto, el texto libre o `nombre - texto`. */
  descripcion: string;
  cantidad: number;
  unidad: string | null;
  proveedorCodigo: string | null;
  proveedorNombre: string | null;
  /** YYYY-MM-DD o null. */
  necesarioPara: string | null;
  observacion: string | null;
  /** Solo en un servicio que ya se hizo: no hay que contratarlo. */
  realizado?: TrabajoRealizado;
}

export interface SolicitudCsv {
  solicitud: number;
  /** YYYY-MM-DD: cuándo se pidió. */
  fecha: string;
  /** Nula en uno para stock (D-054). */
  intervencion: number | null;
  /** Vacía en uno para stock. */
  maquina: string;
  solicitante: string;
  observacionGeneral: string | null;
  renglones: RenglonCsv[];
}

const FIN_DE_LINEA = '\r\n';

/**
 * Un texto sin comillas: `;` pasa a `,`, la comilla doble a simple, y un salto de línea o una
 * tabulación a un espacio. Con `antiFormula`, si empieza con `=`, `+`, `-` o `@`, lleva un `'`
 * adelante. Después se corta al máximo.
 */
export function textoCsv(valor: string | null | undefined, maximo: number, antiFormula: boolean): string {
  if (valor === null || valor === undefined) return '';
  let t = String(valor)
    .replace(/;/g, ',')
    .replace(/"/g, "'")
    .replace(/\r\n|[\r\n\t]/g, ' ')
    .trim();
  if (antiFormula && /^[=+\-@]/.test(t)) t = `'${t}`;
  return Array.from(t).slice(0, maximo).join('');
}

/** Coma decimal, sin separador de miles, hasta 3 decimales y sin ceros de más: `4`, `2,5`. */
export function cantidadCsv(n: number): string {
  const redondeada = Math.round(n * 1000) / 1000;
  return redondeada
    .toFixed(3)
    .replace(/\.?0+$/, '')
    .replace('.', ',');
}

/** YYYY-MM-DD a DD/MM/AAAA; null o vacío, vacío. */
export function fechaCsv(fecha: string | null | undefined): string {
  if (!fecha) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!m) throw new Error(`Fecha inválida para el CSV: ${fecha}`);
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/** "5 horas", "1 hora", "2,5 horas". */
export function horasEnTexto(horas: number): string {
  return `${cantidadCsv(horas)} ${horas === 1 ? 'hora' : 'horas'}`;
}

/** CO5, 2.3: la observación de un trabajo ya hecho empieza con "YA REALIZADO". */
function observacionCsv(r: RenglonCsv): string | null {
  if (!r.realizado) return r.observacion;
  const horas = r.realizado.horas === null ? '' : `, ${horasEnTexto(r.realizado.horas)}`;
  return `YA REALIZADO el ${fechaCsv(r.realizado.fecha)}${horas}${r.observacion ? `. ${r.observacion}` : ''}`;
}

/** El CSV completo, como texto: la fila de nombres y una por renglón, todas con CRLF. */
export function armarCsvSolicitud(s: SolicitudCsv): string {
  const filas: string[] = [COLUMNAS_CSV.join(';')];
  s.renglones.forEach((r, i) => {
    const campos = [
      String(s.solicitud),
      fechaCsv(s.fecha),
      s.intervencion === null ? '' : String(s.intervencion),
      String(i + 1),
      r.tipo === 'SERVICIO' ? 'S' : 'M',
      textoCsv(r.articuloCodigo, 40, false),
      textoCsv(r.descripcion, 200, true),
      cantidadCsv(r.cantidad),
      textoCsv(r.unidad, 20, true),
      textoCsv(r.proveedorCodigo, 40, false),
      textoCsv(r.proveedorNombre, 150, true),
      fechaCsv(r.necesarioPara),
      textoCsv(s.maquina, 200, true),
      textoCsv(s.solicitante, 200, true),
      textoCsv(observacionCsv(r), 500, true),
      textoCsv(s.observacionGeneral, 500, true),
    ];
    filas.push(campos.join(';'));
  });
  return filas.map((f) => f + FIN_DE_LINEA).join('');
}

/** Los caracteres de 0x80 a 0x9F de Windows-1252; el resto de 0xA0 a 0xFF coincide con Unicode. */
export const WINDOWS_1252_ALTOS: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e,
  0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

/** El texto en Windows-1252. Un carácter que no existe ahí pasa a `?`. */
export function aWindows1252(texto: string): Buffer {
  const bytes: number[] = [];
  for (const caracter of texto) {
    const cp = caracter.codePointAt(0)!;
    if (cp < 0x80 || (cp >= 0xa0 && cp <= 0xff)) bytes.push(cp);
    else bytes.push(WINDOWS_1252_ALTOS[cp] ?? 0x3f);
  }
  return Buffer.from(bytes);
}

/** El nombre del adjunto: `requerimiento-<solicitud>.csv`. */
export function nombreArchivoCsv(solicitud: number): string {
  return `requerimiento-${solicitud}.csv`;
}
