import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Alert, Anchor, Button, Collapse, Group, List, Paper, SegmentedControl, Select, Skeleton, Stack, Text, TextInput } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconAlertCircle, IconPackage, IconSearch, IconSend } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { ReposicionRespuesta } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import {
  DIAS_REPOSICION,
  FILTROS_REPOSICION,
  escribirFiltrosReposicion,
  filtrarReposicion,
  leerFiltrosReposicion,
  textoPedirMarcado,
  textoSinReposicion,
  type DiasReposicion,
  type FiltroReposicion,
  type FiltrosReposicion,
} from '../../lib/reposicion';
import { useEsCelular } from '../../lib/useEsCelular';
import { useCircuitoCompras } from '../compras/useComprasHabilitado';
import { ListaReposicion } from './ListaReposicion';
import { ModalPedirStock } from './ModalPedirStock';

/** 4.5 y 1: de dónde salen los números, y cuánto cuesta lo que se usa. */
function Ayuda() {
  const [abierta, setAbierta] = useState(false);
  return (
    <Stack gap={4}>
      <Group>
        <Anchor component="button" type="button" size="sm" aria-expanded={abierta} onClick={() => setAbierta((a) => !a)}>
          {abierta ? 'Ocultar la explicación' : '¿Cómo se calcula?'}
        </Anchor>
      </Group>
      <Collapse expanded={abierta}>
        <List size="sm" spacing={4}>
          <List.Item>Va a quedar: lo que hay, más lo ya pedido para stock, menos lo que van a usar los próximos preventivos.</List.Item>
          <List.Item>Pedir: lo que falta para llegar al mínimo. Sin un mínimo, solo lo que falta para los preventivos.</List.Item>
          <List.Item>El stock sube cuando alguien recibe el material. La factura no lo mueve.</List.Item>
          <List.Item>
            Lo que se usa lleva el último costo que haya en ese momento. Si la factura llega después, ese uso no se recalcula.
          </List.Item>
        </List>
      </Collapse>
    </Stack>
  );
}

/** ST-11: sin ningún repuesto con stock, para qué sirve la pestaña. */
function SinStock() {
  return (
    <Paper p="xl" withBorder style={{ textAlign: 'center' }}>
      <Stack gap="xs" align="center">
        <IconPackage size={48} color="gray" style={{ opacity: 0.5 }} />
        <Text size="md" fw={500}>
          Ningún repuesto lleva stock
        </Text>
        <Text size="sm" c="dimmed" maw={520}>
          Acá se ve qué falta en el depósito y qué va a faltar para los próximos preventivos. Si tenés un depósito, activá «Lleva control de stock» en la
          ficha de cada repuesto. Si no, no hace falta hacer nada.
        </Text>
      </Stack>
    </Paper>
  );
}

/** CO7, 1 (D-054): qué falta, qué va a faltar, y pedirlo sin una intervención. */
export function TabReposicion() {
  const esCelular = useEsCelular();
  const { habilitado } = useCircuitoCompras();
  const [params, setParams] = useSearchParams();
  const filtros = leerFiltrosReposicion(params);
  const cambiar = (parcial: Partial<FiltrosReposicion>) => setParams(escribirFiltrosReposicion({ ...filtros, ...parcial }), { replace: true });
  const [busqueda, setBusqueda] = useState(filtros.buscar);
  const [buscar] = useDebouncedValue(busqueda, 300);
  useEffect(() => {
    if (buscar !== filtros.buscar) cambiar({ buscar });
    // Solo cuando se termina de escribir
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buscar]);
  const [marcados, setMarcados] = useState<ReadonlySet<number>>(new Set());
  const [pidiendo, setPidiendo] = useState(false);

  const { data, isLoading, error } = useQuery<ReposicionRespuesta>({
    queryKey: ['repuestos', 'reposicion', filtros.dias],
    queryFn: () => clienteApi.get<ReposicionRespuesta>('/api/repuestos/reposicion', { params: { dias: filtros.dias } }),
  });
  const { filtro, buscar: q } = filtros;
  const filas = useMemo(() => filtrarReposicion(data?.repuestos ?? [], { filtro, buscar: q }), [data, filtro, q]);
  // Lo marcado se conserva al cambiar de filtro: se arma un pedido con lo de varios
  const elegidos = (data?.repuestos ?? []).filter((r) => marcados.has(r.repuesto.id));

  const marcar = (ids: number[], marcado: boolean) =>
    setMarcados((prev) => {
      const siguiente = new Set(prev);
      for (const id of ids) {
        if (marcado) siguiente.add(id);
        else siguiente.delete(id);
      }
      return siguiente;
    });

  if (data && data.repuestos.length === 0) return <SinStock />;

  return (
    <Stack gap="md">
      <Group gap="sm" justify="space-between">
        {esCelular ? (
          <Select
            aria-label="Mostrar"
            w="100%"
            data={[...FILTROS_REPOSICION]}
            value={filtro}
            onChange={(v) => cambiar({ filtro: (v as FiltroReposicion | null) ?? 'PEDIR' })}
            allowDeselect={false}
          />
        ) : (
          <SegmentedControl
            aria-label="Mostrar"
            data={[...FILTROS_REPOSICION]}
            value={filtro}
            onChange={(v) => cambiar({ filtro: v as FiltroReposicion })}
          />
        )}
        <Group gap="sm" w={esCelular ? '100%' : undefined}>
          <Select
            aria-label="Próximos preventivos"
            data={DIAS_REPOSICION.map((d) => ({ value: String(d), label: `Preventivos de ${d} días` }))}
            value={String(filtros.dias)}
            onChange={(v) => cambiar({ dias: Number(v ?? 30) as DiasReposicion })}
            allowDeselect={false}
            w={esCelular ? '100%' : 210}
          />
          <TextInput
            aria-label="Buscar"
            placeholder="Repuesto, código o proveedor"
            leftSection={<IconSearch size={16} />}
            maxLength={100}
            value={busqueda}
            onChange={(e) => setBusqueda(e.currentTarget.value)}
            w={esCelular ? '100%' : 260}
          />
        </Group>
      </Group>
      <Ayuda />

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
      ) : (
        <>
          {habilitado && (
            <Group gap="sm">
              <Button leftSection={<IconSend size={16} />} disabled={elegidos.length === 0} onClick={() => setPidiendo(true)} fullWidth={esCelular}>
                {textoPedirMarcado(elegidos.length)}
              </Button>
              {elegidos.length > 0 && (
                <Button variant="subtle" onClick={() => setMarcados(new Set())}>
                  Desmarcar todo
                </Button>
              )}
            </Group>
          )}
          {filas.length === 0 ? (
            <Paper p="xl" withBorder style={{ textAlign: 'center' }}>
              <Text size="md" c="dimmed">
                {textoSinReposicion(filtros)}
              </Text>
            </Paper>
          ) : (
            <ListaReposicion filas={filas} marcados={marcados} onMarcar={habilitado ? marcar : undefined} />
          )}
        </>
      )}
      {habilitado && (
        <ModalPedirStock
          abierto={pidiendo}
          elegidos={elegidos}
          onCerrar={() => setPidiendo(false)}
          onPedido={() => {
            setPidiendo(false);
            setMarcados(new Set());
          }}
        />
      )}
    </Stack>
  );
}
