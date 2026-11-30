/**
 * MQ2, 5: las fotos se achican en el navegador antes de subirse (D-038): un máximo de 1600 px y
 * JPEG al 80 %. Los PNG con transparencia quedan en PNG, solo achicados.
 */

export const LADO_MAXIMO = 1600;
export const CALIDAD_JPEG = 0.8;
/** Una foto que ya entra en 1600 px y pesa menos que esto se sube tal cual. */
export const PESO_SIN_ACHICAR = 1024 * 1024;

/** Las medidas de destino: respeta la proporción, el lado mayor queda en `maximo`, y nunca agranda. */
export function medidasDestino(ancho: number, alto: number, maximo = LADO_MAXIMO): { ancho: number; alto: number } {
  const mayor = Math.max(ancho, alto);
  if (mayor <= maximo) return { ancho, alto };
  const escala = maximo / mayor;
  return {
    ancho: Math.max(1, Math.round(ancho * escala)),
    alto: Math.max(1, Math.round(alto * escala)),
  };
}

/** El nombre con otra extensión: "placa.png" pasa a "placa.jpg"; sin extensión, se agrega. */
export function nombreConExtension(nombre: string, extension: string): string {
  const punto = nombre.lastIndexOf('.');
  const base = punto > 0 ? nombre.slice(0, punto) : nombre;
  return `${base}.${extension}`;
}

/** Si algún píxel no es del todo opaco. Se mira la imagen ya dibujada. */
function tieneTransparencia(datos: Uint8ClampedArray): boolean {
  for (let i = 3; i < datos.length; i += 4) {
    if (datos[i] < 255) return true;
  }
  return false;
}

function aBlob(canvas: HTMLCanvasElement, tipo: string, calidad?: number): Promise<Blob> {
  return new Promise((resolver, rechazar) => {
    canvas.toBlob((blob) => (blob ? resolver(blob) : rechazar(new Error('No se pudo preparar la foto'))), tipo, calidad);
  });
}

/**
 * Achica una foto. Un PDF, o una foto que ya entra en 1600 px y pesa menos de 1 MB, vuelve tal
 * cual. La orientación de la cámara se respeta con imageOrientation: 'from-image'.
 */
export async function achicarFoto(archivo: File): Promise<File> {
  if (!archivo.type.startsWith('image/')) return archivo;

  const bitmap = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  try {
    const destino = medidasDestino(bitmap.width, bitmap.height);
    const sinAchicar = destino.ancho === bitmap.width && destino.alto === bitmap.height;
    if (sinAchicar && archivo.size < PESO_SIN_ACHICAR) return archivo;

    const canvas = document.createElement('canvas');
    canvas.width = destino.ancho;
    canvas.height = destino.alto;
    const contexto = canvas.getContext('2d');
    if (!contexto) return archivo;
    contexto.drawImage(bitmap, 0, 0, destino.ancho, destino.alto);

    const quedaPng =
      archivo.type === 'image/png' &&
      tieneTransparencia(contexto.getImageData(0, 0, destino.ancho, destino.alto).data);
    const blob = quedaPng ? await aBlob(canvas, 'image/png') : await aBlob(canvas, 'image/jpeg', CALIDAD_JPEG);

    // Sin achicar las medidas, si el JPEG pesa más que el original, va el original
    if (sinAchicar && blob.size >= archivo.size) return archivo;
    const nombre = quedaPng ? archivo.name : nombreConExtension(archivo.name, 'jpg');
    return new File([blob], nombre, { type: blob.type, lastModified: Date.now() });
  } finally {
    bitmap.close();
  }
}
