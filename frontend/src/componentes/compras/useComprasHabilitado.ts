import { useQuery } from '@tanstack/react-query';
import { clienteApi } from '../../api/cliente';
import type { ConfiguracionPublica } from '../../api/tipos';

/**
 * CO1, 4.6 y 8.3: si los requerimientos de materiales están habilitados. La misma consulta que
 * la identidad y los archivos; Configuración la invalida al guardar el email.
 */
export function useComprasHabilitado(): boolean {
  return useCircuitoCompras().habilitado;
}

/** Lo mismo, con `cargando`: para no mostrar una pantalla y cambiarla enseguida por la otra. */
export function useCircuitoCompras(): { habilitado: boolean; cargando: boolean } {
  const { data, isPending } = useQuery<ConfiguracionPublica>({
    queryKey: ['configuracion-publica'],
    queryFn: () => clienteApi.get<ConfiguracionPublica>('/api/configuracion/publica'),
    staleTime: 1000 * 60 * 10,
  });
  return { habilitado: data?.compras_habilitado === true, cargando: isPending };
}
