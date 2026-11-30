/**
 * MQ2, 4: el PUT del archivo, directo del navegador al almacenamiento, con la URL firmada por la
 * API. Con XMLHttpRequest, porque fetch no informa el avance de una subida.
 */
export function subirConProgreso(
  url: string,
  archivo: Blob,
  tipoMime: string,
  alAvanzar: (porcentaje: number) => void
): Promise<void> {
  return new Promise((resolver, rechazar) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    // El Content-Type va firmado en la URL: tiene que ser el mismo que se declaró
    xhr.setRequestHeader('Content-Type', tipoMime);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) alAvanzar(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        alAvanzar(100);
        resolver();
      } else {
        rechazar(new Error(`La subida respondió ${xhr.status}`));
      }
    };
    xhr.onerror = () => rechazar(new Error('La subida no llegó'));
    xhr.onabort = () => rechazar(new Error('La subida se cortó'));
    xhr.send(archivo);
  });
}
