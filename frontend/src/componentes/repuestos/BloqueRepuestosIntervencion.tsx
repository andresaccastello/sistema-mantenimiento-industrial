import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Paper,
  Stack,
  Title,
  Text,
  Table,
  Group,
  Button,
  Menu,
  ActionIcon,
  Alert,
  Skeleton,
  Badge,
  Tooltip,
} from '@mantine/core';
import {
  IconPlus,
  IconDotsVertical,
  IconBan,
  IconAlertTriangle,
  IconAlertCircle,
} from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import { IntervencionRepuestosRespuesta, IntervencionTareasRespuesta } from '../../api/tipos';
import { formatCantidad, formatFechaHora, formatMoneda } from '../../lib/formato';
import { nombreCompleto } from '../../lib/personas';
import { textoPrevistosSinConfirmar } from '../../lib/preventivos';
import { ModalConsumo } from './ModalConsumo';
import { ModalAnularConsumo, ConsumoParaAnular } from './ModalAnularConsumo';
import { useComprasHabilitado } from '../compras/useComprasHabilitado';
import { pideMotivoSinPedido, textoMotivoSinPedido } from '../../lib/solicitudesCompra';
import { textoCostosPendientes, textoCostoUso } from '../../lib/costosRecibidos';

export interface BloqueRepuestosIntervencionProps {
  intervencionId: number;
  estadoIntervencion: string;
  /** Si la intervención viene de un plan: solo entonces hay repuestos previstos. */
  conPlan?: boolean;
}

