/**
 * FT1: las fotos de una intervención (D-044). Las mismas reglas que la API: hasta 5 por
 * intervención, solo JPEG, PNG o WEBP, y hasta 10 MB después de achicarlas.
 * La cola de subida: primero se guarda el reporte y después suben las fotos, una por una; si una
 * falla, el reporte queda guardado igual y se puede reintentar (1.2, 4.2).
 */

export const MAXIMO_FOTOS = 5;

/** 10 MB (10.485.760 bytes), después de achicarla */
export const TAMANO_MAXIMO_FOTO = 10 * 1024 * 1024;

export const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** En el celular ofrece la cámara y la galería; con `capture`, solo la cámara (4.1). */
export const ACEPTA_FOTOS = 'image/*';

/** Una URL de subida a la que le queda menos que esto se pide de nuevo, como en MQ2. */
export const MARGEN_EXPIRA_MS = 30 * 1000;

/** Lo que la cola necesita de un archivo: un File lo cumple. */
export interface ArchivoFoto {
  name: string;
  type: string;
  size: number;
}

/**
 * Las fotos elegidas más las nuevas, sin pasar de `lugares`. Las que no son imágenes o no entran
 * quedan afuera, con el mensaje.
 */
export function agregarFotos<A extends ArchivoFoto>(
  elegidas: A[],
  nuevas: A[],
  lugares: number = MAXIMO_FOTOS
): { fotos: A[]; error: string | null } {
  const imagenes = nuevas.filter((a) => a.type.startsWith('image/'));
  const libres = Math.max(0, lugares - elegidas.length);
  const fotos = [...elegidas, ...imagenes.slice(0, libres)];
  if (imagenes.length < nuevas.length) return { fotos, error: 'Solo se pueden agregar fotos.' };
  if (imagenes.length > libres) {
    return { fotos, error: lugares === 1 ? 'Entra 1 foto más.' : `Podés agregar hasta ${lugares} fotos.` };
  }
  return { fotos, error: null };
}

/** null si la foto ya achicada se puede subir; si no, el mensaje. */
export function errorFotoLista(archivo: ArchivoFoto): string | null {
  if (!(TIPOS_FOTO as readonly string[]).includes(archivo.type)) {
    return 'Ese formato de foto no se puede subir: solo JPEG, PNG o WEBP.';
  }
  if (archivo.size <= 0) return 'La foto está vacía.';
  if (archivo.size > TAMANO_MAXIMO_FOTO) return 'La foto pesa más de 10 MB.';
  return null;
}

// -------------------------------------------------------------
// La cola
// -------------------------------------------------------------

export type EstadoFotoEnCola = 'esperando' | 'subiendo' | 'lista' | 'fallida';

export interface PedidoSubida {
  id: number;
  url_subida: string;
  expira_en: string;
}

export interface FotoEnCola<A extends ArchivoFoto = ArchivoFoto> {
  /** Para la key de React */
  local: number;
  archivo: A;
  estado: EstadoFotoEnCola;
  error: string | null;
  /** La foto achicada: se achica una sola vez, aunque se reintente. */
  preparada: A | null;
  /** El pedido de subida: se reusa si la URL sigue vigente. */
  pedido: PedidoSubida | null;
}

export interface DependenciasCola<A extends ArchivoFoto> {
  achicar: (archivo: A) => Promise<A>;
  pedirSubida: (archivo: A) => Promise<PedidoSubida>;
  subir: (url: string, archivo: A) => Promise<void>;
  confirmar: (fotoId: number) => Promise<void>;
  /** Borra una fila PENDIENTE propia, para que no ocupe uno de los 5 lugares. */
  borrar: (fotoId: number) => Promise<void>;
  /** El mensaje de un error de la API. */
  mensaje: (error: unknown) => string;
  ahora?: () => number;
}

export const MENSAJE_SUBIDA_FALLIDA = 'No se pudo subir la foto. Revisá la conexión y reintentá.';

export function armarCola<A extends ArchivoFoto>(archivos: A[]): FotoEnCola<A>[] {
  return archivos.map((archivo, i) => ({
    local: i + 1,
    archivo,
    estado: 'esperando',
    error: null,
    preparada: null,
    pedido: null,
  }));
}

const codigo = (error: unknown) =>
  typeof error === 'object' && error !== null && 'codigo' in error ? String((error as { codigo: unknown }).codigo) : null;

