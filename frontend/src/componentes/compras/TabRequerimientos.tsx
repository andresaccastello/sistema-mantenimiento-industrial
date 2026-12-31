import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Alert, Anchor, Group, Pagination, Paper, SegmentedControl, Select, Skeleton, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconAlertCircle, IconPackage, IconSearch, IconSend } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { FiltroRequerimientos, RequerimientosRespuesta } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import {
  FILTROS_REQUERIMIENTOS,
  escribirFiltrosRequerimientos,
  leerFiltrosRequerimientos,
  paramsRequerimientos,
  textoMaquina,
  textoSinEnviar,
  textoSinRequerimientos,
  type FiltrosRequerimientos,
} from '../../lib/requerimientos';
import { useEsCelular } from '../../lib/useEsCelular';
import { DetalleRequerimiento } from './DetalleRequerimiento';
import { ListaRequerimientos } from './ListaRequerimientos';

const POR_PAGINA = 20;

/** 1.4: lo que todavía no se mandó no es un requerimiento: se manda desde su intervención. */
function AvisoSinEnviar({ grupos }: { grupos: RequerimientosRespuesta['sin_enviar'] }) {
  const texto = textoSinEnviar(grupos);
  if (!texto) return null;
  return (
    <Alert color="yellow" variant="light" icon={<IconSend size={16} />} title={texto}>
      <Stack gap={4}>
        {grupos.map((g) => (
          <Text key={g.intervencion_id} size="sm" style={{ overflowWrap: 'anywhere' }}>
            <Anchor component={Link} to={`/intervenciones/${g.intervencion_id}`} size="sm">
              Intervención N.º {g.intervencion_id}
            </Anchor>
            {` · ${textoMaquina(g.maquina)}${grupos.length > 1 ? ` · ${g.pedidos}` : ''}`}
          </Text>
        ))}
      </Stack>
    </Alert>
  );
}

function Listado({ filtros, onCambiar }: { filtros: FiltrosRequerimientos; onCambiar: (parcial: Partial<FiltrosRequerimientos>) => void }) {
  const esCelular = useEsCelular();
  const [busqueda, setBusqueda] = useState(filtros.buscar);
  const [buscar] = useDebouncedValue(busqueda.trim(), 400);
  useEffect(() => {
    if (buscar !== filtros.buscar) onCambiar({ buscar, pagina: 1 });
    // Solo cuando se termina de escribir
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buscar]);

  const params = paramsRequerimientos(filtros, POR_PAGINA);
  const { data, isLoading, error } = useQuery<RequerimientosRespuesta>({
    queryKey: ['requerimientos', 'listado', params],
    queryFn: () => clienteApi.get<RequerimientosRespuesta>('/api/requerimientos', { params }),
    placeholderData: keepPreviousData,
  });
  const paginas = Math.max(1, Math.ceil((data?.total ?? 0) / POR_PAGINA));
  const elegir = (v: string | null) => onCambiar({ filtro: (v as FiltroRequerimientos | null) ?? 'FALTA_LLEGAR', pagina: 1 });

  return (
    <Stack gap="md">
      {data && <AvisoSinEnviar grupos={data.sin_enviar} />}
      <Group gap="sm" justify="space-between">
        {esCelular ? (
          <Select aria-label="Mostrar" w="100%" data={[...FILTROS_REQUERIMIENTOS]} value={filtros.filtro} onChange={elegir} allowDeselect={false} />
        ) : (
          <SegmentedControl aria-label="Mostrar" data={[...FILTROS_REQUERIMIENTOS]} value={filtros.filtro} onChange={elegir} />
        )}
        <TextInput
          aria-label="Buscar"
          placeholder="Número, máquina o lo que se pidió"
          leftSection={<IconSearch size={16} />}
          maxLength={100}
          value={busqueda}
          onChange={(e) => setBusqueda(e.currentTarget.value)}
          w={esCelular ? '100%' : 320}
        />
      </Group>
      {/* CO7, 2.4 */}
      <Switch
        label="Solo para stock"
        checked={filtros.paraStock === true}
        onChange={(e) => onCambiar({ paraStock: e.currentTarget.checked ? true : undefined, pagina: 1 })}
      />

      {isLoading ? (
        <Stack gap="xs">
          <Skeleton height={40} />
          <Skeleton height={40} />
          <Skeleton height={40} />
        </Stack>
      ) : error || !data ? (
        <Alert color="red" icon={<IconAlertCircle size={16} />}>
          {mensajeError(error)}
        </Alert>
      ) : data.requerimientos.length === 0 ? (
        <Paper p="xl" withBorder style={{ textAlign: 'center' }}>
          <IconPackage size={48} color="gray" style={{ marginBottom: 12, opacity: 0.5 }} />
          <Text size="md" c="dimmed">
            {textoSinRequerimientos(filtros)}
          </Text>
        </Paper>
      ) : (
        <ListaRequerimientos requerimientos={data.requerimientos} onAbrir={(abierto) => onCambiar({ abierto })} />
      )}
      {data && data.total > 0 && (
        <Group justify="space-between" gap="xs">
          <Text size="sm" c="dimmed">
            {data.total === 1 ? '1 requerimiento' : `${data.total} requerimientos`}
          </Text>
          {paginas > 1 && <Pagination total={paginas} value={filtros.pagina} onChange={(pagina) => onCambiar({ pagina })} size="sm" />}
        </Group>
      )}
    </Stack>
  );
}

/** CO6, 1 (D-052): con el circuito activado, reemplaza a "Pedidos". */
export function TabRequerimientos() {
  const [params, setParams] = useSearchParams();
  const filtros = leerFiltrosRequerimientos(params);
  const cambiar = (parcial: Partial<FiltrosRequerimientos>) => setParams(escribirFiltrosRequerimientos({ ...filtros, ...parcial }));
  if (filtros.abierto !== null) return <DetalleRequerimiento numero={filtros.abierto} onVolver={() => cambiar({ abierto: null })} />;
  return <Listado filtros={filtros} onCambiar={cambiar} />;
}
