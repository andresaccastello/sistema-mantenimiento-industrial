import { useQuery } from '@tanstack/react-query';
import { clienteApi } from '../../api/cliente';
import type { IntervencionPedidosRespuesta } from '../../api/tipos';
import { useAuth } from '../../auth/AuthContext';
import { useComprasHabilitado } from './useComprasHabilitado';

export interface CargaServicios {
  /** Los requerimientos de materiales están configurados. */
  circuito: boolean;
  /** Si puede cargar un servicio en esta intervención, ya hecho o por conseguir. */
  puede: boolean;
  /** Con la intervención finalizada: solo lo ya hecho, con un motivo (D-051). */
  soloRealizados: boolean;
  /** Puede corregir lo de una intervención finalizada. */
  corrige: boolean;
  /** Las horas llevan, además, el permiso de registrar costos. */
  conHoras: boolean;
}

/** CO5, 1 (D-051): qué puede cargar el usuario de los trabajos de terceros de una intervención. */
export function useCargaServicios(intervencionId: number, estadoIntervencion: string): CargaServicios {
  const circuito = useComprasHabilitado();
  const { tienePermiso } = useAuth();
  const { data } = useQuery<IntervencionPedidosRespuesta>({
    queryKey: ['intervencion', intervencionId, 'pedidos'],
    queryFn: () => clienteApi.get<IntervencionPedidosRespuesta>(`/api/intervenciones/${intervencionId}/pedidos`),
  });
  const finalizada = estadoIntervencion === 'FINALIZADA';
  const corrige = tienePermiso('INTERVENCIONES_CORREGIR');
  const soloRealizados = circuito && finalizada && corrige && data?.puede_gestionar === true;
  return {
    circuito,
    puede: soloRealizados || (circuito && data?.puede_crear === true),
    soloRealizados,
    corrige,
    conHoras: tienePermiso('COSTOS_REGISTRAR') && (!finalizada || corrige),
  };
}