/** Sube una foto: achica, pide la subida (o reusa la vigente), hace el PUT y confirma. */
export async function subirFoto<A extends ArchivoFoto>(item: FotoEnCola<A>, deps: DependenciasCola<A>): Promise<FotoEnCola<A>> {
  const ahora = deps.ahora ?? Date.now;
  const fallar = (error: string, cambios: Partial<FotoEnCola<A>> = {}): FotoEnCola<A> => ({
    ...item,
    ...cambios,
    estado: 'fallida',
    error,
  });

  // 1. Achicada, una sola vez; si el navegador no la puede leer, va como está
  let preparada = item.preparada;
  if (!preparada) {
    try {
      preparada = await deps.achicar(item.archivo);
    } catch {
      preparada = item.archivo;
    }
  }
  const errorFoto = errorFotoLista(preparada);
  if (errorFoto) return fallar(errorFoto, { preparada });

  // 2. El pedido: el vigente se reusa; uno vencido se borra, para no ocupar un lugar
  let pedido = item.pedido;
  if (pedido && new Date(pedido.expira_en).getTime() - MARGEN_EXPIRA_MS <= ahora()) {
    try {
      await deps.borrar(pedido.id);
    } catch {
      // si no se puede borrar, la saca la limpieza de 24 horas
    }
    pedido = null;
  }
  if (!pedido) {
    try {
      pedido = await deps.pedirSubida(preparada);
    } catch (error) {
      return fallar(deps.mensaje(error), { preparada, pedido: null });
    }
  }

  // 3. El PUT
  try {
    await deps.subir(pedido.url_subida, preparada);
  } catch {
    return fallar(MENSAJE_SUBIDA_FALLIDA, { preparada, pedido });
  }

  // 4. La confirmación
  try {
    await deps.confirmar(pedido.id);
  } catch (error) {
    // Ya confirmada: la respuesta anterior se perdió, pero la foto está
    if (codigo(error) === 'FOTO_YA_CONFIRMADA') return { ...item, preparada, pedido, estado: 'lista', error: null };
    // Si no coincide, la API ya borró la fila y el objeto: el reintento empieza de nuevo
    const sigue = codigo(error) === 'ARCHIVO_NO_COINCIDE' ? null : pedido;
    return fallar(deps.mensaje(error), { preparada, pedido: sigue });
  }
  return { ...item, preparada, pedido, estado: 'lista', error: null };
}

/**
 * Sube, una por una, las que esperan o fallaron. `alCambiar` recibe la cola cada vez que cambia
 * una foto, para mostrar el avance.
 */
export async function subirCola<A extends ArchivoFoto>(
  cola: FotoEnCola<A>[],
  deps: DependenciasCola<A>,
  alCambiar: (cola: FotoEnCola<A>[]) => void = () => {}
): Promise<FotoEnCola<A>[]> {
  let actual = cola;
  for (const item of cola) {
    if (item.estado === 'lista') continue;
    actual = actual.map((f) => (f.local === item.local ? { ...f, estado: 'subiendo' as const, error: null } : f));
    alCambiar(actual);
    const enCurso = actual.find((f) => f.local === item.local)!;
    const resultado = await subirFoto(enCurso, deps);
    actual = actual.map((f) => (f.local === item.local ? resultado : f));
    alCambiar(actual);
  }
  return actual;
}

export interface ResumenCola {
  total: number;
  listas: number;
  fallidas: number;
  enCurso: boolean;
  /** "Subiendo 1 de 3", "No se pudo subir 1 foto. El reporte quedó guardado", "Fotos subidas" */
  texto: string;
}

export function resumenCola(cola: FotoEnCola[]): ResumenCola {
  const total = cola.length;
  const listas = cola.filter((f) => f.estado === 'lista').length;
  const fallidas = cola.filter((f) => f.estado === 'fallida').length;
  const subiendo = cola.findIndex((f) => f.estado === 'subiendo');
  const enCurso = subiendo >= 0 || cola.some((f) => f.estado === 'esperando');
  let texto: string;
  if (enCurso) {
    texto = `Subiendo ${Math.min(total, listas + fallidas + 1)} de ${total}`;
  } else if (fallidas > 0) {
    texto = `No se pudo subir ${fallidas === 1 ? '1 foto' : `${fallidas} fotos`}. El reporte quedó guardado`;
  } else {
    texto = total === 1 ? 'Foto subida' : 'Fotos subidas';
  }
  return { total, listas, fallidas, enCurso, texto };
}
