/**
 * Etapa CO1, 3.8: el mail de la solicitud de compra. Puro: arma asunto, texto y HTML, que se
 * guardan al crear la solicitud. Sin links al sistema: compras no entra.
 */
import { cantidadCsv, fechaCsv } from './csvSolicitud.ts';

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
}

export interface DatosMail {
  solicitud: number;
  intervencion: number;
  maquinaCodigo: string | null;
  maquinaNombre: string;
  sector: string;
  solicitante: string;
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

export function armarMailSolicitud(d: DatosMail): MailArmado {
  const maquina = textoMaquina(d.maquinaCodigo, d.maquinaNombre);
  const asunto = `Solicitud de compra N.º ${d.solicitud} — Intervención N.º ${d.intervencion} — ${d.maquinaCodigo ?? d.maquinaNombre}`;
  const avisoIntervencion = (numero: string) =>
    `Al cargar la orden de compra, anotá el número de intervención: ${numero}. Sirve para que la factura se asocie sola.`;
  const avisoAdjunto =
    'El archivo adjunto se importa en el sistema contable. Importalo como llegó, sin abrirlo y guardarlo en Excel.';

  // --- Texto ---
  const lineas: string[] = [
    `Solicitud de compra N.º ${d.solicitud}`,
    `Intervención N.º ${d.intervencion}`,
    '',
    `Pide: ${d.solicitante}`,
    `Máquina: ${maquina}`,
    `Sector: ${d.sector}`,
    '',
    'Qué se necesita:',
  ];
  d.renglones.forEach((r, i) => {
    lineas.push(`${i + 1}. ${que(r)}: ${cantidadConUnidad(r)}`);
    lineas.push(`   Código en el sistema contable: ${r.articuloCodigo ?? SIN_CODIGO}`);
    if (r.proveedorNombre) lineas.push(`   Proveedor sugerido: ${r.proveedorNombre}`);
    if (r.necesarioPara) lineas.push(`   Para cuándo: ${fechaCsv(r.necesarioPara)}`);
    if (r.observacion) lineas.push(`   Observación: ${r.observacion}`);
  });
  if (d.observacionGeneral) {
    lineas.push('', `Observación: ${d.observacionGeneral}`);
  }
  lineas.push('', avisoIntervencion(String(d.intervencion)), '', avisoAdjunto, '', `— ${d.firma}`);
  const texto = lineas.join('\n');

  // --- HTML ---
  const celda = (s: string) => `<td style="border:1px solid #ccc;padding:4px 8px;vertical-align:top">${s}</td>`;
  const encabezado = (s: string) => `<th style="border:1px solid #ccc;padding:4px 8px;text-align:left">${s}</th>`;
  const filas = d.renglones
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
  const html = [
    `<p><strong>Solicitud de compra N.º ${d.solicitud}</strong><br />Intervención N.º ${d.intervencion}</p>`,
    `<p>Pide: ${escaparHtml(d.solicitante)}<br />Máquina: ${escaparHtml(maquina)}<br />Sector: ${escaparHtml(d.sector)}</p>`,
    '<table style="border-collapse:collapse">',
    '<thead><tr>',
    ['N.º', 'Qué', 'Cantidad', 'Código en el sistema contable', 'Proveedor sugerido', 'Para cuándo', 'Observación']
      .map(encabezado)
      .join(''),
    '</tr></thead>',
    `<tbody>${filas}</tbody>`,
    '</table>',
    d.observacionGeneral ? `<p>Observación: ${escaparHtml(d.observacionGeneral)}</p>` : '',
    `<p>${escaparHtml(avisoIntervencion('§')).replace('§', `<strong>${d.intervencion}</strong>`)}</p>`,
    `<p>${escaparHtml(avisoAdjunto)}</p>`,
    `<p>— ${escaparHtml(d.firma)}</p>`,
  ].join('');

  return { asunto, texto, html };
}
