import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { ActionIcon, Badge, Button, Group, Paper, Stack, Table, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import type { ComprobanteCostoItem, RenglonComprobanteCosto } from '../../api/tipos';
import { formatCantidad, formatMoneda } from '../../lib/formato';
import { fechaCompra } from '../../lib/compras';
import {
  numeroComprobante,
  textoIntervencionRenglon,
  textoProveedorComprobante,
  textoTipoComprobante,
} from '../../lib/costosRecibidos';

type Props = {
  comprobantes: ComprobanteCostoItem[];
};

const ajuste = { overflowWrap: 'anywhere' as const };
const enlace = { color: 'inherit', textDecoration: 'underline' };

function IntervencionRenglon({ r }: { r: RenglonComprobanteCosto }) {
  const texto = textoIntervencionRenglon(r);
  if (r.intervencion_id !== null) {
    return (
      <Link to={`/intervenciones/${r.intervencion_id}`} style={enlace}>
        <Text size="sm" span>
          {texto}
        </Text>
      </Link>
    );
  }
  return (
    <Text size="sm" span c="orange">
      {texto}
    </Text>
  );
}

function ArticuloRenglon({ r }: { r: RenglonComprobanteCosto }) {
  return (
    <Stack gap={0} style={{ minWidth: 0 }}>
      {r.repuesto ? (
        <Link to={`/repuestos/${r.repuesto.id}`} style={enlace}>
          <Text size="sm" span style={ajuste}>
            {r.repuesto.codigo ? `${r.repuesto.codigo} · ` : ''}
            {r.repuesto.nombre}
          </Text>
        </Link>
      ) : (
        <Text size="sm" style={ajuste}>
          {r.descripcion}
        </Text>
      )}
      {(r.repuesto || r.articulo_codigo) && (
        <Text size="xs" c="dimmed" style={ajuste}>
          {r.repuesto ? r.descripcion : ''}
          {r.repuesto && r.articulo_codigo ? ' · ' : ''}
          {r.articulo_codigo ? `Artículo ${r.articulo_codigo}` : ''}
        </Text>
      )}
    </Stack>
  );
}

function Intervenciones({ c }: { c: ComprobanteCostoItem }) {
  return (
    <Group gap={6} wrap="wrap">
      {c.intervenciones.map((id) => (
        <Link key={id} to={`/intervenciones/${id}`} style={enlace}>
          <Text size="sm" span>
            N.º {id}
          </Text>
        </Link>
      ))}
      {c.sin_intervencion && (
        <Badge color="orange" variant="light" size="sm">
          Sin intervención
        </Badge>
      )}
    </Group>
  );
}

/** Los renglones de un comprobante, en tarjetas: se leen igual en el celular. */
function Renglones({ c }: { c: ComprobanteCostoItem }) {
  return (
    <Stack gap={6}>
      {c.renglones.map((r) => (
        <Paper key={r.id} withBorder p="xs" radius="sm">
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
            <Stack gap={2} style={{ minWidth: 0 }}>
              <ArticuloRenglon r={r} />
              <Text size="xs" c="dimmed">
                {formatCantidad(r.cantidad)} × {formatMoneda(r.costo_unitario)}
                {r.requerimiento !== null ? ` · Requerimiento N.º ${r.requerimiento}` : ''}
              </Text>
              <IntervencionRenglon r={r} />
            </Stack>
            <Text size="sm" fw={600} style={{ flexShrink: 0 }}>
              {formatMoneda(r.costo_total)}
            </Text>
          </Group>
        </Paper>
      ))}
    </Stack>
  );
}

/** CO2, 5.3: los comprobantes recibidos; al abrir uno, sus renglones. */
export function ListaComprobantesCosto({ comprobantes }: Props) {
  // Con el menú al costado, la tabla entra recién desde 62em; antes, tarjetas
  const esCelular = useMediaQuery('(max-width: 62em)');
  // En el celular, "Ver renglones" del tamaño de un dedo
  const esTactil = useMediaQuery('(max-width: 48em)');
  const [abiertos, setAbiertos] = useState<Set<number>>(new Set());
  const alternar = (id: number) =>
    setAbiertos((prev) => {
      const nuevo = new Set(prev);
      if (nuevo.has(id)) nuevo.delete(id);
      else nuevo.add(id);
      return nuevo;
    });

  if (esCelular) {
    return (
      <Stack gap="xs">
        {comprobantes.map((c) => (
          <Paper key={c.id} withBorder p="sm">
            <Stack gap={6}>
              <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                <Stack gap={0} style={{ minWidth: 0 }}>
                  <Text size="sm" fw={600} style={ajuste}>
                    {textoTipoComprobante(c.tipo)} {numeroComprobante(c)}
                  </Text>
                  <Text size="xs" c="dimmed" style={ajuste}>
                    {fechaCompra(c.fecha)} · {textoProveedorComprobante(c)}
                  </Text>
                </Stack>
                <Text size="sm" fw={600} style={{ flexShrink: 0 }}>
                  {formatMoneda(c.total)}
                </Text>
              </Group>
              <Intervenciones c={c} />
              <Group>
                <Button
                  size={esTactil ? 'sm' : 'compact-xs'}
                  variant="subtle"
                  px={esTactil ? 'xs' : undefined}
                  leftSection={abiertos.has(c.id) ? <IconChevronDown size={esTactil ? 16 : 14} /> : <IconChevronRight size={esTactil ? 16 : 14} />}
                  onClick={() => alternar(c.id)}
                >
                  {abiertos.has(c.id) ? 'Ocultar renglones' : `Ver renglones (${c.renglones.length})`}
                </Button>
              </Group>
              {abiertos.has(c.id) && <Renglones c={c} />}
            </Stack>
          </Paper>
        ))}
      </Stack>
    );
  }

  return (
    <Paper withBorder>
      <Table verticalSpacing="sm" layout="fixed">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={40} aria-label="Abrir" />
            <Table.Th w={100}>Fecha</Table.Th>
            <Table.Th w={130}>Tipo</Table.Th>
            <Table.Th w={150}>Número</Table.Th>
            <Table.Th>Proveedor</Table.Th>
            <Table.Th>Intervenciones</Table.Th>
            <Table.Th w={140} style={{ textAlign: 'right' }}>
              Total
            </Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {comprobantes.map((c) => (
            <Fragment key={c.id}>
              <Table.Tr>
                <Table.Td>
                  <ActionIcon
                    variant="subtle"
                    onClick={() => alternar(c.id)}
                    aria-label={abiertos.has(c.id) ? 'Ocultar renglones' : 'Ver renglones'}
                  >
                    {abiertos.has(c.id) ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                  </ActionIcon>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{fechaCompra(c.fecha)}</Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{textoTipoComprobante(c.tipo)}</Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{numeroComprobante(c)}</Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm" style={ajuste}>
                    {textoProveedorComprobante(c)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Intervenciones c={c} />
                </Table.Td>
                <Table.Td style={{ textAlign: 'right' }}>
                  <Text size="sm" fw={600}>
                    {formatMoneda(c.total)}
                  </Text>
                </Table.Td>
              </Table.Tr>
              {abiertos.has(c.id) && (
                <Table.Tr>
                  <Table.Td />
                  <Table.Td colSpan={6}>
                    <Renglones c={c} />
                  </Table.Td>
                </Table.Tr>
              )}
            </Fragment>
          ))}
        </Table.Tbody>
      </Table>
    </Paper>
  );
}
