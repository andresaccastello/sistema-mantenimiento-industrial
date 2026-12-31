/**
 * Etapa CO1, 3.8 y 8.1: el mail del requerimiento de materiales (en el código, la solicitud de compra).
 * Puro: arma asunto, texto y HTML, que se guardan al crear la solicitud. Sin links al sistema:
 * administración no entra. La marca de reenvío (8.2) se pone al mandarlo, sobre lo guardado.
 */
import { cantidadCsv, fechaCsv, horasEnTexto, type TrabajoRealizado } from './csvSolicitud.ts';

export interface RenglonMail {
  tipo: 'MATERIAL' | 'SERVICIO';
  descripcion: string;
  cantidad: number;
  unidad: string | null;
  articuloCodigo: string | null;
  proveedorNombre: string | null;
  /** YYYY-MM-DD o null. */
  necesarioPara: string | null;
  observacion: string | null;
  /** CO5 (D-051): ya se hizo; va en su propia parte, no en lo que hay que conseguir. */
  realizado?: TrabajoRealizado;
}

/** De dónde sale el pedido: una intervención con su máquina, o nada de eso si es para stock (D-054). */
interface OrigenIntervencion {
  intervencion: number;
  maquinaCodigo: string | null;
  maquinaNombre: string;
  sector: string;
  /** CO6, 4.1: para qué es: la falla, o el trabajo de una preventiva. */
  trabajo?: { preventivo: boolean; descripcion: string };
}

interface OrigenStock {
  intervencion: null;
}

export type DatosMail = DatosComunes & (OrigenIntervencion | OrigenStock);

interface DatosComunes {
  solicitud: number;
  solicitante: string;
  /** Con email, la respuesta al mail le llega a quien lo pidió. */
  solicitanteConEmail: boolean;
  observacionGeneral: string | null;
  renglones: RenglonMail[];
  /** Como en los avisos: el nombre de la empresa o, si no, el del sistema. */
  firma: string;
}

export interface MailArmado {
  asunto: string;
  texto: string;
  html: string;
}

function escaparHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** "PIN-01 Pintadora 1"; sin código, solo el nombre. */
export function textoMaquina(codigo: string | null, nombre: string): string {
  return codigo ? `${codigo} ${nombre}` : nombre;
}

function cantidadConUnidad(r: RenglonMail): string {
  const cantidad = cantidadCsv(r.cantidad);
  return r.unidad ? `${cantidad} (${r.unidad})` : cantidad;
}

function que(r: RenglonMail): string {
  return r.tipo === 'SERVICIO' ? `${r.descripcion} (servicio de un tercero)` : r.descripcion;
}

const SIN_CODIGO = 'sin código';

/** CO5, 2.1: "Rodríguez Electricidad, 28/12/2026, 5 horas: cambio de contactor." */
export function textoRealizado(t: TrabajoRealizado, descripcion: string): string {
  const cuando = [t.por, fechaCsv(t.fecha), ...(t.horas === null ? [] : [horasEnTexto(t.horas)])].join(', ');
  return `${cuando}: ${descripcion}${/[.!?]$/.test(descripcion) ? '' : '.'}`;
}

/** CO6, 4.1: "Requerimiento de servicio", según todos sus renglones. */
export function nombreRequerimiento(renglones: readonly { tipo: 'MATERIAL' | 'SERVICIO' }[]): string {
  const servicios = renglones.some((r) => r.tipo === 'SERVICIO');
  if (!servicios) return 'Requerimiento de materiales';
  return renglones.some((r) => r.tipo === 'MATERIAL') ? 'Requerimiento de materiales y servicios' : 'Requerimiento de servicio';
}

const MAXIMO_TRABAJO = 300;

/** "Falla: Pierde aceite", en un solo renglón y cortada en 300 caracteres. */
function textoTrabajo(t: NonNullable<OrigenIntervencion['trabajo']>): string {
  const d = t.descripcion.replace(/\s+/g, ' ').trim();
  const letras = [...d];
  const corta = letras.length > MAXIMO_TRABAJO ? `${letras.slice(0, MAXIMO_TRABAJO - 1).join('').trimEnd()}…` : d;
  return `${t.preventivo ? 'Trabajo' : 'Falla'}: ${corta}`;
}

