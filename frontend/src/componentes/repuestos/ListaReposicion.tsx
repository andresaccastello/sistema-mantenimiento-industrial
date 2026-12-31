import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { ActionIcon, Anchor, Badge, Button, Checkbox, Group, Paper, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import type { ReposicionItem } from '../../api/tipos';
import { formatCantidad } from '../../lib/formato';
import { marcaReposicion, textoMinimo } from '../../lib/reposicion';
import { DetalleReposicion } from './DetalleReposicion';

interface Props {
  filas: ReposicionItem[];
  marcados: ReadonlySet<number>;
  /** Sin esto no se puede pedir: el circuito está apagado. */
  onMarcar?: (ids: number[], marcado: boolean) => void;
}

const ajuste = { overflowWrap: 'anywhere' as const };

function Nombre({ r }: { r: ReposicionItem }) {
  const marca = marcaReposicion(r);
  return (
    <Stack gap={2} align="flex-start" style={{ minWidth: 0 }}>
      <Anchor component={Link} to={`/repuestos/${r.repuesto.id}`} size="sm" fw={600} style={ajuste}>
        {r.repuesto.nombre}
      </Anchor>
      <Text size="xs" c="dimmed" style={ajuste}>
        {[r.repuesto.codigo, r.proveedor?.nombre].filter(Boolean).join(' · ')}
      </Text>
      {marca && (
        <Badge color={marca.color} variant="light" size="sm" tt="none">
          {marca.texto}
        </Badge>
      )}
    </Stack>
  );
}

function Pedir({ r }: { r: ReposicionItem }) {
  return r.pedir > 0 ? (
    <Text size="sm" fw={700}>
      {formatCantidad(r.pedir)} {r.repuesto.unidad}
    </Text>
  ) : (
    <Text size="sm" c="dimmed">
      —
    </Text>
  );
}

const numeros = (r: ReposicionItem): Array<[string, string]> => [
  ['Hay', formatCantidad(r.hay)],
  ['Mínimo', textoMinimo(r.minimo)],
  ['Ya pedido', formatCantidad(r.ya_pedido)],
  ['Preventivos', formatCantidad(r.preventivos)],
  ['Va a quedar', formatCantidad(r.va_a_quedar)],
];

/** CO7, 1.1: una fila por repuesto, que se abre para ver de dónde sale cada número; en el celular, una tarjeta. */
export function ListaReposicion({ filas, marcados, onMarcar }: Props) {
  // Con el menú al costado, la tabla entra recién desde 62em
  const enTarjetas = useMediaQuery('(max-width: 62em)');
  const [abiertas, setAbiertas] = useState<ReadonlySet<number>>(new Set());
  const alternar = (id: number) =>
    setAbiertas((prev) => {
      const siguiente = new Set(prev);
      if (!siguiente.delete(id)) siguiente.add(id);
      return siguiente;
    });
  const casilla = (r: ReposicionItem) =>
    onMarcar && (
      <Checkbox
        aria-label={`Marcar ${r.repuesto.nombre}`}
        size={enTarjetas ? 'md' : 'sm'}
        checked={marcados.has(r.repuesto.id)}
        onChange={(e) => onMarcar([r.repuesto.id], e.currentTarget.checked)}
      />
    );

  if (enTarjetas) {
    return (
      <Stack gap="sm">
        {filas.map((r) => {
          const abierta = abiertas.has(r.repuesto.id);
          return (
            <Paper key={r.repuesto.id} withBorder p="sm" radius="md">
              <Stack gap="xs">
                <Group wrap="nowrap" align="flex-start" gap="sm">
                  {casilla(r)}
                  <Nombre r={r} />
                </Group>
                <SimpleGrid cols={3} spacing="xs" verticalSpacing={6}>
                  {numeros(r).map(([titulo, valor]) => (
                    <Stack key={titulo} gap={0}>
                      <Text size="xs" c="dimmed">
                        {titulo}
                      </Text>
                      <Text size="sm">{valor}</Text>
                    </Stack>
                  ))}
                  <Stack gap={0}>
                    <Text size="xs" c="dimmed">
                      Pedir
                    </Text>
                    <Pedir r={r} />
                  </Stack>
                </SimpleGrid>
                <Button
                  variant="subtle"
                  size="sm"
                  px="xs"
                  style={{ alignSelf: 'flex-start' }}
                  aria-expanded={abierta}
                  leftSection={abierta ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                  onClick={() => alternar(r.repuesto.id)}
                >
                  De dónde sale
                </Button>
                {abierta && <DetalleReposicion r={r} />}
              </Stack>
            </Paper>
          );
        })}
      </Stack>
    );
  }

  const ids = filas.map((r) => r.repuesto.id);
  const cuantos = ids.filter((id) => marcados.has(id)).length;
  const derecha = { textAlign: 'right' as const };
  return (
    <Paper withBorder>
      <Table verticalSpacing="sm" layout="fixed">
        <Table.Thead>
          <Table.Tr>
            {onMarcar && (
              <Table.Th w={44}>
                <Checkbox
                  aria-label="Marcar todos"
                  size="sm"
                  checked={cuantos === ids.length}
                  indeterminate={cuantos > 0 && cuantos < ids.length}
                  onChange={(e) => onMarcar(ids, e.currentTarget.checked)}
                />
              </Table.Th>
            )}
            <Table.Th w={44} aria-label="Abrir" />
            <Table.Th>Repuesto</Table.Th>
            {['Hay', 'Mínimo', 'Ya pedido', 'Preventivos', 'Va a quedar'].map((t) => (
              <Table.Th key={t} w={108} style={derecha}>
                {t}
              </Table.Th>
            ))}
            <Table.Th w={130} style={derecha}>
              Pedir
            </Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {filas.map((r) => {
            const abierta = abiertas.has(r.repuesto.id);
            return (
              <Fragment key={r.repuesto.id}>
                <Table.Tr>
                  {onMarcar && <Table.Td valign="top">{casilla(r)}</Table.Td>}
                  <Table.Td valign="top">
                    <ActionIcon
                      variant="subtle"
                      size="sm"
                      aria-expanded={abierta}
                      aria-label={`De dónde sale lo de ${r.repuesto.nombre}`}
                      onClick={() => alternar(r.repuesto.id)}
                    >
                      {abierta ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                    </ActionIcon>
                  </Table.Td>
                  <Table.Td valign="top">
                    <Nombre r={r} />
                  </Table.Td>
                  {numeros(r).map(([titulo, valor]) => (
                    <Table.Td key={titulo} valign="top" style={derecha}>
                      <Text size="sm" c={titulo === 'Mínimo' && r.minimo === null ? 'dimmed' : undefined}>
                        {valor}
                      </Text>
                    </Table.Td>
                  ))}
                  <Table.Td valign="top" style={derecha}>
                    <Pedir r={r} />
                  </Table.Td>
                </Table.Tr>
                {abierta && (
                  <Table.Tr>
                    <Table.Td colSpan={onMarcar ? 2 : 1} />
                    <Table.Td colSpan={7}>
                      <DetalleReposicion r={r} />
                    </Table.Td>
                  </Table.Tr>
                )}
              </Fragment>
            );
          })}
        </Table.Tbody>
      </Table>
    </Paper>
  );
}
