import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Group, Paper, Skeleton, Stack, Text, Title } from '@mantine/core';
import { IconInfoCircle, IconPlus, IconSend } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type {
  IntervencionPedidosRespuesta,
  PedidoIntervencionItem,
  SolicitudEnviadaRespuesta,
  SolicitudesIntervencionRespuesta,
  TipoPedido,
} from '../../api/tipos';
import { observacionEspera, preguntarEspera } from '../../lib/compras';
import { observacionEsperaSolicitud } from '../../lib/solicitudesCompra';
import { ModalEsperaRepuestos } from '../acciones/ModalEsperaRepuestos';
import { ListaSolicitudesCompra } from '../compras/ListaSolicitudesCompra';
import { ModalPedirACompras } from '../compras/ModalPedirACompras';
import { useCargaServicios } from '../compras/useCargaServicios';
import { ListaPedidos } from './ListaPedidos';
import { ModalPedido } from './ModalPedido';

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
  // PC1, 6.1: después de cargar un pedido, la espera
  const [pedidoParaEsperar, setPedidoParaEsperar] = useState<PedidoIntervencionItem | null>(null);
  // CO1, 4.4 y 4.5: el diálogo "Pedir a compras" y la espera, una vez por solicitud
  const [pedirAbierto, setPedirAbierto] = useState(false);
  const [solicitudParaEsperar, setSolicitudParaEsperar] = useState<{ solicitud: SolicitudEnviadaRespuesta; tipos: TipoPedido[] } | null>(null);
  // CO5 (D-051): los trabajos de terceros
  const { soloRealizados, conHoras } = useCargaServicios(intervencionId, estadoIntervencion);
  const [conServicio, setConServicio] = useState(false);
  useEffect(() => {
    if (!cargarServicio) return;
    setConServicio(true);
    setPedirAbierto(true);
    onServicioAbierto?.();
  }, [cargarServicio, onServicioAbierto]);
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

  const alCrear = (p: PedidoIntervencionItem) => {
    if (preguntarEspera(estadoIntervencion, acciones)) setPedidoParaEsperar(p);
  };
  const alEnviar = (solicitud: SolicitudEnviadaRespuesta, tipos: TipoPedido[]) => {
    if (preguntarEspera(estadoIntervencion, acciones)) setSolicitudParaEsperar({ solicitud, tipos });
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
            {habilitado ? 'Todavía no se pidió nada para esta intervención.' : 'No hay pedidos de repuestos para esta intervención.'}
          </Text>
        ) : (
          <ListaPedidos
            intervencionId={intervencionId}
            estadoIntervencion={estadoIntervencion}
            pedidos={pedidos}
            puedeGestionar={puede_gestionar}
            acciones={acciones}
            onVerUso={irAlUso}
          />
        )}

        {compras && <ListaSolicitudesCompra solicitudes={compras.solicitudes} habilitado={habilitado} />}
      </Stack>

      {/* Modales */}
      <ModalPedido
        abierto={modalNuevoAbierto}
        onCerrar={() => setModalNuevoAbierto(false)}
        intervencionId={intervencionId}
        onCreado={alCrear}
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
        observacionInicial={solicitudParaEsperar ? observacionEsperaSolicitud(solicitudParaEsperar.solicitud, solicitudParaEsperar.tipos) : undefined}
        textoConfirmar="Sí, esperar"
        textoCancelar="No, sigue en proceso"
      />

    </Paper>
  );
}
