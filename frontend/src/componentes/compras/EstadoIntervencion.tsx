import { useQuery } from '@tanstack/react-query';
import { clienteApi } from '../../api/cliente';
import type { IntervencionPedidosRespuesta } from '../../api/tipos';
import { textoEsperaServicio } from '../../lib/servicios';
import { EstadoBadge } from '../EstadoBadge';
import { useComprasHabilitado } from './useComprasHabilitado';

/** CO5, 4: el estado en el detalle, que dice "Esperando un servicio" si no falta ningún material. */
export function EstadoIntervencion({ intervencionId, estado }: { intervencionId: number; estado: string }) {
  const circuito = useComprasHabilitado();
  const { data } = useQuery<IntervencionPedidosRespuesta>({
    queryKey: ['intervencion', intervencionId, 'pedidos'],
    queryFn: () => clienteApi.get<IntervencionPedidosRespuesta>(`/api/intervenciones/${intervencionId}/pedidos`),
  });
  return <EstadoBadge entidad="intervencion" estado={estado} size="lg" texto={textoEsperaServicio(estado, data?.pedidos ?? [], circuito)} />;
}
