import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { clienteApi } from '../../api/cliente';
import type { SolicitudCompraItem, SolicitudEnviadaRespuesta } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import { rutaApiSolicitud, textoReenvio } from '../../lib/solicitudesCompra';

/** CO1, 4.3 y 8.2: volver a mandar el mail de un requerimiento. `reenvio`: si ya había salido. */
export function useReenviarSolicitud() {
  const queryClient = useQueryClient();
  const [reenviando, setReenviando] = useState<number | null>(null);

  const mandar = async (s: SolicitudCompraItem, reenvio: boolean) => {
    setReenviando(s.id);
    try {
      const r = await clienteApi.post<SolicitudEnviadaRespuesta>(`${rutaApiSolicitud(s)}/reenviar`);
      const aviso = textoReenvio(r, reenvio);
      notifications.show({ message: aviso.texto, color: aviso.color });
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setReenviando(null);
      if (s.intervencion_id !== null) queryClient.invalidateQueries({ queryKey: ['intervencion', s.intervencion_id] });
      queryClient.invalidateQueries({ queryKey: ['requerimientos'] });
    }
  };
  return { reenviando, mandar };
}
