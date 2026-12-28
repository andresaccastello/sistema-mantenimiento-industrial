/**
 * Etapa CO2, 3 (D-047): lee el archivo de costos del sistema contable, con el formato de
 * docs/formatos-compras.md, sección 2. Puro, sin base: recibe los bytes y el día de hoy de la
 * instalación (`hoy_instalacion()`, YYYY-MM-DD) y devuelve los comprobantes que están bien y los
 * errores, cada uno con su línea, su columna y qué pasó.
 */
import { WINDOWS_1252_ALTOS } from './csvSolicitud.ts';

export const COLUMNAS_COSTOS = [
  'tipo',
  'letra',
  'punto_venta',
  'numero',
  'fecha',
  'proveedor_codigo',
  'proveedor_cuit',
  'proveedor_nombre',
  'renglon',
  'intervencion',
  'requerimiento',
  'articulo_codigo',
  'descripcion',
  'cantidad',
  'costo_unitario',
  'costo_total',
] as const;
export type ColumnaCostos = (typeof COLUMNAS_COSTOS)[number];

export const TIPOS_COMPROBANTE = ['FC', 'ND', 'NC', 'RI'] as const;
export type TipoComprobante = (typeof TIPOS_COMPROBANTE)[number];

/** 3.2: los topes del archivo. */
export const MAXIMO_BYTES = 1024 * 1024;
export const MAXIMO_RENGLONES = 5000;
/** 3.5: cuántos errores se listan; después, "y N más". */
export const MAXIMO_MENSAJES = 200;

/** Los largos de los textos, los de la base (migración 035). */
const LARGOS: Partial<Record<ColumnaCostos, number>> = {
  letra: 1,
  proveedor_codigo: 40,
  proveedor_nombre: 150,
  articulo_codigo: 40,
  descripcion: 200,
};

/** Hasta 15 cifras: entra en un BIGINT y en un número de JavaScript sin perder nada. */
const CIFRAS_BIGINT = 15;
const MAXIMO_INTEGER = 2147483647;

export interface RenglonLeido {
  linea: number;
  orden: number;
  intervencion: number | null;
  requerimiento: number | null;
  articuloCodigo: string | null;
  descripcion: string;
  /** Con su escala fija, como los devuelve `numeric`: "4.000", "-8500.00". */
  cantidad: string;
  costoUnitario: string;
  costoTotal: string;
}

export interface ComprobanteLeido {
  /** La primera línea del archivo donde aparece. */
  linea: number;
  tipo: TipoComprobante;
  letra: string;
  puntoVenta: number;
  numero: number;
  /** YYYY-MM-DD */
  fecha: string;
  proveedorCodigo: string | null;
  proveedorCuit: string;
  proveedorNombre: string | null;
  /** Ordenados por `orden`. */
  renglones: RenglonLeido[];
}

export interface ResultadoLectura {
  rechazado: boolean;
  /** El archivo como texto; nulo si pasa de 1 MB. */
  contenido: string | null;
  comprobantes: ComprobanteLeido[];
  /** Los comprobantes con algún error, que no entran. Una fila que no se puede asignar a uno cuenta como uno. */
  conError: number;
  /** Ordenados por línea, con el tope de 3.5. */
  errores: string[];
}

const DESDE_1252 = new Map<number, number>(
  Object.entries(WINDOWS_1252_ALTOS).map(([codigo, byte]) => [byte, Number(codigo)])
);

/** 3.1: UTF-8 si trae BOM; si no, Windows-1252. */
export function decodificarCostos(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  const partes: string[] = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    partes[i] = String.fromCharCode(b >= 0x80 && b <= 0x9f ? (DESDE_1252.get(b) ?? b) : b);
  }
  return partes.join('');
}

/** 3.5: hasta 200 mensajes; después, "y N más". */
export function topeMensajes(mensajes: string[]): string[] {
  if (mensajes.length <= MAXIMO_MENSAJES) return mensajes;
  return [...mensajes.slice(0, MAXIMO_MENSAJES), `y ${mensajes.length - MAXIMO_MENSAJES} más`];
}

const miles = (n: number) => n.toLocaleString('es-AR');

