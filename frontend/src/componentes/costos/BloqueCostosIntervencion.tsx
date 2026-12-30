import { useState } from 'react';
import { Link } from 'react-router';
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
} from '@mantine/core';
import { IconPlus, IconDotsVertical, IconBan, IconAlertCircle } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import { IntervencionCostosRespuesta, RenglonCosto, TipoCosto } from '../../api/tipos';
import { useAuth } from '../../auth/AuthContext';
import { formatFechaHora, formatMoneda } from '../../lib/formato';
import { nombreCompleto } from '../../lib/personas';
import { etiquetaTipoCosto, filasResumenCostos, formatHoras, textoImporteRenglon } from '../../lib/costos';
import { textoCostosPendientes, textoPorRevisar } from '../../lib/costosRecibidos';
import { useCargaServicios } from '../compras/useCargaServicios';
import { useComprasHabilitado } from '../compras/useComprasHabilitado';
import { CostosRecibidosIntervencion } from './CostosRecibidosIntervencion';
import { ModalCosto } from './ModalCosto';
import { ModalAnularCosto } from './ModalAnularCosto';
import { TarjetasCostos } from './TarjetasCostos';
import { FichaProveedor } from '../repuestos/FichaProveedor';

export interface BloqueCostosIntervencionProps {
  intervencionId: number;
  estadoIntervencion: string;
  /** CO5, 1.5: abre "Pedir materiales o servicios" con el servicio elegido. */
  onCargarServicio?: () => void;
}

/**
 * R3: bloque "Costos". Solo se muestra con ve_costos.
 * CO3, 6.2 (D-048): con el circuito activado, los costos llegan del sistema contable y a mano se
 * cargan solo horas y ajustes.
 */
