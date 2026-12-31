import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { ActionIcon, Badge, Button, Group, Paper, Stack, Table, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import type { ComprobanteCostoItem, RenglonComprobanteCosto } from '../../api/tipos';
import { formatCantidad, formatMoneda } from '../../lib/formato';
import { fechaCompra } from '../../lib/compras';
import { rutaRequerimiento } from '../../lib/requerimientos';
import {
  colorEstadoRenglon,
  numeroComprobante,
  resumenAsignaciones,
  sinRepuesto,
  textoEstadoRenglon,
  textoNumeroRecibido,
  textoProveedorComprobante,
  textoTipoComprobante,
  textoTipoGasto,
} from '../../lib/costosRecibidos';

type Props = {
  comprobantes: ComprobanteCostoItem[];
  /** CO3, 6.3: con el filtro "Por revisar", los renglones ya vienen a la vista. */
  abiertosAlEmpezar?: boolean;
  /** Sin permiso para decidir, no viene y no se muestra "Revisar". */
  onRevisar?: (r: RenglonComprobanteCosto, c: ComprobanteCostoItem) => void;
};

const ajuste = { overflowWrap: 'anywhere' as const };
const enlace = { color: 'inherit', textDecoration: 'underline' };

/** CO3, 6.3 y 6.6: a dónde fue el renglón, y el número que vino cuando no sirve. */
function EstadoRenglon({ r }: { r: RenglonComprobanteCosto }) {
  const a = r.asignacion;
  const numero = textoNumeroRecibido(r);
  const color = colorEstadoRenglon(a.estado);
  return (
    <Stack gap={2} align="flex-start">
      {a.estado === 'ASIGNADO' && a.intervencion && !a.intervencion.eliminada ? (
        <Link to={`/intervenciones/${a.intervencion.id}`} style={enlace}>
          <Text size="sm" span>
            {textoEstadoRenglon(a)}
          </Text>
        </Link>
      ) : (
        <Badge color={color} variant="light" size="sm" tt="none" h="auto" py={2} radius="md" styles={{ label: { whiteSpace: 'normal', overflow: 'visible' } }}>
          {textoEstadoRenglon(a)}
        </Badge>
      )}
      {numero && (
        <Text size="xs" c="dimmed">
          {numero}
        </Text>
      )}
      {a.estado === 'PENDIENTE' && a.intervencion && !a.intervencion.eliminada && (
        <Link to={`/intervenciones/${a.intervencion.id}`} style={enlace}>
          <Text size="xs" span>
            Vino para la intervención N.º {a.intervencion.id}
          </Text>
        </Link>
      )}
      {a.estado === 'DESCARTADO' && a.motivo && (
        <Text size="xs" c="dimmed" style={ajuste}>
          {a.motivo}
        </Text>
      )}
      {a.manual && a.usuario && (
        <Text size="xs" c="dimmed">
          Lo decidió {a.usuario.nombre} {a.usuario.apellido ?? ''}
        </Text>
      )}
    </Stack>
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
  const { intervenciones, porRevisar } = resumenAsignaciones(c.renglones);
  // CO7 (D-054): no suma en lo pendiente, pero se elige en "Revisar"
  const sinDecir = sinRepuesto(c.renglones);
  return (
    <Group gap={6} wrap="wrap">
      {intervenciones.map((id) => (
        <Link key={id} to={`/intervenciones/${id}`} style={enlace}>
          <Text size="sm" span>
            N.º {id}
          </Text>
        </Link>
      ))}
      {porRevisar > 0 && (
        <Badge color="orange" variant="light" size="sm" tt="none">
          {porRevisar} por revisar
        </Badge>
      )}
      {sinDecir > 0 && (
        <Badge color="blue" variant="light" size="sm" tt="none">
          Falta decir qué repuesto es
        </Badge>
      )}
    </Group>
  );
}

/** Los renglones de un comprobante, en tarjetas: se leen igual en el celular. */
function Renglones({ c, onRevisar }: { c: ComprobanteCostoItem; onRevisar?: Props['onRevisar'] }) {
  return (
    <Stack gap={6}>
      {c.renglones.map((r) => (
        <Paper key={r.id} withBorder p="xs" radius="sm">
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
            <Stack gap={2} style={{ minWidth: 0 }}>
              <ArticuloRenglon r={r} />
              <Text size="xs" c="dimmed">
                {formatCantidad(r.cantidad)} × {formatMoneda(r.costo_unitario)}
                {r.requerimiento !== null && (
                  <>
                    {' · '}
                    {/* CO6, 1.6: no lleva a ningún lado si el número no es de un requerimiento que exista: la pantalla lo dice */}
                    <Link to={rutaRequerimiento(r.requerimiento)} style={enlace}>
                      Requerimiento N.º {r.requerimiento}
                    </Link>
                  </>
                )}
                {' · '}
                {textoTipoGasto(r.asignacion.tipo_gasto)}
              </Text>
              <EstadoRenglon r={r} />
              {onRevisar && (
                <Button
                  size="xs"
                  mt={4}
                  variant={r.asignacion.estado === 'PENDIENTE' || r.asignacion.falta_repuesto ? 'light' : 'default'}
                  style={{ alignSelf: 'flex-start' }}
                  onClick={() => onRevisar(r, c)}
                >
                  {r.asignacion.estado === 'PENDIENTE' || r.asignacion.falta_repuesto ? 'Revisar' : 'Cambiar'}
                </Button>
              )}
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
export function ListaComprobantesCosto({ comprobantes, abiertosAlEmpezar = false, onRevisar }: Props) {
  // Con el menú al costado, la tabla entra recién desde 62em; antes, tarjetas
  const esCelular = useMediaQuery('(max-width: 62em)');
  // En el celular, "Ver renglones" del tamaño de un dedo
  const esTactil = useMediaQuery('(max-width: 48em)');
  // Los que cambiaron respecto de cómo empiezan
  const [alternados, setAlternados] = useState<Set<number>>(new Set());
  const abierto = (id: number) => abiertosAlEmpezar !== alternados.has(id);
  const alternar = (id: number) =>
    setAlternados((prev) => {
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
                  leftSection={abierto(c.id) ? <IconChevronDown size={esTactil ? 16 : 14} /> : <IconChevronRight size={esTactil ? 16 : 14} />}
                  onClick={() => alternar(c.id)}
                >
                  {abierto(c.id) ? 'Ocultar renglones' : `Ver renglones (${c.renglones.length})`}
                </Button>
              </Group>
              {abierto(c.id) && <Renglones c={c} onRevisar={onRevisar} />}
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
                    aria-label={abierto(c.id) ? 'Ocultar renglones' : 'Ver renglones'}
                  >
                    {abierto(c.id) ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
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
              {abierto(c.id) && (
                <Table.Tr>
                  <Table.Td />
                  <Table.Td colSpan={6}>
                    <Renglones c={c} onRevisar={onRevisar} />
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