function pesoTexto(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB`;
}

/** Un entero sin signo y sin ceros adelante, o el texto como vino si no lo es. Sirve para agrupar. */
function enteroParaClave(texto: string): string {
  return /^\d+$/.test(texto) ? texto.replace(/^0+(?=\d)/, '') : texto;
}

type Problema = string | null;

function problemaEntero(texto: string, maximo: number | null, minimo = 0): Problema {
  if (/^-\d+$/.test(texto)) return 'no puede ser negativo';
  if (/^\d+[.,]\d+$/.test(texto)) return 'tiene que ser un número entero';
  if (!/^\d+$/.test(texto)) return 'no es un número entero';
  const sinCeros = texto.replace(/^0+(?=\d)/, '');
  if (sinCeros.length > CIFRAS_BIGINT || (maximo !== null && Number(sinCeros) > maximo)) return 'es demasiado grande';
  if (Number(sinCeros) < minimo) return `tiene que ser ${minimo} o más`;
  return null;
}

/** Un decimal con coma y sin separador de miles: el valor con su escala ("-8500.00") o el problema. */
function leerDecimal(texto: string, escala: number, cifrasEnteras: number): { valor: string } | { problema: string } {
  if (texto.includes('.')) {
    if (texto.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(texto)) return { problema: 'no puede llevar separador de miles' };
    return { problema: 'los decimales van con coma' };
  }
  const m = /^(-?)(\d+)(?:,(\d+))?$/.exec(texto);
  if (!m) return { problema: 'no es un número' };
  const [, signo, entera, decimales = ''] = m;
  if (decimales.length > escala) return { problema: `tiene más de ${escala} decimales` };
  const enteraSinCeros = entera.replace(/^0+(?=\d)/, '');
  if (enteraSinCeros.length > cifrasEnteras) return { problema: 'es demasiado grande' };
  const cero = /^0*$/.test(enteraSinCeros + decimales);
  return { valor: `${signo && !cero ? '-' : ''}${enteraSinCeros}.${decimales.padEnd(escala, '0')}` };
}

const esNegativo = (valor: string) => valor.startsWith('-');
const esCero = (valor: string) => /^-?0\.0*$/.test(valor);

/** DD/MM/AAAA que existe y no es posterior a mañana: YYYY-MM-DD o el problema. */
function leerFecha(texto: string, hoy: string): { valor: string } | { problema: string } {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
  if (!m) return { problema: 'no es una fecha DD/MM/AAAA' };
  const [, dd, mm, aaaa] = m;
  const fecha = new Date(Date.UTC(Number(aaaa), Number(mm) - 1, Number(dd)));
  if (fecha.getUTCFullYear() !== Number(aaaa) || fecha.getUTCMonth() !== Number(mm) - 1 || fecha.getUTCDate() !== Number(dd)) {
    return { problema: 'no es una fecha que exista' };
  }
  const [hy, hm, hd] = hoy.split('-').map(Number);
  const manana = Date.UTC(hy, hm - 1, hd + 1);
  if (fecha.getTime() > manana) return { problema: 'es posterior a mañana' };
  return { valor: `${aaaa}-${mm}-${dd}` };
}

interface Fila {
  linea: number;
  clave: string;
  ok: boolean;
  /** Los valores como vinieron, sin espacios en los bordes. */
  crudo: Record<ColumnaCostos, string> | null;
  /** Con otra cantidad de campos: sus valores pueden estar corridos y no se comparan. */
  desalineada?: boolean;
  comprobante?: Omit<ComprobanteLeido, 'linea' | 'renglones'>;
  renglon?: RenglonLeido;
}

interface Mensaje {
  linea: number;
  texto: string;
}

export function leerCostos(bytes: Uint8Array, hoy: string): ResultadoLectura {
  const rechazar = (errores: string[], contenido: string | null): ResultadoLectura => ({
    rechazado: true,
    contenido,
    comprobantes: [],
    conError: 0,
    errores,
  });

  if (bytes.length > MAXIMO_BYTES) return rechazar([`El archivo pesa ${pesoTexto(bytes.length)} y el máximo es 1 MB`], null);
  const contenido = decodificarCostos(bytes);
  const lineas = contenido.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  // 3.6: las líneas vacías del final se ignoran
  while (lineas.length > 0 && lineas[lineas.length - 1].trim() === '') lineas.pop();
  if (lineas.length === 0) return rechazar(['El archivo está vacío'], contenido);

  const encabezado = lineas[0].split(';').map((c) => c.trim().toLowerCase());
  const deEncabezado: string[] = [];
  for (const columna of COLUMNAS_COSTOS) {
    const veces = encabezado.filter((c) => c === columna).length;
    if (veces === 0) deEncabezado.push(`Falta la columna ${columna}`);
    else if (veces > 1) deEncabezado.push(`La columna ${columna} está repetida`);
  }
  if (deEncabezado.length > 0) return rechazar(deEncabezado, contenido);
  const renglonesArchivo = lineas.length - 1;
  if (renglonesArchivo === 0) return rechazar(['El archivo está vacío: tiene el encabezado y ningún renglón'], contenido);
  if (renglonesArchivo > MAXIMO_RENGLONES) {
    return rechazar([`El archivo tiene ${miles(renglonesArchivo)} renglones y el máximo es ${miles(MAXIMO_RENGLONES)}`], contenido);
  }

  const indice = Object.fromEntries(COLUMNAS_COSTOS.map((c) => [c, encabezado.indexOf(c)])) as Record<ColumnaCostos, number>;
  const mensajes: Mensaje[] = [];
  const filas: Fila[] = [];

  for (let i = 1; i < lineas.length; i++) {
    const linea = i + 1;
    const texto = lineas[i];
    if (texto.trim() === '') {
      mensajes.push({ linea, texto: `Línea ${linea}: está vacía` });
      filas.push({ linea, clave: `\u0000vacía ${linea}`, ok: false, crudo: null });
      continue;
    }
    const campos = texto.split(';');
    const crudo = Object.fromEntries(
      COLUMNAS_COSTOS.map((c) => [c, (campos[indice[c]] ?? '').trim()])
    ) as Record<ColumnaCostos, string>;
    // La clave se arma igual con lo que haya en su lugar: así una fila rota frena a su comprobante
    const clave = [
      crudo.tipo,
      crudo.letra,
      enteroParaClave(crudo.punto_venta),
      enteroParaClave(crudo.numero),
      crudo.proveedor_cuit,
    ].join('|');
    if (campos.length !== encabezado.length) {
      mensajes.push({
        linea,
        texto: `Línea ${linea}: tiene ${campos.length} campos y el encabezado tiene ${encabezado.length}. Puede ser que un texto traiga un «;»`,
      });
      filas.push({ linea, clave, ok: false, crudo, desalineada: true });
      continue;
    }

    let ok = true;
    const error = (columna: ColumnaCostos, problema: string, conValor = true) => {
      ok = false;
      mensajes.push({
        linea,
        texto: conValor ? `Línea ${linea}, ${columna}: «${crudo[columna]}» ${problema}` : `Línea ${linea}, ${columna}: ${problema}`,
      });
    };
    const obligatorio = (columna: ColumnaCostos) => {
      if (crudo[columna] === '') {
        error(columna, 'falta el dato', false);
        return false;
      }
      return true;
    };

    // Los textos, por su largo
    for (const [columna, maximo] of Object.entries(LARGOS) as Array<[ColumnaCostos, number]>) {
      if (crudo[columna].length > maximo) {
        error(columna, `tiene ${crudo[columna].length} caracteres y el máximo es ${maximo}`, false);
      }
    }

    let tipo: TipoComprobante | null = null;
    if (obligatorio('tipo')) {
      if ((TIPOS_COMPROBANTE as readonly string[]).includes(crudo.tipo)) tipo = crudo.tipo as TipoComprobante;
      else error('tipo', 'no es FC, ND, NC ni RI');
    }
    const entero = (columna: ColumnaCostos, requerido: boolean, maximo: number | null, minimo = 0): number | null => {
      if (crudo[columna] === '') {
        if (requerido) obligatorio(columna);
        return null;
      }
      const problema = problemaEntero(crudo[columna], maximo, minimo);
      if (problema) {
        error(columna, problema);
        return null;
      }
      return Number(crudo[columna]);
    };
    const puntoVenta = entero('punto_venta', true, MAXIMO_INTEGER);
    const numero = entero('numero', true, null);
    const orden = entero('renglon', true, MAXIMO_INTEGER, 1);
    const intervencion = entero('intervencion', false, null);
    const requerimiento = entero('requerimiento', false, null);

    let fecha: string | null = null;
    if (obligatorio('fecha')) {
      const f = leerFecha(crudo.fecha, hoy);
      if ('problema' in f) error('fecha', f.problema);
      else fecha = f.valor;
    }

    const conProveedor = tipo !== null && tipo !== 'RI';
    if (crudo.proveedor_cuit === '') {
      if (conProveedor) obligatorio('proveedor_cuit');
    } else if (!/^\d{11}$/.test(crudo.proveedor_cuit)) {
      error('proveedor_cuit', 'tiene que tener 11 dígitos, sin guiones');
    }
    if (conProveedor) obligatorio('proveedor_nombre');
    obligatorio('descripcion');

    const decimal = (columna: ColumnaCostos, escala: number, cifras: number): string | null => {
      if (!obligatorio(columna)) return null;
      const d = leerDecimal(crudo[columna], escala, cifras);
      if ('problema' in d) {
        error(columna, d.problema);
        return null;
      }
      return d.valor;
    };
    const cantidad = decimal('cantidad', 3, 11);
    const costoUnitario = decimal('costo_unitario', 2, 12);
    const costoTotal = decimal('costo_total', 2, 12);
    if (cantidad !== null && esCero(cantidad)) error('cantidad', 'no puede ser 0');
    if (tipo === 'NC') {
      if (cantidad !== null && !esCero(cantidad) && !esNegativo(cantidad)) error('cantidad', 'tiene que ser negativa en una nota de crédito');
      if (costoTotal !== null && !esCero(costoTotal) && !esNegativo(costoTotal)) {
        error('costo_total', 'tiene que ser negativo en una nota de crédito');
      }
    }

    if (!ok) {
      filas.push({ linea, clave, ok: false, crudo });
      continue;
    }
    filas.push({
      linea,
      clave,
      ok: true,
      crudo,
      comprobante: {
        tipo: tipo!,
        letra: crudo.letra,
        puntoVenta: puntoVenta!,
        numero: numero!,
        fecha: fecha!,
        proveedorCodigo: crudo.proveedor_codigo || null,
        proveedorCuit: crudo.proveedor_cuit,
        proveedorNombre: crudo.proveedor_nombre || null,
      },
      renglon: {
        linea,
        orden: orden!,
        intervencion,
        requerimiento,
        articuloCodigo: crudo.articulo_codigo || null,
        descripcion: crudo.descripcion,
        cantidad: cantidad!,
        costoUnitario: costoUnitario!,
        costoTotal: costoTotal!,
      },
    });
  }

  // 3.4: cada comprobante, con sus filas aunque no estén juntas
  const grupos = new Map<string, Fila[]>();
  for (const fila of filas) {
    const grupo = grupos.get(fila.clave);
    if (grupo) grupo.push(fila);
    else grupos.set(fila.clave, [fila]);
  }

  const comprobantes: ComprobanteLeido[] = [];
  let conError = 0;
  for (const grupo of grupos.values()) {
    let ok = grupo.every((f) => f.ok);
    const primera = grupo[0];
    // Los datos del encabezado del comprobante, iguales en todas sus filas
    const base = grupo.find((f) => f.crudo && !f.desalineada);
    if (base) {
      for (const fila of grupo) {
        if (fila === base || !fila.crudo || fila.desalineada) continue;
        for (const columna of ['fecha', 'proveedor_codigo', 'proveedor_nombre'] as const) {
          if (fila.crudo[columna] !== base.crudo![columna]) {
            ok = false;
            mensajes.push({
              linea: fila.linea,
              texto: `Línea ${fila.linea}, ${columna}: «${fila.crudo[columna]}» no coincide con la línea ${base.linea} del mismo comprobante («${base.crudo![columna]}»)`,
            });
          }
        }
      }
    }
    // Un número de renglón, una sola vez
    const vistos = new Map<number, number>();
    for (const fila of grupo) {
      if (!fila.renglon) continue;
      const antes = vistos.get(fila.renglon.orden);
      if (antes !== undefined) {
        ok = false;
        mensajes.push({
          linea: fila.linea,
          texto: `Línea ${fila.linea}, renglon: el renglón ${fila.renglon.orden} ya está en la línea ${antes} del mismo comprobante`,
        });
      } else {
        vistos.set(fila.renglon.orden, fila.linea);
      }
    }
    if (!ok) {
      conError++;
      continue;
    }
    comprobantes.push({
      ...primera.comprobante!,
      linea: primera.linea,
      renglones: grupo.map((f) => f.renglon!).sort((a, b) => a.orden - b.orden),
    });
  }

  mensajes.sort((a, b) => a.linea - b.linea);
  return {
    rechazado: false,
    contenido,
    comprobantes,
    conError,
    errores: topeMensajes(mensajes.map((m) => m.texto)),
  };
}

const NOMBRES_TIPO: Record<TipoComprobante, string> = {
  FC: 'la factura',
  ND: 'la nota de débito',
  NC: 'la nota de crédito',
  RI: 'el remito interno',
};

/** El número como se lee en un comprobante: "A 0003-00001542". */
export function numeroComprobante(c: { letra: string; puntoVenta: number; numero: number }): string {
  const numero = `${String(c.puntoVenta).padStart(4, '0')}-${String(c.numero).padStart(8, '0')}`;
  return c.letra ? `${c.letra} ${numero}` : numero;
}

/** "la factura A 0003-00001542", para los mensajes. */
export function textoComprobante(c: { tipo: TipoComprobante; letra: string; puntoVenta: number; numero: number }): string {
  return `${NOMBRES_TIPO[c.tipo]} ${numeroComprobante(c)}`;
}