export function BloqueCostosIntervencion({ intervencionId, estadoIntervencion, onCargarServicio }: BloqueCostosIntervencionProps) {
  const [modalCostoAbierto, setModalCostoAbierto] = useState(false);
  const [soloTipo, setSoloTipo] = useState<TipoCosto | undefined>(undefined);
  const circuito = useComprasHabilitado();
  const { puede: puedeCargarServicio } = useCargaServicios(intervencionId, estadoIntervencion);
  const { tienePermiso } = useAuth();
  const [renglonParaAnular, setRenglonParaAnular] = useState<RenglonCosto | null>(null);

  const { data, isLoading, error } = useQuery<IntervencionCostosRespuesta>({
    queryKey: ['intervencion', intervencionId, 'costos'],
    queryFn: () => clienteApi.get<IntervencionCostosRespuesta>(`/api/intervenciones/${intervencionId}/costos`),
  });

  if (isLoading) {
    return (
      <Paper p="md" withBorder>
        <Skeleton height={24} width={120} mb="sm" />
        <Skeleton height={60} />
      </Paper>
    );
  }

  if (error || !data) {
    return (
      <Alert color="red" icon={<IconAlertCircle size={16} />}>
        Error al cargar los costos de la intervención.
      </Alert>
    );
  }

  const { renglones, resumen, horas_mano_obra, ve_costos, puede_registrar, puede_anular } = data;

  if (!ve_costos) {
    return null;
  }

  const sinCorte = { whiteSpace: 'nowrap' as const };
  const pendientes = textoCostosPendientes(data.costos_pendientes);
  const porRevisar = textoPorRevisar(data.recibidos);
  const abrirCosto = (tipo?: TipoCosto) => {
    setSoloTipo(tipo);
    setModalCostoAbierto(true);
  };

  return (
    <Paper p="md" withBorder>
      <Stack gap="md">
        <Title order={4}>Costos</Title>

        {/* Resumen */}
        {resumen && (
          <Stack gap={4}>
            {filasResumenCostos(resumen).map((f) => (
              <Group
                key={f.clave}
                justify="space-between"
                wrap="nowrap"
                pt={f.esTotal ? 'xs' : undefined}
                style={f.esTotal ? { borderTop: '1px solid var(--mantine-color-gray-3)' } : undefined}
              >
                <Text size="sm" fw={f.esTotal ? 700 : 400}>
                  {f.etiqueta}
                </Text>
                <Text size="sm" fw={f.esTotal ? 700 : 400} style={sinCorte}>
                  {formatMoneda(f.importe)}
                </Text>
              </Group>
            ))}
          </Stack>
        )}

        {horas_mano_obra > 0 && (
          <Text size="sm" c="dimmed">
            Mano de obra: {formatHoras(horas_mano_obra)}
          </Text>
        )}

        {pendientes && (
          <Text size="sm" c="var(--mantine-color-yellow-light-color)">
            {pendientes}.
          </Text>
        )}
        {porRevisar && (
          <Alert color="yellow" variant="light" icon={<IconAlertCircle size={16} />}>
            {porRevisar}.{' '}
            {circuito && tienePermiso('REPUESTOS_GESTIONAR') && (
              <Link
                to={`/repuestos?vista=costos&intervencion=${intervencionId}&por_revisar=1`}
                style={{ color: 'inherit', textDecoration: 'underline', whiteSpace: 'nowrap' }}
              >
                Ver los costos por revisar
              </Link>
            )}
          </Alert>
        )}

        <CostosRecibidosIntervencion recibidos={data.recibidos} />

        {/* Renglones */}
        {circuito && renglones.length > 0 && (
          <TarjetasCostos renglones={renglones} puedeAnular={puede_anular} onAnular={setRenglonParaAnular} />
        )}
        {renglones.length === 0 ? (
          <Text size="sm" c="dimmed">
            {circuito ? 'Todavía no hay horas ni ajustes cargados.' : 'Todavía no se cargaron costos además de los repuestos.'}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={640} visibleFrom={circuito ? 'sm' : undefined}>
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Tipo</Table.Th>
                  <Table.Th>Detalle</Table.Th>
                  <Table.Th>Horas</Table.Th>
                  <Table.Th style={sinCorte}>Importe</Table.Th>
                  <Table.Th>Registró</Table.Th>
                  {puede_anular && <Table.Th style={{ width: 40 }}></Table.Th>}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {renglones.map((r) => {
                  // MQ1, 4.4: el proveedor de la mano de obra externa abre su ficha
                  const quien = r.persona ? nombreCompleto(r.persona) : r.proveedor ? <FichaProveedor proveedor={r.proveedor} size="xs" /> : null;
                  return (
                    <Table.Tr key={r.id} style={{ opacity: r.anulado ? 0.6 : 1 }}>
                      <Table.Td style={{ textDecoration: r.anulado ? 'line-through' : 'none' }}>
                        <Text size="sm" style={sinCorte}>
                          {etiquetaTipoCosto(r.tipo)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" fw={500} style={{ textDecoration: r.anulado ? 'line-through' : 'none' }}>
                          {r.descripcion}
                        </Text>
                        {quien && (
                          <Text size="xs" c="dimmed" style={{ textDecoration: r.anulado ? 'line-through' : 'none' }}>
                            {quien}
                          </Text>
                        )}
                        {r.anulado && (
                          <Text size="xs" c="dimmed">
                            Anulado por {nombreCompleto(r.anulado_por)} el {formatFechaHora(r.anulado_en)}:{' '}
                            {r.motivo_anulacion}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td style={{ textDecoration: r.anulado ? 'line-through' : 'none' }}>
                        <Text size="sm" style={sinCorte}>
                          {formatHoras(r.horas)}
                        </Text>
                      </Table.Td>
                      <Table.Td style={{ ...sinCorte, textDecoration: r.anulado ? 'line-through' : 'none' }}>
                        <Text size="sm" style={sinCorte}>
                          {/* AJ1 (D-040): la mano de obra interna, "Sin costo" */}
                          {textoImporteRenglon(r, circuito)}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">
                          {nombreCompleto(r.registrado_por)}
                          <br />
                          <span style={{ color: 'var(--mantine-color-dimmed)' }}>{formatFechaHora(r.registrado_en)}</span>
                        </Text>
                      </Table.Td>
                      {puede_anular && (
                        <Table.Td>
                          {!r.anulado && (
                            <Menu position="bottom-end" shadow="md">
                              <Menu.Target>
                                <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Acciones del renglón">
                                  <IconDotsVertical size={14} />
                                </ActionIcon>
                              </Menu.Target>
                              <Menu.Dropdown>
                                <Menu.Item
                                  color="red"
                                  leftSection={<IconBan size={14} />}
                                  onClick={() => setRenglonParaAnular(r)}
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
        )}

        {puede_registrar && !circuito && (
          <Group>
            <Button size="xs" variant="light" color="marca" leftSection={<IconPlus size={14} />} onClick={() => abrirCosto()}>
              Agregar costo
            </Button>
          </Group>
        )}
        {puede_registrar && circuito && (
          <Group gap="xs">
            <Button size="sm" variant="light" color="marca" leftSection={<IconPlus size={14} />} onClick={() => abrirCosto('MANO_OBRA')}>
              Agregar horas
            </Button>
            <Button size="sm" variant="light" color="marca" leftSection={<IconPlus size={14} />} onClick={() => abrirCosto('AJUSTE')}>
              Agregar ajuste
            </Button>
          </Group>
        )}
      </Stack>

      <ModalCosto
        abierto={modalCostoAbierto}
        onCerrar={() => setModalCostoAbierto(false)}
        intervencionId={intervencionId}
        estadoIntervencion={estadoIntervencion}
        soloTipo={soloTipo}
        onCargarServicio={
          puedeCargarServicio && onCargarServicio
            ? () => {
                setModalCostoAbierto(false);
                onCargarServicio();
              }
            : undefined
        }
      />

      <ModalAnularCosto
        abierto={Boolean(renglonParaAnular)}
        onCerrar={() => setRenglonParaAnular(null)}
        intervencionId={intervencionId}
        renglon={renglonParaAnular}
      />
    </Paper>
  );
}