const TITULO_REALIZADOS = 'Trabajos ya realizados: no hay que contratarlos';

export function armarMailSolicitud(d: DatosMail): MailArmado {
  const porConseguir = d.renglones.filter((r) => !r.realizado);
  const realizados = d.renglones.filter((r) => r.realizado);
  // CO5, 2.2: si todo está hecho, no se pide nada
  const paraStock = d.intervencion === null;
  const titulo = `${
    paraStock ? 'Requerimiento para stock' : porConseguir.length === 0 ? 'Trabajo ya realizado' : nombreRequerimiento(d.renglones)
  } N.º ${d.solicitud}`;
  const asunto = paraStock ? titulo : `${titulo} — Intervención N.º ${d.intervencion} — ${d.maquinaCodigo ?? d.maquinaNombre}`;
  // El número que tiene que volver en la factura: el de la intervención o, para stock, el del requerimiento
  const numeroFactura = String(paraStock ? d.solicitud : d.intervencion);
  const avisoNumero = (numero: string) =>
    paraStock
      ? `Es para reponer stock: no lleva número de intervención. Al cargar la factura, anotá el requerimiento ${numero}.`
      : `Al cargarlo en el sistema contable, anotá el número de intervención: ${numero}. Sirve para que el costo se asocie solo.`;
  const avisoAdjunto =
    'El archivo adjunto se importa en el sistema contable. Importalo como llegó, sin abrirlo y guardarlo en Excel.';
  // CO4, 4.4: a quién consultar
  const avisoConsultas = d.solicitanteConEmail
    ? `Si tenés una consulta, respondé este mail: le llega a ${d.solicitante}, que hizo el pedido.`
    : `No respondas este mail, porque nadie lo lee. Por consultas, hablá con ${d.solicitante}, que hizo el pedido.`;

  const avisoFactura = (numero: string) =>
    realizados.length === 1
      ? `Cuando llegue la factura, cargala con la ${numero}.`
      : `Cuando lleguen las facturas, cargalas con la ${numero}.`;
  const numeroIntervencion = `intervención N.º ${d.intervencion}`;

  // --- Texto ---
  const lineas: string[] = paraStock
    ? [titulo, '', `Pide: ${d.solicitante}`, avisoNumero(numeroFactura)]
    : [
        titulo,
        `Intervención N.º ${d.intervencion}`,
        '',
        `Pide: ${d.solicitante}`,
        `Máquina: ${textoMaquina(d.maquinaCodigo, d.maquinaNombre)}`,
        ...(d.trabajo ? [textoTrabajo(d.trabajo)] : []),
        `Sector: ${d.sector}`,
      ];
  if (porConseguir.length > 0) lineas.push('', 'Qué se necesita:');
  porConseguir.forEach((r, i) => {
    lineas.push(`${i + 1}. ${que(r)}: ${cantidadConUnidad(r)}`);
    lineas.push(`   Código en el sistema contable: ${r.articuloCodigo ?? SIN_CODIGO}`);
    if (r.proveedorNombre) lineas.push(`   Proveedor sugerido: ${r.proveedorNombre}`);
    if (r.necesarioPara) lineas.push(`   Para cuándo: ${fechaCsv(r.necesarioPara)}`);
    if (r.observacion) lineas.push(`   Observación: ${r.observacion}`);
  });
  if (realizados.length > 0) {
    lineas.push('', `${TITULO_REALIZADOS}`);
    for (const r of realizados) {
      lineas.push(textoRealizado(r.realizado!, r.descripcion));
      if (r.observacion) lineas.push(`   Observación: ${r.observacion}`);
    }
    lineas.push(avisoFactura(numeroIntervencion));
  }
  if (d.observacionGeneral) {
    lineas.push('', `Observación: ${d.observacionGeneral}`);
  }
  if (porConseguir.length > 0 && !paraStock) lineas.push('', avisoNumero(numeroFactura));
  lineas.push('', avisoAdjunto, '', avisoConsultas, '', `— ${d.firma}`);
  const texto = lineas.join('\n');

  // --- HTML ---
  const celda = (s: string) => `<td style="border:1px solid #ccc;padding:4px 8px;vertical-align:top">${s}</td>`;
  const encabezado = (s: string) => `<th style="border:1px solid #ccc;padding:4px 8px;text-align:left">${s}</th>`;
  const filas = porConseguir
    .map((r, i) =>
      [
        '<tr>',
        celda(String(i + 1)),
        celda(escaparHtml(que(r))),
        celda(escaparHtml(cantidadConUnidad(r))),
        celda(escaparHtml(r.articuloCodigo ?? SIN_CODIGO)),
        celda(escaparHtml(r.proveedorNombre ?? '')),
        celda(escaparHtml(r.necesarioPara ? fechaCsv(r.necesarioPara) : '')),
        celda(escaparHtml(r.observacion ?? '')),
        '</tr>',
      ].join('')
    )
    .join('');
  const tabla = [
    '<table style="border-collapse:collapse">',
    '<thead><tr>',
    ['N.º', 'Qué', 'Cantidad', 'Código en el sistema contable', 'Proveedor sugerido', 'Para cuándo', 'Observación']
      .map(encabezado)
      .join(''),
    '</tr></thead>',
    `<tbody>${filas}</tbody>`,
    '</table>',
  ].join('');
  const parteRealizados = [
    `<p><strong>${TITULO_REALIZADOS}</strong><br />`,
    ...realizados.map(
      (r) =>
        `${escaparHtml(textoRealizado(r.realizado!, r.descripcion))}<br />` +
        (r.observacion ? `Observación: ${escaparHtml(r.observacion)}<br />` : '')
    ),
    `${escaparHtml(avisoFactura('§')).replace('§', `<strong>${numeroIntervencion}</strong>`)}</p>`,
  ].join('');
  const avisoNumeroHtml = escaparHtml(avisoNumero('§')).replace('§', `<strong>${numeroFactura}</strong>`);
  const encabezadoHtml = paraStock
    ? [`<p><strong>${titulo}</strong></p>`, `<p>Pide: ${escaparHtml(d.solicitante)}<br />${avisoNumeroHtml}</p>`]
    : [
        `<p><strong>${titulo}</strong><br />Intervención N.º ${d.intervencion}</p>`,
        `<p>Pide: ${escaparHtml(d.solicitante)}<br />Máquina: ${escaparHtml(textoMaquina(d.maquinaCodigo, d.maquinaNombre))}<br />${d.trabajo ? `${escaparHtml(textoTrabajo(d.trabajo))}<br />` : ''}Sector: ${escaparHtml(d.sector)}</p>`,
      ];
  const html = [
    ...encabezadoHtml,
    porConseguir.length > 0 ? tabla : '',
    realizados.length > 0 ? parteRealizados : '',
    d.observacionGeneral ? `<p>Observación: ${escaparHtml(d.observacionGeneral)}</p>` : '',
    porConseguir.length > 0 && !paraStock ? `<p>${avisoNumeroHtml}</p>` : '',
    `<p>${escaparHtml(avisoAdjunto)}</p>`,
    `<p style="color:#666;font-size:12px">${escaparHtml(avisoConsultas)}</p>`,
    `<p>— ${escaparHtml(d.firma)}</p>`,
  ].join('');

  return { asunto, texto, html };
}

/** CO1, 8.2: lo que va arriba de un reenvío. */
export function avisoReenvio(solicitud: number): string {
  return `Es el mismo requerimiento N.º ${solicitud} que ya te mandamos. Si ya lo cargaste, ignorá este mail.`;
}

/**
 * CO1, 8.2: un reenvío de uno que ya salió se distingue: el asunto empieza con "[Reenvío] " y el
 * texto y el HTML llevan el aviso arriba. Lo demás es lo guardado.
 */
export function marcarReenvio(mail: MailArmado, solicitud: number): MailArmado {
  const aviso = avisoReenvio(solicitud);
  return {
    asunto: `[Reenvío] ${mail.asunto}`,
    texto: `${aviso}\n\n${mail.texto}`,
    html: `<p><strong>${escaparHtml(aviso)}</strong></p>${mail.html}`,
  };
}
