import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { Stack, Title, Tabs } from '@mantine/core';
import {
  FiltrosRepuestos,
  leerFiltrosRepuestos,
  escribirFiltrosRepuestos,
  vistaRepuestos,
  vistaRepuestosVisible,
} from '../lib/repuestos';
import { TabRepuestos } from '../componentes/repuestos/TabRepuestos';
import { TabPedidos } from '../componentes/repuestos/TabPedidos';
import { TabProveedores } from '../componentes/repuestos/TabProveedores';
import { TabCostosRecibidos } from '../componentes/compras/TabCostosRecibidos';
import { useComprasHabilitado } from '../componentes/compras/useComprasHabilitado';

export function Repuestos() {
  const [searchParams, setSearchParams] = useSearchParams();
  // CO2, 5.1: "Costos recibidos", solo con la función habilitada
  const comprasHabilitado = useComprasHabilitado();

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

  return (
    <Stack gap="lg">
      <Title order={2}>Repuestos</Title>

      <Tabs value={vista} onChange={handleCambiarVista}>
        <Tabs.List mb="md">
          <Tabs.Tab value="repuestos">Repuestos</Tabs.Tab>
          <Tabs.Tab value="pedidos">Pedidos</Tabs.Tab>
          <Tabs.Tab value="proveedores">Proveedores</Tabs.Tab>
          {comprasHabilitado && <Tabs.Tab value="costos">Costos recibidos</Tabs.Tab>}
        </Tabs.List>

        <Tabs.Panel value="repuestos">
          <TabRepuestos filtros={filtros} onCambiarFiltros={handleCambiarFiltros} />
        </Tabs.Panel>

        <Tabs.Panel value="pedidos">
          <TabPedidos filtros={filtros} onCambiarFiltros={handleCambiarFiltros} />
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
