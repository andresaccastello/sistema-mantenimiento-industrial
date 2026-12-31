import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useMediaQuery } from '@mantine/hooks';
import { ActionIcon, Anchor, Badge, Button, Group, Menu, Paper, Stack, Text } from '@mantine/core';
import { IconCheck, IconClock, IconDotsVertical, IconEdit, IconX } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { IntervencionRepuestosRespuesta, PedidoIntervencionItem, RecepcionPedidoRespuesta } from '../../api/tipos';
import { ofrecerReanudar, textoUsado } from '../../lib/compras';
import { formatCantidad, formatMoneda } from '../../lib/formato';
import { badgeColorStock, infoPedido } from '../../lib/repuestos';
import { datosRealizacion } from '../../lib/servicios';
import { marcaSolicitudPedido, tituloPedido } from '../../lib/solicitudesCompra';
import { ModalReanudar } from '../acciones/ModalReanudar';
import { ModalHorasServicio } from '../compras/ModalHorasServicio';
import { useCargaServicios } from '../compras/useCargaServicios';
import { FichaProveedor } from './FichaProveedor';
import { ModalCancelarPedido } from './ModalCancelarPedido';
import { ModalPedido } from './ModalPedido';
import { ModalRecibirPedido } from './ModalRecibirPedido';

interface Props {
  intervencionId: number;
  estadoIntervencion: string;
  pedidos: PedidoIntervencionItem[];
  puedeGestionar: boolean;
  /** Las acciones disponibles de la intervención, para ofrecer reanudar al recibir lo último. */
  acciones: readonly string[];
  /** Ir al uso que salió de un pedido. Sin esto, se dice y no lleva a ningún lado. */
  onVerUso?: (consumoId: number) => void;
}

/**
 * Los pedidos de una intervención, con sus acciones: en la intervención y, desde la CO6, al abrir un
 * requerimiento, donde cada pedido es un renglón.
 */
export function ListaPedidos({ intervencionId, estadoIntervencion, pedidos, puedeGestionar, acciones, onVerUso }: Props) {
  const [pedidoParaEditar, setPedidoParaEditar] = useState<PedidoIntervencionItem | null>(null);
  const [pedidoParaRecibir, setPedidoParaRecibir] = useState<PedidoIntervencionItem | null>(null);
  const [pedidoParaCancelar, setPedidoParaCancelar] = useState<PedidoIntervencionItem | null>(null);
  const [pedidoParaHoras, setPedidoParaHoras] = useState<PedidoIntervencionItem | null>(null);
  // PC1, 6.3: después de recibir, reanudar
  const [estadoParaReanudar, setEstadoParaReanudar] = useState<string | null>(null);
  const { circuito: habilitado, conHoras, corrige } = useCargaServicios(intervencionId, estadoIntervencion);
  // En el celular, el ⋮ de cada pedido va arriba a la derecha y del tamaño de un dedo
  const esCelular = useMediaQuery('(max-width: 48em)');

  // Los usos de la intervención: si el usuario puede cargarlos, y cuánto se usó de cada pedido
  const { data: repuestos } = useQuery<IntervencionRepuestosRespuesta>({
    queryKey: ['intervencion', intervencionId, 'repuestos'],
    queryFn: () => clienteApi.get<IntervencionRepuestosRespuesta>(`/api/intervenciones/${intervencionId}/repuestos`),
  });

  const alRecibir = (r: RecepcionPedidoRespuesta) => {
    if (ofrecerReanudar(r, acciones.includes('REANUDAR'))) setEstadoParaReanudar(r.intervencion_estado);
  };

  /** "Usado: 4 de 10", con la cantidad del uso; si todavía no cargó, "Ver el uso". */
  const textoUsoDePedido = (p: PedidoIntervencionItem) => {
    const uso = repuestos?.consumos.find((c) => c.id === p.consumo_id);
    return uso ? textoUsado(uso.cantidad, p.cantidad) : 'Ver el uso';
  };

  return (
    <>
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
          // CO6, 4: quién vino, la fecha y las horas; con horas cargadas, hacen falta los permisos de los costos
          const botonHoras = realizado && puedeGestionar && (conHoras || (!realizado.horas && (estadoIntervencion !== 'FINALIZADA' || corrige))) &&
            ['EN_PROCESO', 'EN_ESPERA_REPUESTOS', 'FINALIZADA'].includes(estadoIntervencion) && (
              <Button
                size={esCelular ? 'sm' : 'xs'}
                variant={esCelular ? 'default' : 'subtle'}
                leftSection={<IconClock size={14} />}
                onClick={() => setPedidoParaHoras(p)}
              >
                {conHoras && !realizado.horas ? 'Cargar horas o corregir' : 'Corregir'}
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
                      {!onVerUso && repuestos?.consumos.some((c) => c.id === p.consumo_id) && (
                        <Text size="xs" c="dimmed">
                          {textoUsoDePedido(p)}
                        </Text>
                      )}
                      {p.consumo_id !== null && onVerUso && (
                        <Anchor
                          size="xs"
                          href={`#consumo-${p.consumo_id}`}
                          onClick={(e) => {
                            e.preventDefault();
                            if (p.consumo_id !== null) onVerUso(p.consumo_id);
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
                {puedeGestionar && estaAbierto && (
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

      <ModalPedido
        abierto={Boolean(pedidoParaEditar)}
        onCerrar={() => setPedidoParaEditar(null)}
        intervencionId={intervencionId}
        pedido={pedidoParaEditar}
        compras={habilitado}
      />

      <ModalHorasServicio pedido={pedidoParaHoras} onCerrar={() => setPedidoParaHoras(null)} estadoIntervencion={estadoIntervencion} conHoras={conHoras} />

      <ModalRecibirPedido
        abierto={Boolean(pedidoParaRecibir)}
        onCerrar={() => setPedidoParaRecibir(null)}
        pedido={pedidoParaRecibir}
        usoEnIntervencion={{ estado: estadoIntervencion, puedeRegistrar: Boolean(repuestos?.puede_registrar) }}
        onRecibido={alRecibir}
        ocultarCostoYComprobante={habilitado}
        estadoIntervencion={estadoIntervencion}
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
    </>
  );
}
