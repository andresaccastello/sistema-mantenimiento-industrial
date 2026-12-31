/**
 * Lógica pura de repuestos, stock y pedidos
 * Según sección 6 de docs/etapas/etapa-r1-repuestos-stock.md
 */

import { formatCantidad, parsearId } from './formato';
import { normalizarTexto } from './maquinas';
import type { CuerpoMovimiento, CuerpoRepuesto } from '../api/tipos';

export type ColorEstadoStock = 'verde' | 'naranja' | 'rojo' | 'gris';

export interface InfoEstadoStock {
  etiqueta: string;
  color: ColorEstadoStock;
}

/**
 * Devuelve la etiqueta y el color del estado de stock de un repuesto.
 */
export function infoEstadoStock(estado?: string | null): InfoEstadoStock {
  switch (estado) {
    case 'OK':
      return { etiqueta: 'En stock', color: 'verde' };
    case 'BAJO':
      return { etiqueta: 'Bajo mínimo', color: 'naranja' };
    case 'SIN_STOCK':
      return { etiqueta: 'Sin stock', color: 'rojo' };
    case 'SIN_CONTROL':
      return { etiqueta: 'Sin control de stock', color: 'gris' };
    default:
      return { etiqueta: estado || '—', color: 'gris' };
  }
}

/**
 * Mapeo de color semántico a color de Mantine para badges.
 */
export function badgeColorStock(color: string): string {
  switch (color) {
    case 'verde':
      return 'green';
    case 'naranja':
      return 'orange';
    case 'rojo':
      return 'red';
    case 'amarillo':
      return 'yellow';
    case 'azul':
      return 'blue';
    default:
      return 'gray';
  }
}

export interface ResumenStock {
  total: number;
  bajo: number;
  sinStock: number;
}

/**
 * Cuenta solo los repuestos activos: total, bajo mínimo y sin stock.
 */
export function resumenStock(
  lista: Array<{ activo?: boolean; estado_stock?: string }>
): ResumenStock {
  let total = 0;
  let bajo = 0;
  let sinStock = 0;

  for (const r of lista) {
    if (r.activo === false) continue;
    total++;
    if (r.estado_stock === 'BAJO') bajo++;
    else if (r.estado_stock === 'SIN_STOCK') sinStock++;
  }

  return { total, bajo, sinStock };
}

/**
 * Valida la cantidad ingresada para un movimiento o consumo.
 * Devuelve el mensaje de error o null si es válida.
 */
export function validarCantidad(valor: unknown, maximo?: number | null): string | null {
  if (valor === null || valor === undefined || String(valor).trim() === '') {
    return 'Ingresá una cantidad.';
  }

  const str = String(valor).trim().replace(',', '.');
  const n = Number(str);

  if (isNaN(n) || n <= 0) {
    return 'Tiene que ser mayor que cero.';
  }

  const partes = str.split('.');
  if (partes.length > 1 && partes[1].length > 3) {
    return 'Hasta tres decimales.';
  }

  if (maximo !== undefined && maximo !== null && n > maximo) {
    return `Hay ${formatCantidad(maximo)} en stock.`;
  }

  return null;
}

/**
 * Valida el costo ingresado.
 * Devuelve el mensaje de error o null si es válido (o vacío).
 */
export function validarCosto(valor: unknown): string | null {
  if (valor === null || valor === undefined || String(valor).trim() === '') {
    return null;
  }

  const str = String(valor).trim().replace(',', '.');
  const n = Number(str);

  if (isNaN(n)) {
    return null;
  }

  if (n < 0) {
    return 'No puede ser negativo.';
  }

  const partes = str.split('.');
  if (partes.length > 1 && partes[1].length > 2) {
    return 'Hasta dos decimales.';
  }

  return null;
}

/** `reposicion`: qué falta y qué va a faltar (CO7, 1). `costos`: la pestaña "Costos recibidos" (CO2, 5.1), solo con la función habilitada. */
export type VistaRepuestos = 'repuestos' | 'reposicion' | 'pedidos' | 'proveedores' | 'costos';

/** Una vista válida, o 'repuestos'. */
export function vistaRepuestos(valor: string | null | undefined): VistaRepuestos {
  return valor === 'reposicion' || valor === 'pedidos' || valor === 'proveedores' || valor === 'costos' ? valor : 'repuestos';
}

/** CO2, 5.1: con la función apagada, "Costos recibidos" no existe y se ve la lista de repuestos. */
export function vistaRepuestosVisible(vista: VistaRepuestos, comprasHabilitado: boolean): VistaRepuestos {
  return vista === 'costos' && !comprasHabilitado ? 'repuestos' : vista;
}
export type EstadoStockFiltro = 'todos' | 'OK' | 'BAJO' | 'SIN_STOCK' | 'SIN_CONTROL';

