import { useEffect } from 'react';
import { clienteApi } from '../../api/cliente';
import { subirConProgreso } from '../../api/subirArchivo';
import type { CuerpoSubidaFoto, FotoConfirmada, SubidaFoto } from '../../api/tipos';
import { nombreParaSubir } from '../../lib/archivos';
import { mensajeError } from '../../lib/errores';
import type { DependenciasCola } from '../../lib/fotos';
import { achicarFoto } from '../../lib/imagenes';

/** FT1: la cola de lib/fotos con la API de verdad, el achicado de MQ2 y el PUT con su avance. */
export function dependenciasFotos(intervencionId: number): DependenciasCola<File> {
  const base = `/api/intervenciones/${intervencionId}/fotos`;
  return {
    achicar: achicarFoto,
    pedirSubida: (archivo) => {
      const cuerpo: CuerpoSubidaFoto = {
        nombre_archivo: nombreParaSubir(archivo.name),
        tipo_mime: archivo.type,
        tamano_bytes: archivo.size,
      };
      return clienteApi.post<SubidaFoto>(`${base}/subida`, cuerpo);
    },
    subir: (url, archivo) => subirConProgreso(url, archivo, archivo.type, () => {}),
    confirmar: async (fotoId) => {
      await clienteApi.post<FotoConfirmada>(`${base}/${fotoId}/confirmar`);
    },
    borrar: async (fotoId) => {
      await clienteApi.delete(`${base}/${fotoId}`);
    },
    mensaje: mensajeError,
  };
}

/** Con subidas en curso, el navegador avisa antes de cerrar o recargar la página (4.2). */
export function useAvisoAlSalir(activo: boolean) {
  useEffect(() => {
    if (!activo) return;
    const avisar = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', avisar);
    return () => window.removeEventListener('beforeunload', avisar);
  }, [activo]);
}
