import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Badge, Skeleton, Stack, Title, Tabs } from '@mantine/core';
import { clienteApi } from '../api/cliente';
import type { CostosPorRevisarRespuesta } from '../api/tipos';
import {
  FiltrosRepuestos,
  leerFiltrosRepuestos,
  escribirFiltrosRepuestos,
  vistaRepuestos,
  vistaRepuestosVisible,
} from '../lib/repuestos';
import { TabRepuestos } from '../componentes/repuestos/TabRepuestos';
import { TabReposicion } from '../componentes/repuestos/TabReposicion';
import { TabPedidos } from '../componentes/repuestos/TabPedidos';
import { TabProveedores } from '../componentes/repuestos/TabProveedores';
import { TabRequerimientos } from '../componentes/compras/TabRequerimientos';
import { TabCostosRecibidos } from '../componentes/compras/TabCostosRecibidos';
import { useCircuitoCompras } from '../componentes/compras/useComprasHabilitado';

export function Repuestos() {
  const [searchParams, setSearchParams] = useSearchParams();
  // CO2, 5.1: "Costos recibidos", solo con la función habilitada
  const { habilitado: comprasHabilitado, cargando } = useCircuitoCompras();

  // Filtros desde la URL
  const filtros = useMemo(() => leerFiltrosRepuestos(searchParams), [searchParams]);

  const handleCambiarFiltros = (parcial: Partial<FiltrosRepuestos>) => {
    const nuevos: FiltrosRepuestos = {
      ...filtros,
      ...parcial,
    };
    setSearchParams(escribirFiltrosRepuestos(nuevos));
  };

  const handleCambiarVista = (val: string | null) => {
    handleCambiarFiltros({ vista: vistaRepuestos(val) });
  };
  const vista = vistaRepuestosVisible(filtros.vista, comprasHabilitado);
  // CO3, 6.3: cuántos costos esperan una decisión
  const { data: porRevisar } = useQuery<CostosPorRevisarRespuesta>({
    queryKey: ['costos-recibidos', 'por-revisar'],
    queryFn: () => clienteApi.get<CostosPorRevisarRespuesta>('/api/costos-recibidos/por-revisar'),
    enabled: comprasHabilitado,
  });

  return (
    <Stack gap="lg">
      <Title order={2}>Repuestos</Title>

      <Tabs value={vista} onChange={handleCambiarVista}>
        <Tabs.List mb="md">
          <Tabs.Tab value="repuestos">Repuestos</Tabs.Tab>
          <Tabs.Tab value="reposicion">Reposición</Tabs.Tab>
          {/* CO6, 1 (D-052): con el circuito, un pedido es un renglón de un requerimiento */}
          <Tabs.Tab value="pedidos">{comprasHabilitado ? 'Requerimientos' : 'Pedidos'}</Tabs.Tab>
          <Tabs.Tab value="proveedores">Proveedores</Tabs.Tab>
          {comprasHabilitado && (
            <Tabs.Tab
              value="costos"
              rightSection={
                porRevisar && porRevisar.cantidad > 0 ? (
                  <Badge color="orange" variant="filled" size="sm" aria-label={`${porRevisar.cantidad} por revisar`}>
                    {porRevisar.cantidad}
                  </Badge>
                ) : null
              }
            >
              Costos recibidos
            </Tabs.Tab>
          )}
        </Tabs.List>

        <Tabs.Panel value="repuestos">
          <TabRepuestos filtros={filtros} onCambiarFiltros={handleCambiarFiltros} />
        </Tabs.Panel>

        <Tabs.Panel value="reposicion">{vista === 'reposicion' && <TabReposicion />}</Tabs.Panel>

        <Tabs.Panel value="pedidos">
          {cargando ? (
            <Skeleton height={120} />
          ) : comprasHabilitado ? (
            <TabRequerimientos />
          ) : (
            <TabPedidos filtros={filtros} onCambiarFiltros={handleCambiarFiltros} />
          )}
        </Tabs.Panel>

        <Tabs.Panel value="proveedores">
          <TabProveedores filtros={filtros} onCambiarFiltros={handleCambiarFiltros} />
        </Tabs.Panel>

        {comprasHabilitado && (
          <Tabs.Panel value="costos">
            <TabCostosRecibidos />
          </Tabs.Panel>
        )}
      </Tabs>
    </Stack>
  );
}