export function BloqueRepuestosIntervencion({
  intervencionId,
  estadoIntervencion,
  conPlan = false,
}: BloqueRepuestosIntervencionProps) {
  const [modalConsumoAbierto, setModalConsumoAbierto] = useState(false);
  const [consumoParaAnular, setConsumoParaAnular] = useState<ConsumoParaAnular | null>(null);
  // CO1, 8.3: con la función habilitada, el camino normal es el requerimiento; cargarlo a mano es la excepción
  const comprasHabilitado = useComprasHabilitado();
  const sinRequerimiento = pideMotivoSinPedido(comprasHabilitado, estadoIntervencion);

  const { data, isLoading, error } = useQuery<IntervencionRepuestosRespuesta>({
    queryKey: ['intervencion', intervencionId, 'repuestos'],
    queryFn: () => clienteApi.get<IntervencionRepuestosRespuesta>(`/api/intervenciones/${intervencionId}/repuestos`),
  });

  const { data: tareas } = useQuery<IntervencionTareasRespuesta>({
    queryKey: ['intervencion', intervencionId, 'tareas'],
    queryFn: () => clienteApi.get<IntervencionTareasRespuesta>(`/api/intervenciones/${intervencionId}/tareas`),
    enabled: conPlan,
  });

  if (isLoading) {
    return (
      <Paper p="md" withBorder>
        <Skeleton height={24} width={180} mb="sm" />
        <Skeleton height={60} />
      </Paper>
    );
  }

  if (error || !data) {
    return (
      <Alert color="red" icon={<IconAlertCircle size={16} />}>
        Error al cargar los repuestos de la intervención.
      </Alert>
    );
  }

  const { consumos, total_repuestos, ve_costos, puede_registrar, puede_anular } = data;
  const tieneConsumosVigentes = consumos.some((c) => !c.anulado);
  const esCancelada = estadoIntervencion === 'CANCELADA';
  const pendientes = textoCostosPendientes(data.costos_pendientes);
  const llegaronCostos = comprasHabilitado && data.recibidos.some((r) => r.estado === 'ASIGNADO');
  // CO4, 3.1: con el circuito, el total está en "Costos"
  const muestraTotal = !comprasHabilitado;
  const notaPrevistos = textoPrevistosSinConfirmar(tareas?.resumen.previstos_sin_confirmar ?? 0);

  return (
    <Paper p="md" withBorder>
      <Stack gap="md">
        <Group justify="space-between" align="center">
          <Title order={4}>Repuestos usados</Title>
          {puede_registrar && (
            <Button
              size="xs"
              variant={sinRequerimiento ? 'default' : 'light'}
              color={sinRequerimiento ? undefined : 'marca'}
              leftSection={<IconPlus size={14} />}
              onClick={() => setModalConsumoAbierto(true)}
            >
              {sinRequerimiento ? 'Cargar sin requerimiento' : 'Agregar repuesto'}
            </Button>
          )}
        </Group>

        {notaPrevistos && (
          <Text size="sm" c="dimmed">
            {notaPrevistos}
          </Text>
        )}

        {esCancelada && tieneConsumosVigentes && puede_anular && (
          <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
            La intervención está cancelada. Si algún repuesto no se usó, anulalo para devolverlo al
            stock.
          </Alert>
        )}

        {consumos.length === 0 ? (
          <Text size="sm" c="dimmed">
            {llegaronCostos ? 'Todavía no cargaste qué repuestos usaste.' : 'Todavía no se registraron repuestos.'}
          </Text>
        ) : (
          <>
          {/* Debajo de sm, una tarjeta por uso: el importe y "Anular" quedan a la vista, sin deslizar la tabla */}
          <Stack gap="xs" hiddenFrom="sm">
            {consumos.map((c) => (
              <Paper
                key={c.id}
                data-consumo={c.id}
                withBorder
                radius="md"
                p="sm"
                style={{ opacity: c.anulado ? 0.6 : 1 }}
              >
                <Stack gap={6}>
                  <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
                    <Text size="sm" fw={500} td={c.anulado ? 'line-through' : undefined} style={{ minWidth: 0 }}>
                      {c.repuesto.codigo ? `${c.repuesto.codigo} · ${c.repuesto.nombre}` : c.repuesto.nombre}
                    </Text>
                    {ve_costos && (
                      <Text
                        size="sm"
                        fw={600}
                        td={c.anulado ? 'line-through' : undefined}
                        ta="right"
                        // "Incluido en los costos del requerimiento 216" no entra en un renglón
                        style={c.costo_requerimiento ? { flex: '0 1 50%' } : { flexShrink: 0, whiteSpace: 'nowrap' }}
                      >
                        {textoCostoUso(c, consumos, data.recibidos)}
                      </Text>
                    )}
                  </Group>
                  <Text size="sm" c="dimmed">
                    {formatCantidad(c.cantidad)} {c.repuesto.unidad}
                    {ve_costos && !c.costo_por_recibir ? ` × ${formatMoneda(c.costo_unitario_aplicado)}` : ''}
                  </Text>
                  {c.motivo_sin_pedido && (
                    <Group gap={6} wrap="wrap">
                      <Badge color="gray" variant="light" size="sm">
                        Sin requerimiento
                      </Badge>
                      <Text size="xs" c="dimmed">
                        {textoMotivoSinPedido(c.motivo_sin_pedido)}
                      </Text>
                    </Group>
                  )}
                  {c.anulado ? (
                    <Text size="xs" c="dimmed">
                      Anulado por {nombreCompleto(c.anulado_por)} el {formatFechaHora(c.anulado_en)}: {c.motivo_anulacion}
                    </Text>
                  ) : (
                    c.observacion && (
                      <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                        {c.observacion}
                      </Text>
                    )
                  )}
                  <Text size="xs" c="dimmed">
                    {nombreCompleto(c.registrado_por)} · {formatFechaHora(c.registrado_en)}
                  </Text>
                  {puede_anular && !c.anulado && (
                    <Group>
                      <Button
                        variant="default"
                        color="red"
                        leftSection={<IconBan size={16} />}
                        onClick={() =>
                          setConsumoParaAnular({
                            id: c.id,
                            repuesto: c.repuesto,
                            cantidad: c.cantidad,
                            movio_stock: c.movio_stock,
                          })
                        }
                      >
                        Anular
                      </Button>
                    </Group>
                  )}
                </Stack>
              </Paper>
            ))}
          </Stack>
          <Table.ScrollContainer minWidth={600} visibleFrom="sm">
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Repuesto</Table.Th>
                  <Table.Th>Cantidad</Table.Th>
                  {ve_costos && <Table.Th style={{ whiteSpace: 'nowrap' }}>Costo unitario</Table.Th>}
                  {ve_costos && <Table.Th style={{ whiteSpace: 'nowrap' }}>Importe</Table.Th>}
                  <Table.Th>Registró</Table.Th>
                  {puede_anular && <Table.Th style={{ width: 40 }}></Table.Th>}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {consumos.map((c) => {
                  const nombreRepuesto = c.repuesto.codigo
                    ? `${c.repuesto.codigo} · ${c.repuesto.nombre}`
                    : c.repuesto.nombre;

                  return (
                    <Table.Tr
                      key={c.id}
                      id={`consumo-${c.id}`}
                      data-consumo={c.id}
                      style={{
                        opacity: c.anulado ? 0.6 : 1,
                        textDecoration: c.anulado ? 'line-through' : 'none',
                      }}
                    >
                      <Table.Td>
                        <Group gap={6} wrap="wrap">
                          <Text size="sm" fw={500}>
                            {nombreRepuesto}
                          </Text>
                          {c.motivo_sin_pedido && (
                            <Tooltip label={textoMotivoSinPedido(c.motivo_sin_pedido)} withArrow>
                              <Badge color="gray" variant="light" size="sm" style={{ textDecoration: 'none' }}>
                                Sin requerimiento
                              </Badge>
                            </Tooltip>
                          )}
                        </Group>
                        {c.anulado ? (
                          <Text size="xs" c="dimmed" style={{ textDecoration: 'none' }}>
                            Anulado por {nombreCompleto(c.anulado_por)} el{' '}
                            {formatFechaHora(c.anulado_en)}: {c.motivo_anulacion}
                          </Text>
                        ) : (
                          c.observacion && (
                            <Text size="xs" c="dimmed">
                              {c.observacion}
                            </Text>
                          )
                        )}
                      </Table.Td>

                      <Table.Td>
                        <Text size="sm">
                          {formatCantidad(c.cantidad)} {c.repuesto.unidad}
                        </Text>
                      </Table.Td>

                      {ve_costos && (
                        <Table.Td style={{ whiteSpace: 'nowrap' }}>
                          <Text size="sm">{c.costo_por_recibir ? '—' : formatMoneda(c.costo_unitario_aplicado)}</Text>
                        </Table.Td>
                      )}

                      {ve_costos && (
                        <Table.Td style={{ whiteSpace: c.costo_requerimiento ? 'normal' : 'nowrap' }}>
                          <Text size="sm">{textoCostoUso(c, consumos, data.recibidos)}</Text>
                        </Table.Td>
                      )}

                      <Table.Td>
                        <Text size="xs">
                          {nombreCompleto(c.registrado_por)}
                          <br />
                          <span style={{ color: 'var(--mantine-color-dimmed)' }}>
                            {formatFechaHora(c.registrado_en)}
                          </span>
                        </Text>
                      </Table.Td>

                      {puede_anular && (
                        <Table.Td>
                          {!c.anulado && (
                            <Menu position="bottom-end" shadow="md">
                              <Menu.Target>
                                <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Acciones del consumo">
                                  <IconDotsVertical size={14} />
                                </ActionIcon>
                              </Menu.Target>
                              <Menu.Dropdown>
                                <Menu.Item
                                  color="red"
                                  leftSection={<IconBan size={14} />}
                                  onClick={() =>
                                    setConsumoParaAnular({
                                      id: c.id,
                                      repuesto: c.repuesto,
                                      cantidad: c.cantidad,
                                      movio_stock: c.movio_stock,
                                    })
                                  }
                                >
                                  Anular
                                </Menu.Item>
                              </Menu.Dropdown>
                            </Menu>
                          )}
                        </Table.Td>
                      )}
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          </>
        )}

        {ve_costos && (muestraTotal || pendientes) && (
          <Group justify={pendientes ? 'space-between' : 'flex-end'} gap="xs" pt="xs" style={{ borderTop: '1px solid var(--sm-linea)' }}>
            {pendientes && (
              <Text size="sm" c="var(--mantine-color-yellow-light-color)">
                {pendientes}.
              </Text>
            )}
            {muestraTotal && (
              <Text size="sm" fw={700}>
                Total en repuestos: {formatMoneda(total_repuestos)}
              </Text>
            )}
          </Group>
        )}
      </Stack>

      {/* Modales */}
      <ModalConsumo
        abierto={modalConsumoAbierto}
        onCerrar={() => setModalConsumoAbierto(false)}
        intervencionId={intervencionId}
        estadoIntervencion={estadoIntervencion}
        pideMotivoSinPedido={sinRequerimiento}
      />

      <ModalAnularConsumo
        abierto={Boolean(consumoParaAnular)}
        onCerrar={() => setConsumoParaAnular(null)}
        intervencionId={intervencionId}
        consumo={consumoParaAnular}
      />
    </Paper>
  );
}
