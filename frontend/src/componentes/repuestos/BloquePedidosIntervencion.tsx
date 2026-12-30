import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useMediaQuery } from '@mantine/hooks';
import {
  Paper,
  Stack,
  Title,
  Text,
  Group,
  Button,
  Badge,
  Menu,
  ActionIcon,
  Alert,
  Skeleton,
  Anchor,
} from '@mantine/core';
import {
  IconPlus,
  IconDotsVertical,
  IconEdit,
  IconCheck,
  IconX,
  IconAlertCircle,
  IconInfoCircle,
  IconSend,
  IconClock,
} from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import { FichaProveedor } from './FichaProveedor';
import {
  IntervencionPedidosRespuesta,
  IntervencionRepuestosRespuesta,
  PedidoIntervencionItem,
  RecepcionPedidoRespuesta,
  SolicitudEnviadaRespuesta,
  SolicitudesIntervencionRespuesta,
} from '../../api/tipos';
import { formatCantidad, formatMoneda } from '../../lib/formato';
import { infoPedido, badgeColorStock } from '../../lib/repuestos';
import { observacionEspera, ofrecerReanudar, preguntarEspera, textoUsado } from '../../lib/compras';
import { ModalEsperaRepuestos } from '../acciones/ModalEsperaRepuestos';
import { ModalReanudar } from '../acciones/ModalReanudar';
import { ModalPedido } from './ModalPedido';
import { ModalRecibirPedido } from './ModalRecibirPedido';
import { ModalCancelarPedido } from './ModalCancelarPedido';
import { marcaSolicitudPedido, observacionEsperaSolicitud, tituloPedido } from '../../lib/solicitudesCompra';
import { ModalPedirACompras } from '../compras/ModalPedirACompras';
import { ListaSolicitudesCompra } from '../compras/ListaSolicitudesCompra';
import { ModalHorasServicio } from '../compras/ModalHorasServicio';
import { useCargaServicios } from '../compras/useCargaServicios';
import { datosRealizacion } from '../../lib/servicios';

export interface BloquePedidosIntervencionProps {
  intervencionId: number;
  estadoIntervencion: string;
  /** PC1: las acciones disponibles de la intervención, para preguntar por la espera y ofrecer reanudar. */
  acciones?: readonly string[];
  /** PC1, 6.1: la máquina está parada por esta intervención. */
  maquinaDetenida?: boolean;
  /** CO5, 1.5: desde "Agregar horas", abrir el diálogo con el servicio elegido. */
  cargarServicio?: boolean;
  onServicioAbierto?: () => void;
}

