import { useQuery } from '@tanstack/react-query';
import { clienteApi } from '../../api/cliente';
import type { ProveedorOpcion } from '../../api/tipos';

/** Los proveedores activos del catálogo, para elegir quién hizo un trabajo. */
export function useProveedoresOpciones(activo: boolean): ProveedorOpcion[] {
  const { data } = useQuery<ProveedorOpcion[]>({
    queryKey: ['proveedores', 'opciones'],
    queryFn: () => clienteApi.get<ProveedorOpcion[]>('/api/proveedores/opciones'),
    enabled: activo,
  });
  return data ?? [];
}