export interface FiltrosRepuestos {
  vista: VistaRepuestos;
  q: string;
  estado: EstadoStockFiltro;
  proveedor: number | null;
  inactivos: boolean;
  cerrados: boolean;
}

export const FILTROS_REPUESTOS_POR_DEFECTO: FiltrosRepuestos = {
  vista: 'repuestos',
  q: '',
  estado: 'todos',
  proveedor: null,
  inactivos: false,
  cerrados: false,
};

/**
 * Lee los filtros de la pantalla de Repuestos desde URLSearchParams o string.
 * Un valor inválido vuelve a su valor por omisión.
 */
export function leerFiltrosRepuestos(input?: URLSearchParams | string | null): FiltrosRepuestos {
  const params =
    typeof input === 'string'
      ? new URLSearchParams(input.startsWith('?') ? input.slice(1) : input)
      : input ?? new URLSearchParams();

  const rawVista = params.get('vista');
  const vista = vistaRepuestos(rawVista);

  const rawQ = params.get('q');
  const q = rawQ ? rawQ.trim() : '';

  const rawEstado = params.get('estado');
  const estado: EstadoStockFiltro =
    rawEstado === 'OK' ||
    rawEstado === 'BAJO' ||
    rawEstado === 'SIN_STOCK' ||
    rawEstado === 'SIN_CONTROL'
      ? rawEstado
      : 'todos';

  const rawProveedor = params.get('proveedor');
  const proveedor = parsearId(rawProveedor);

  const inactivos = params.get('inactivos') === '1';
  const cerrados = params.get('cerrados') === '1';

  return {
    vista,
    q,
    estado,
    proveedor,
    inactivos,
    cerrados,
  };
}

/**
 * Escribe los filtros de Repuestos en URLSearchParams, omitiendo valores por omisión.
 */
export function escribirFiltrosRepuestos(filtros: FiltrosRepuestos): URLSearchParams {
  const params = new URLSearchParams();

  if (filtros.vista && filtros.vista !== 'repuestos') {
    params.set('vista', filtros.vista);
  }

  if (filtros.q && filtros.q.trim()) {
    params.set('q', filtros.q.trim());
  }

  if (filtros.estado && filtros.estado !== 'todos') {
    params.set('estado', filtros.estado);
  }

  if (filtros.proveedor !== null && filtros.proveedor !== undefined && filtros.proveedor > 0) {
    params.set('proveedor', String(filtros.proveedor));
  }

  if (filtros.inactivos) {
    params.set('inactivos', '1');
  }

  if (filtros.cerrados) {
    params.set('cerrados', '1');
  }

  return params;
}

export interface RepuestoFiltrable {
  id: number;
  codigo?: string | null;
  /** CO1: el código del sistema contable. */
  codigo_externo?: string | null;
  nombre: string;
  ubicacion?: string | null;
  activo?: boolean;
  estado_stock?: string;
  proveedor_id?: number | null;
  proveedor?: { id: number; nombre?: string } | null;
}

/**
 * Filtra la lista de repuestos según los filtros especificados.
 */