export function BloquePedidosIntervencion({
  intervencionId,
  estadoIntervencion,
  acciones = [],
  maquinaDetenida = false,
  cargarServicio = false,
  onServicioAbierto,
}: BloquePedidosIntervencionProps) {
  const [modalNuevoAbierto, setModalNuevoAbierto] = useState(false);
  const [pedidoParaEditar, setPedidoParaEditar] = useState<PedidoIntervencionItem | null>(null);
  const [pedidoParaRecibir, setPedidoParaRecibir] = useState<PedidoIntervencionItem | null>(null);
  const [pedidoParaCancelar, setPedidoParaCancelar] = useState<PedidoIntervencionItem | null>(null);
  // PC1, 6.1 y 6.3: después de cargar un pedido, la espera; después de recibir, reanudar
  const [pedidoParaEsperar, setPedidoParaEsperar] = useState<PedidoIntervencionItem | null>(null);
  const [estadoParaReanudar, setEstadoParaReanudar] = useState<string | null>(null);
  // CO1, 4.4 y 4.5: el diálogo "Pedir a compras" y la espera, una vez por solicitud
  const [pedirAbierto, setPedirAbierto] = useState(false);
  const [solicitudParaEsperar, setSolicitudParaEsperar] = useState<SolicitudEnviadaRespuesta | null>(null);
  // CO5 (D-051): los trabajos de terceros
  const { soloRealizados, conHoras } = useCargaServicios(intervencionId, estadoIntervencion);
  const [conServicio, setConServicio] = useState(false);
  const [pedidoParaHoras, setPedidoParaHoras] = useState<PedidoIntervencionItem | null>(null);
  useEffect(() => {
    if (!cargarServicio) return;
    setConServicio(true);
    setPedirAbierto(true);
    onServicioAbierto?.();
  }, [cargarServicio, onServicioAbierto]);
  // En el celular, el ⋮ de cada pedido va arriba a la derecha y del tamaño de un dedo
  const esCelular = useMediaQuery('(max-width: 48em)');

  const { data, isLoading, error } = useQuery<IntervencionPedidosRespuesta>({
    queryKey: ['intervencion', intervencionId, 'pedidos'],
    queryFn: () => clienteApi.get<IntervencionPedidosRespuesta>(`/api/intervenciones/${intervencionId}/pedidos`),
  });

  // CO1: si compras está habilitado y las solicitudes ya mandadas
  const { data: compras } = useQuery<SolicitudesIntervencionRespuesta>({
    queryKey: ['intervencion', intervencionId, 'solicitudes'],
    queryFn: () => clienteApi.get<SolicitudesIntervencionRespuesta>(`/api/intervenciones/${intervencionId}/solicitudes`),
  });
  const habilitado = Boolean(compras?.habilitado);

  // Los usos de la intervención: si el usuario puede cargarlos, y cuánto se usó de cada pedido
  const { data: repuestos } = useQuery<IntervencionRepuestosRespuesta>({
    queryKey: ['intervencion', intervencionId, 'repuestos'],
    queryFn: () => clienteApi.get<IntervencionRepuestosRespuesta>(`/api/intervenciones/${intervencionId}/repuestos`),
  });

  const alCrear = (p: PedidoIntervencionItem) => {
    if (preguntarEspera(estadoIntervencion, acciones)) setPedidoParaEsperar(p);
  };
  const alEnviar = (s: SolicitudEnviadaRespuesta) => {
    if (preguntarEspera(estadoIntervencion, acciones)) setSolicitudParaEsperar(s);
  };
  const alRecibir = (r: RecepcionPedidoRespuesta) => {
    if (ofrecerReanudar(r, acciones.includes('REANUDAR'))) setEstadoParaReanudar(r.intervencion_estado);
  };
  const irAlUso = (consumoId: number) => {
    // En el celular el uso es una tarjeta y en la computadora una fila: el que esté a la vista
    const destino = [...document.querySelectorAll<HTMLElement>(`[data-consumo="${consumoId}"]`)].find(
      (e) => e.getClientRects().length > 0
    );
    destino?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  if (isLoading) {
    return (
      <Paper p="md" withBorder>
        <Skeleton height={24} width={180} mb="sm" />
        <Skeleton height={50} />
      </Paper>
    );
  }

  if (error || !data) {
    return null;
  }

  const { pedidos, puede_crear, puede_gestionar } = data;

  // Solo se muestra si hay pedidos o si puede cargar alguno
  if (pedidos.length === 0 && !puede_crear && !soloRealizados) {
    return null;
  }

  /** "Usado: 4 de 10", con la cantidad del uso; si todavía no cargó, "Ver el uso". */
  const textoUsoDePedido = (p: PedidoIntervencionItem) => {
    const uso = repuestos?.consumos.find((c) => c.id === p.consumo_id);
    return uso ? textoUsado(uso.cantidad, p.cantidad) : 'Ver el uso';
  };

  const tienePedidosAbiertos = pedidos.some(
    (p) => p.estado === 'PENDIENTE' || p.estado === 'PEDIDO'
  );
  const esEsperaRepuestos = estadoIntervencion === 'EN_ESPERA_REPUESTOS';

  return (
    <Paper p="md" withBorder>
      <Stack gap="md">
        <Group justify="space-between" align="center">
          <Title order={4}>{habilitado ? 'Materiales y servicios' : 'Pedidos de repuestos'}</Title>
          {habilitado && (compras?.puede_solicitar || soloRealizados) && (
            <Button
              size="xs"
              variant="light"
              color="marca"
              leftSection={<IconSend size={14} />}
              onClick={() => {
                setConServicio(false);
                setPedirAbierto(true);
              }}
            >
              {soloRealizados ? 'Cargar un trabajo ya realizado' : 'Pedir materiales o servicios'}
            </Button>
          )}
          {!habilitado && puede_crear && (
            <Button
              size="xs"
              variant="light"
              color="marca"
              leftSection={<IconPlus size={14} />}
              onClick={() => setModalNuevoAbierto(true)}
            >
              Agregar pedido
            </Button>
          )}
        </Group>

        {esEsperaRepuestos && !tienePedidosAbiertos && puede_crear && (
          <Alert color="blue" icon={<IconInfoCircle size={16} />}>
            Cargá qué se pidió para seguir la demora.
          </Alert>
        )}

        {pedidos.length === 0 ? (
          <Text size="sm" c="dimmed">
            No hay pedidos de repuestos para esta intervención.
          </Text>
        ) : (
          <Stack gap="xs">
            {pedidos.map((p) => {
              const info = infoPedido(p);
              const estaAbierto = p.estado === 'PENDIENTE' || p.estado === 'PEDIDO';
              const titulo = habilitado || p.tipo === 'SERVICIO'
                ? tituloPedido(p, formatCantidad)
                : p.repuesto
                  ? `${p.repuesto.nombre} × ${formatCantidad(p.cantidad)} ${p.repuesto.unidad}`
                  : `${p.descripcion} × ${formatCantidad(p.cantidad)}`;
              const marca = marcaSolicitudPedido(p, habilitado);
              // CO4, 1.1: una sola etiqueta. "Sin enviar" va en lugar de "Por pedir"
              const sinEnviar = marca !== null && !p.solicitud;
              const realizado = habilitado ? datosRealizacion(p) : null;
              // CO5: un servicio se marca recién después de mandarlo a administración
              const puedeRecibir = !(habilitado && p.tipo === 'SERVICIO' && !p.solicitud);
              const botonHoras = realizado && puede_gestionar && conHoras &&
                ['EN_PROCESO', 'EN_ESPERA_REPUESTOS', 'FINALIZADA'].includes(estadoIntervencion) && (
                  <Button
                    size={esCelular ? 'sm' : 'xs'}
                    variant={esCelular ? 'default' : 'subtle'}
                    leftSection={<IconClock size={14} />}
                    onClick={() => setPedidoParaHoras(p)}
                  >
                    {realizado.horas ? 'Corregir horas' : 'Cargar horas'}
                  </Button>
                );

              return (
                <Paper
                  key={p.id}
                  p="xs"
                  withBorder
                  // LE1, 7.3: con bg y no con style.backgroundColor. El tema le pone bg a todo Paper
                  // (background, la propiedad corta), y mezclarla con backgroundColor hacía saltar
                  // el aviso de React cuando el pedido cambiaba de abierto a recibido
                  bg={estaAbierto ? 'var(--mantine-color-body)' : 'var(--sm-fondo-grupo)'}
                >
                  <Group
                    justify="space-between"
                    align={esCelular ? 'flex-start' : 'center'}
                    wrap={esCelular ? 'nowrap' : 'wrap'}
                  >
                    <Stack gap={2} style={esCelular ? { minWidth: 0, flex: 1 } : undefined}>
                      <Group gap="xs" align="center">
                        <Text size="sm" fw={600}>
                          {titulo}
                        </Text>
                        <Badge color={sinEnviar ? marca.color : badgeColorStock(info.color)} variant="light" size="sm">
                          {sinEnviar ? marca.texto : realizado ? 'Realizado' : info.etiqueta}
                        </Badge>
                        {marca && !sinEnviar && (
                          <Text size="xs" c={marca.color === 'yellow' ? 'var(--mantine-color-yellow-light-color)' : marca.color}>
                            {marca.texto}
                          </Text>
                        )}
                      </Group>
                      {/* CO4, 3.2: el "·" va al final de cada dato, así ningún renglón empieza con uno */}
                      {realizado && (
                        <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                          Realizado{realizado.dia && ` el ${realizado.dia}`}
                          {realizado.por && <> por <FichaProveedor proveedor={realizado.por} size="xs" /></>}
                          {realizado.horas && `, ${realizado.horas}`}
                        </Text>
                      )}
                      <Group gap="xs" align="center">
                        {p.proveedor && !realizado?.por && (
                          <Text size="xs" c="dimmed">
                            {habilitado ? 'Proveedor sugerido' : 'Proveedor'}: <FichaProveedor proveedor={p.proveedor} size="xs" />
                            {(info.plazo || p.observacion) && ' ·'}
                          </Text>
                        )}
                        {info.plazo && (
                          <Text
                            size="xs"
                            c={info.atrasado ? 'red' : 'dimmed'}
                            fw={info.atrasado ? 700 : 400}
                          >
                            {info.plazo}
                            {p.observacion && ' ·'}
                          </Text>
                        )}
                        {p.observacion && (
                          <Text size="xs" c="dimmed">
                            {p.observacion}
                          </Text>
                        )}
                      </Group>
                      {(p.comprobante || p.costo_unitario !== null || p.consumo_id !== null) && (
                        <Group gap="xs" align="center">
                          {p.comprobante && (
                            <Text size="xs" c="dimmed">
                              Comprobante: {p.comprobante}
                              {p.costo_unitario !== null && ' ·'}
                            </Text>
                          )}
                          {p.costo_unitario !== null && (
                            <Text size="xs" c="dimmed">
                              {formatMoneda(p.costo_unitario)} c/u
                            </Text>
                          )}
                          {p.consumo_id !== null && (
                            <Anchor
                              size="xs"
                              href={`#consumo-${p.consumo_id}`}
                              onClick={(e) => {
                                e.preventDefault();
                                if (p.consumo_id !== null) irAlUso(p.consumo_id);
                              }}
                            >
                              {textoUsoDePedido(p)}
                            </Anchor>
                          )}
                        </Group>
                      )}
                      {/* En el celular va abajo, para no apretar el texto */}
                      {esCelular && botonHoras && <Group mt={4}>{botonHoras}</Group>}
                    </Stack>

                    {!esCelular && botonHoras}
                    {puede_gestionar && estaAbierto && (
                      <Menu position="bottom-end" shadow="md">
                        <Menu.Target>
                          <ActionIcon
                            variant="subtle"
                            color="gray"
                            size={esCelular ? 40 : 'sm'}
                            aria-label="Acciones del pedido"
                          >
                            <IconDotsVertical size={esCelular ? 20 : 14} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item
                            leftSection={<IconEdit size={14} />}
                            onClick={() => setPedidoParaEditar(p)}
                          >
                            Editar
                          </Menu.Item>
                          {puedeRecibir && (
                            <Menu.Item
                              color="green"
                              leftSection={<IconCheck size={14} />}
                              onClick={() => setPedidoParaRecibir(p)}
                            >
                              {p.tipo === 'SERVICIO' ? 'Marcar como realizado' : 'Recibir'}
                            </Menu.Item>
                          )}
                          <Menu.Item
                            color="red"
                            leftSection={<IconX size={14} />}
                            onClick={() => setPedidoParaCancelar(p)}
                          >
                            Cancelar
                          </Menu.Item>
                        </Menu.Dropdown>
                      </Menu>
                    )}
                  </Group>
                </Paper>
              );
            })}
          </Stack>
        )}

        {compras && <ListaSolicitudesCompra intervencionId={intervencionId} solicitudes={compras.solicitudes} habilitado={habilitado} />}
      </Stack>

      {/* Modales */}
      <ModalPedido
        abierto={modalNuevoAbierto}
        onCerrar={() => setModalNuevoAbierto(false)}
        intervencionId={intervencionId}
        onCreado={alCrear}
      />

      <ModalPedido
        abierto={Boolean(pedidoParaEditar)}
        onCerrar={() => setPedidoParaEditar(null)}
        intervencionId={intervencionId}
        pedido={pedidoParaEditar}
        compras={habilitado}
      />

      <ModalPedirACompras
        abierto={pedirAbierto}
        onCerrar={() => setPedirAbierto(false)}
        intervencionId={intervencionId}
        emailCompras={compras?.email_compras ?? null}
        onEnviada={alEnviar}
        conServicio={conServicio}
        soloRealizados={soloRealizados}
        conHoras={conHoras}
      />

      <ModalHorasServicio pedido={pedidoParaHoras} onCerrar={() => setPedidoParaHoras(null)} estadoIntervencion={estadoIntervencion} />

      <ModalRecibirPedido
        abierto={Boolean(pedidoParaRecibir)}
        onCerrar={() => setPedidoParaRecibir(null)}
        pedido={pedidoParaRecibir}
        usoEnIntervencion={{ estado: estadoIntervencion, puedeRegistrar: Boolean(repuestos?.puede_registrar) }}
        onRecibido={alRecibir}
        ocultarCostoYComprobante={habilitado}
        estadoIntervencion={estadoIntervencion}
      />

      <ModalEsperaRepuestos
        abierto={Boolean(pedidoParaEsperar)}
        onCerrar={() => setPedidoParaEsperar(null)}
        intervencionId={intervencionId}
        estadoAlAbrir={estadoIntervencion}
        textoArriba="Cargaste un pedido. ¿La intervención queda esperando este repuesto?"
        avisoMaquina={maquinaDetenida ? 'La máquina va a figurar como Detenida mientras se espera' : undefined}
        observacionInicial={pedidoParaEsperar ? observacionEspera(pedidoParaEsperar) : undefined}
        textoConfirmar="Sí, esperar"
        textoCancelar="No, sigue en proceso"
      />

      {/* CO1, 4.5: una sola vez, después de enviar; "Sí, esperar" es el principal */}
      <ModalEsperaRepuestos
        abierto={Boolean(solicitudParaEsperar)}
        onCerrar={() => setSolicitudParaEsperar(null)}
        intervencionId={intervencionId}
        estadoAlAbrir={estadoIntervencion}
        textoArriba="Mandaste el requerimiento a administración. ¿La intervención queda esperando lo pedido?"
        avisoMaquina={maquinaDetenida ? 'La máquina va a figurar como Detenida mientras se espera' : undefined}
        observacionInicial={solicitudParaEsperar ? observacionEsperaSolicitud(solicitudParaEsperar) : undefined}
        textoConfirmar="Sí, esperar"
        textoCancelar="No, sigue en proceso"
      />

      <ModalReanudar
        abierto={estadoParaReanudar !== null}
        onCerrar={() => setEstadoParaReanudar(null)}
        intervencionId={intervencionId}
        estadoAlAbrir={estadoParaReanudar ?? ''}
        textoArriba="Llegó lo último que faltaba. ¿Reanudar la intervención?"
        textoConfirmar="Reanudar"
        textoCancelar="Todavía no"
      />

      <ModalCancelarPedido
        abierto={Boolean(pedidoParaCancelar)}
        onCerrar={() => setPedidoParaCancelar(null)}
        pedido={pedidoParaCancelar}
      />
    </Paper>
  );
}
