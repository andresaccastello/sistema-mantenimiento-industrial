import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Alert, Anchor, Button, Group, Paper, Skeleton, Stack, Text, Title } from '@mantine/core';
import { IconAlertCircle, IconArrowLeft } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type {
  ComprobanteCostoItem,
  ComprobantesCostoRespuesta,
  IntervencionDetalle,
  IntervencionPedidosRespuesta,
  RenglonComprobanteCosto,
  RequerimientoDetalle,
} from '../../api/tipos';
import { useAuth } from '../../auth/AuthContext';
import { mensajeError } from '../../lib/errores';
import { formatFechaHora } from '../../lib/formato';
import { nombreCompleto } from '../../lib/personas';
import { textoMaquina } from '../../lib/requerimientos';
import { ListaPedidos } from '../repuestos/ListaPedidos';
import { ListaComprobantesCosto } from './ListaComprobantesCosto';
import { ListaSolicitudesCompra } from './ListaSolicitudesCompra';
import { ModalRevisarCosto } from './ModalRevisarCosto';
import { RenglonesStock } from './RenglonesStock';

/** 1.3: los renglones, con los mismos diálogos que en la intervención. */
function Renglones({ r, intervencion }: { r: RequerimientoDetalle; intervencion: NonNullable<RequerimientoDetalle['intervencion']> }) {
  const { data: pedidos } = useQuery<IntervencionPedidosRespuesta>({
    queryKey: ['intervencion', intervencion.id, 'pedidos'],
    queryFn: () => clienteApi.get<IntervencionPedidosRespuesta>(`/api/intervenciones/${intervencion.id}/pedidos`),
  });
  // Para ofrecer reanudar al recibir lo último que faltaba
  const { data: detalle } = useQuery<IntervencionDetalle>({
    queryKey: ['intervencion', intervencion.id],
    queryFn: () => clienteApi.get<IntervencionDetalle>(`/api/intervenciones/${intervencion.id}`),
  });
  return (
    <ListaPedidos
      intervencionId={intervencion.id}
      estadoIntervencion={intervencion.estado}
      pedidos={r.pedidos}
      puedeGestionar={pedidos?.puede_gestionar === true}
      acciones={detalle?.acciones_disponibles ?? []}
    />
  );
}

/** 1.3 y 1.6: los comprobantes que llegaron con el número de este requerimiento. Con sus importes: solo con COSTOS_VER. */
function Comprobantes({ numero }: { numero: number }) {
  const { tienePermiso } = useAuth();
  const puedeRevisar = tienePermiso('COSTOS_REGISTRAR') && tienePermiso('REPUESTOS_GESTIONAR');
  const [revisando, setRevisando] = useState<{ r: RenglonComprobanteCosto; c: ComprobanteCostoItem } | null>(null);
  const [abierto, setAbierto] = useState(false);
  const params = { requerimiento: numero, limit: 100 };
  const { data } = useQuery<ComprobantesCostoRespuesta>({
    queryKey: ['costos-recibidos', 'comprobantes', params],
    queryFn: () => clienteApi.get<ComprobantesCostoRespuesta>('/api/costos-recibidos/comprobantes', { params }),
    enabled: tienePermiso('COSTOS_VER'),
  });
  if (!data || data.comprobantes.length === 0) return null;
  const abrir = (r: RenglonComprobanteCosto, c: ComprobanteCostoItem) => {
    setRevisando({ r, c });
    setAbierto(true);
  };
  return (
    <Stack gap="xs">
      <Title order={4}>Comprobantes</Title>
      <ListaComprobantesCosto comprobantes={data.comprobantes} abiertosAlEmpezar onRevisar={puedeRevisar ? abrir : undefined} />
      {revisando && <ModalRevisarCosto abierto={abierto} renglon={revisando.r} comprobante={revisando.c} onCerrar={() => setAbierto(false)} />}
    </Stack>
  );
}

/** CO6, 1.3 (D-052): un requerimiento, en la misma pestaña. */
export function DetalleRequerimiento({ numero, onVolver }: { numero: number; onVolver: () => void }) {
  const { data: r, isLoading, error } = useQuery<RequerimientoDetalle>({
    queryKey: ['requerimientos', numero],
    queryFn: () => clienteApi.get<RequerimientoDetalle>(`/api/requerimientos/${numero}`),
    retry: false,
  });

  return (
    <Stack gap="md">
      <Group>
        <Button variant="subtle" size="sm" leftSection={<IconArrowLeft size={16} />} onClick={onVolver}>
          Volver a los requerimientos
        </Button>
      </Group>
      {isLoading ? (
        <Skeleton height={160} />
      ) : error || !r ? (
        <Alert color="red" icon={<IconAlertCircle size={16} />}>
          {mensajeError(error)}
        </Alert>
      ) : (
        <>
          <Stack gap={4}>
            <Title order={3}>Requerimiento N.º {numero}</Title>
            <Text size="sm" c="dimmed">
              {r.creado_por ? `Lo pidió ${nombreCompleto(r.creado_por)} el ` : ''}
              {formatFechaHora(r.creado_en)}
            </Text>
            {r.intervencion === null && <Text size="sm">Para reponer stock: no es de ninguna intervención.</Text>}
            {r.intervencion && (
              <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
                <Anchor component={Link} to={`/intervenciones/${r.intervencion.id}`} size="sm">
                  Intervención N.º {r.intervencion.id}
                </Anchor>
                {r.maquina && ` · ${textoMaquina(r.maquina)}`}
                {` · ${r.intervencion.descripcion}`}
              </Text>
            )}
          </Stack>
          <Paper p="md" withBorder>
            <Stack gap="md">
              <Title order={4}>{r.intervencion ? 'Materiales y servicios' : 'Repuestos'}</Title>
              {r.intervencion ? <Renglones r={r} intervencion={r.intervencion} /> : <RenglonesStock pedidos={r.pedidos} />}
              {r.solicitud && <ListaSolicitudesCompra solicitudes={[r.solicitud]} habilitado titulo="El mail a administración" />}
            </Stack>
          </Paper>
          <Comprobantes numero={numero} />
        </>
      )}
    </Stack>
  );
}