export function filtrarRepuestos<T extends RepuestoFiltrable>(
  lista: T[],
  filtros: FiltrosRepuestos
): T[] {
  const normTexto = normalizarTexto(filtros.q);

  return lista.filter((r) => {
    // 1. Inactivos: sin inactivos, solo los activos
    if (!filtros.inactivos && r.activo === false) {
      return false;
    }

    // 2. Texto: busca en código, código del sistema contable, nombre y ubicación
    if (normTexto.length > 0) {
      const enCodigo = r.codigo ? normalizarTexto(r.codigo).includes(normTexto) : false;
      const enCodigoExterno = r.codigo_externo ? normalizarTexto(r.codigo_externo).includes(normTexto) : false;
      const enNombre = normalizarTexto(r.nombre).includes(normTexto);
      const enUbicacion = r.ubicacion ? normalizarTexto(r.ubicacion).includes(normTexto) : false;
      if (!enCodigo && !enCodigoExterno && !enNombre && !enUbicacion) {
        return false;
      }
    }

    // 3. Estado de stock
    if (filtros.estado !== 'todos' && r.estado_stock !== filtros.estado) {
      return false;
    }

    // 4. Proveedor
    if (filtros.proveedor !== null) {
      const provId = r.proveedor_id ?? r.proveedor?.id ?? null;
      if (provId !== filtros.proveedor) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Devuelve el día local como YYYY-MM-DD.
 */
export function hoyLocal(ahora?: Date | string | number): string {
  const d = ahora
    ? typeof ahora === 'string' || typeof ahora === 'number'
      ? new Date(ahora)
      : ahora
    : new Date();

  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

export interface InfoPedido {
  etiqueta: string;
  color: string;
  plazo: string | null;
  atrasado: boolean;
}

/**
 * Devuelve información visual y de plazo de un pedido de repuesto.
 */
export function infoPedido(
  pedido: { estado: string; esperado_para?: string | null; tipo?: string },
  hoyInput?: Date | string
): InfoPedido {
  let etiqueta: string;
  let color: string;

  switch (pedido.estado) {
    case 'PENDIENTE':
      etiqueta = 'Por pedir';
      color = 'amarillo';
      break;
    case 'PEDIDO':
      etiqueta = 'Pedido';
      color = 'azul';
      break;
    case 'RECIBIDO':
      etiqueta = 'Recibido';
      color = 'verde';
      break;
    case 'CANCELADO':
      etiqueta = 'Cancelado';
      color = 'gris';
      break;
    default:
      etiqueta = pedido.estado;
      color = 'gris';
  }

  // Cerrados: plazo es null y atrasado es false
  if (pedido.estado === 'RECIBIDO' || pedido.estado === 'CANCELADO') {
    return {
      etiqueta,
      color,
      plazo: null,
      atrasado: false,
    };
  }

  // Abiertos
  if (!pedido.esperado_para) {
    return {
      etiqueta,
      color,
      plazo: 'Sin fecha prevista',
      atrasado: false,
    };
  }

  const hoyStr =
    typeof hoyInput === 'string'
      ? hoyInput
      : hoyInput instanceof Date
        ? hoyLocal(hoyInput)
        : hoyLocal();

  const [hy, hm, hd] = hoyStr.split('-').map(Number);
  const [ey, em, ed] = pedido.esperado_para.split('-').map(Number);

  const utcHoy = Date.UTC(hy, hm - 1, hd);
  const utcEsp = Date.UTC(ey, em - 1, ed);

  const diffDias = Math.round((utcHoy - utcEsp) / 86400000);

  if (diffDias > 0) {
    const textoAtraso = diffDias === 1 ? 'Atrasado 1 día' : `Atrasado ${diffDias} días`;
    return {
      etiqueta,
      color,
      plazo: textoAtraso,
      atrasado: true,
    };
  }

  if (diffDias === 0) {
    return {
      etiqueta,
      color,
      // CO6, 4.1: un servicio no llega
      plazo: pedido.tipo === 'SERVICIO' ? 'Para hoy' : 'Llega hoy',
      atrasado: false,
    };
  }

  const diaPad = String(ed).padStart(2, '0');
  const mesPad = String(em).padStart(2, '0');
  return {
    etiqueta,
    color,
    plazo: `Para el ${diaPad}/${mesPad}/${ey}`,
    atrasado: false,
  };
}

export interface TextoMovimiento {
  etiqueta: string;
  cantidad: string;
}

/**
 * Devuelve la etiqueta y el texto de cantidad (con signo) de un movimiento de stock.
 */
export function textoMovimiento(movimiento: {
  tipo: string;
  delta?: number | null;
  cantidad?: number | null;
}): TextoMovimiento {
  let etiqueta: string;
  switch (movimiento.tipo) {
    case 'INGRESO':
      etiqueta = 'Ingreso';
      break;
    case 'EGRESO':
      etiqueta = 'Egreso';
      break;
    case 'AJUSTE':
      etiqueta = 'Ajuste';
      break;
    case 'DEVOLUCION':
      etiqueta = 'Devolución';
      break;
    default:
      etiqueta = movimiento.tipo;
  }

  let cantidadTexto: string;

  if (movimiento.delta !== undefined && movimiento.delta !== null) {
    const d = Number(movimiento.delta);
    if (d > 0) {
      cantidadTexto = `+${formatCantidad(d)}`;
    } else if (d < 0) {
      cantidadTexto = `\u2212${formatCantidad(Math.abs(d))}`;
    } else {
      cantidadTexto = formatCantidad(0);
    }
  } else {
    // Fila vieja sin delta
    const cant =
      movimiento.cantidad !== undefined && movimiento.cantidad !== null
        ? Number(movimiento.cantidad)
        : null;
    if (movimiento.tipo === 'INGRESO') {
      cantidadTexto = `+${formatCantidad(cant)}`;
    } else if (movimiento.tipo === 'EGRESO') {
      cantidadTexto = `\u2212${formatCantidad(cant)}`;
    } else {
      cantidadTexto = formatCantidad(cant);
    }
  }

  return {
    etiqueta,
    cantidad: cantidadTexto,
  };
}

export type TipoMovimientoManual = 'INGRESO' | 'EGRESO' | 'AJUSTE';

export interface CamposMovimientoManual {
  cantidad?: number;
  cantidad_contada?: number;
  costo_unitario?: number | null;
  proveedor_id?: number | null;
  comprobante?: string | null;
  observacion?: string | null;
  motivo?: string | null;
}

/**
 * Arma el cuerpo del JSON para el registro manual de movimientos de stock
 * según la sección 1.4 de la etapa R1.1.
 *
 * Si falta un dato obligatorio del tipo (la cantidad, la cantidad contada o el
 * motivo), lanza un error en vez de armar un cuerpo incompleto. El diálogo los
 * valida antes de llamarla.
 */
export function cuerpoMovimiento(
  tipo: TipoMovimientoManual,
  campos: CamposMovimientoManual
): CuerpoMovimiento {
  const obs =
    campos.observacion !== undefined && campos.observacion !== null
      ? campos.observacion
      : campos.motivo !== undefined && campos.motivo !== null
        ? campos.motivo
        : undefined;

  if (tipo === 'INGRESO') {
    if (campos.cantidad === undefined) {
      throw new Error('Falta la cantidad del ingreso.');
    }
    const res: CuerpoMovimiento = {
      tipo: 'INGRESO',
      cantidad: campos.cantidad,
    };
    if (campos.costo_unitario !== undefined && campos.costo_unitario !== null) {
      res.costo_unitario = campos.costo_unitario;
    }
    if (campos.proveedor_id !== undefined && campos.proveedor_id !== null) {
      res.proveedor_id = campos.proveedor_id;
    }
    if (campos.comprobante !== undefined && campos.comprobante !== null && campos.comprobante !== '') {
      res.comprobante = campos.comprobante;
    }
    if (obs !== undefined && obs !== '') {
      res.observacion = obs;
    }
    return res;
  }

  if (obs === undefined) {
    throw new Error('Falta el motivo del movimiento.');
  }

  if (tipo === 'EGRESO') {
    if (campos.cantidad === undefined) {
      throw new Error('Falta la cantidad del egreso.');
    }
    return {
      tipo: 'EGRESO',
      cantidad: campos.cantidad,
      observacion: obs,
    };
  }

  // AJUSTE
  const contada = campos.cantidad_contada !== undefined ? campos.cantidad_contada : campos.cantidad;
  if (contada === undefined) {
    throw new Error('Falta la cantidad contada del ajuste.');
  }
  return {
    tipo: 'AJUSTE',
    cantidad_contada: contada,
    observacion: obs,
  };
}

const ETIQUETAS_ORIGEN_COSTO: Record<string, string> = {
  MIGRACION: 'Carga inicial',
  ALTA: 'Alta',
  EDICION: 'Edición',
  INGRESO: 'Ingreso',
  CONSUMO: 'Consumo',
  COMPROBANTE: 'Comprobante',
};

/**
 * Etiqueta del origen de un cambio de costo. Un valor desconocido sale tal cual.
 */
export function etiquetaOrigenCosto(origen: string): string {
  return Object.prototype.hasOwnProperty.call(ETIQUETAS_ORIGEN_COSTO, origen)
    ? ETIQUETAS_ORIGEN_COSTO[origen]
    : origen;
}


/** Los campos del formulario de un repuesto, tal como los tiene el diálogo. */
export interface FormularioRepuesto {
  nombre: string;
  codigo: string;
  /** CO1: el código del sistema contable. Sin el campo, no se manda. */
  codigoExterno?: string;
  unidad: string;
  llevaStock: boolean;
  stockInicial: number | string | null;
  stockMinimo: number | string | null;
  costoUnitario: number | string | null;
  proveedorId: string | null;
  ubicacion: string;
  descripcion: string;
}

/**
 * El cuerpo del alta (`esAlta`) o de la edición de un repuesto. `stock_inicial` va solo en el
 * alta y solo con control de stock: sin control, la API rechaza el campo aunque sea 0.
 */
export function cuerpoRepuesto(f: FormularioRepuesto, esAlta: boolean): CuerpoRepuesto {
  const lleno = (v: number | string | null) => v !== '' && v !== null;
  const cuerpo: CuerpoRepuesto = {
    nombre: f.nombre.trim(),
    codigo: f.codigo.trim() ? f.codigo.trim() : null,
    unidad: f.unidad.trim() || 'unidad',
    lleva_stock: f.llevaStock,
    stock_minimo: f.llevaStock && lleno(f.stockMinimo) ? Number(f.stockMinimo) : null,
    costo_unitario: lleno(f.costoUnitario) ? Number(f.costoUnitario) : null,
    proveedor_id: f.proveedorId ? Number(f.proveedorId) : null,
    ubicacion: f.ubicacion.trim() ? f.ubicacion.trim() : null,
    descripcion: f.descripcion.trim() ? f.descripcion.trim() : null,
  };
  if (f.codigoExterno !== undefined) {
    cuerpo.codigo_externo = f.codigoExterno.trim() ? f.codigoExterno.trim() : null;
  }
  if (esAlta && f.llevaStock) {
    cuerpo.stock_inicial = lleno(f.stockInicial) ? Number(f.stockInicial) : 0;
  }
  return cuerpo;
}
