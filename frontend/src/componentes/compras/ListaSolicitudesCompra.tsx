import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Anchor, Badge, Button, Group, Modal, Paper, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconSend } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { SolicitudCompraItem, SolicitudEnviadaRespuesta } from '../../api/tipos';
import { useAuth } from '../../auth/AuthContext';
import { textoCostoSolicitud } from '../../lib/costosRecibidos';
import { mensajeError } from '../../lib/errores';
import { formatFechaHora } from '../../lib/formato';
import {
  accionReenvio,
  nombreArchivoSolicitud,
  proximoCambioReenvio,
  textoDatosEnvio,
  textoEnvioSolicitud,
  textoReenvio,
  textoRenglones,
} from '../../lib/solicitudesCompra';
import { guardarArchivo } from '../intervenciones/BotonExportar';

interface Props {
  intervencionId: number;
  solicitudes: SolicitudCompraItem[];
  /** El circuito de compras está activado: se dice qué se sabe del costo. */
  habilitado: boolean;
}

/** CO4, 1.2 (D-050): si llegó la factura. Es aparte del estado de los pedidos. */
function CostoDelRequerimiento({ solicitud: s }: { solicitud: SolicitudCompraItem }) {
  const { tienePermiso } = useAuth();
  const [abierto, setAbierto] = useState(false);
  const costo = textoCostoSolicitud(s.costo);
  const llego = s.costo.comprobantes.length > 0 || s.costo.por_revisar > 0;
  // Si no salió o se canceló, no se espera ninguna factura
  if (!llego && (s.cancelada || s.estado_envio !== 'ENVIADO')) return null;
  const enlace = costo.conEnlace && tienePermiso('REPUESTOS_GESTIONAR');
  const destino = `/repuestos?vista=costos&intervencion=${s.intervencion_id}&por_revisar=1`;
  return (
    <Stack gap={2}>
      <Text size="sm" c={llego ? undefined : 'dimmed'} style={{ overflowWrap: 'anywhere' }}>
        {costo.texto}
        {costo.detalle.length > 0 && (
          <>
            {' '}
            <Anchor component="button" type="button" size="sm" aria-expanded={abierto} onClick={() => setAbierto((a) => !a)}>
              {abierto ? 'Ocultar' : 'Ver cuáles'}
            </Anchor>
          </>
        )}
        {enlace && costo.porRevisar === null && (
          <>
            {' '}
            <Anchor component={Link} to={destino} size="sm">
              Revisar
            </Anchor>
          </>
        )}
      </Text>
      {abierto &&
        costo.detalle.map((d, i) => (
          <Text key={i} size="xs" c="dimmed" pl="sm" style={{ overflowWrap: 'anywhere' }}>
            {d}
          </Text>
        ))}
      {costo.porRevisar && (
        <Text size="sm" c="var(--mantine-color-yellow-light-color)">
          {costo.porRevisar}
          {enlace && (
            <>
              {' '}
              <Anchor component={Link} to={destino} size="sm">
                Revisar
              </Anchor>
            </>
          )}
        </Text>
      )}
    </Stack>
  );
}

/**
 * CO1, 4.3 y 8.2: los requerimientos de la intervención. "Intentar ahora" si nunca salió; si salió,
 * "Reenviar" recién a los 15 minutos y con confirmación. Y "Descargar CSV".
 */
export function ListaSolicitudesCompra({ intervencionId, solicitudes, habilitado }: Props) {
  const queryClient = useQueryClient();
  const [reenviando, setReenviando] = useState<number | null>(null);
  const [bajando, setBajando] = useState<number | null>(null);
  const [aConfirmar, setAConfirmar] = useState<{ solicitud: SolicitudCompraItem; texto: string } | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());

  const acciones = solicitudes.map((s) => accionReenvio(s, ahora));
  // A los 15 minutos del último envío, el texto deja lugar a "Reenviar"
  const proximo = proximoCambioReenvio(acciones);
  useEffect(() => {
    if (proximo === null) return;
    const id = window.setTimeout(() => setAhora(Date.now()), Math.max(0, proximo - Date.now()) + 500);
    return () => window.clearTimeout(id);
  }, [proximo]);

  if (solicitudes.length === 0) return null;

  const mandar = async (s: SolicitudCompraItem, reenvio: boolean) => {
    setAConfirmar(null);
    setReenviando(s.id);
    try {
      const r = await clienteApi.post<SolicitudEnviadaRespuesta>(
        `/api/intervenciones/${intervencionId}/solicitudes/${s.id}/reenviar`
      );
      const aviso = textoReenvio(r, reenvio);
      notifications.show({ message: aviso.texto, color: aviso.color });
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setReenviando(null);
      setAhora(Date.now());
      queryClient.invalidateQueries({ queryKey: ['intervencion', intervencionId] });
    }
  };

  const descargar = async (s: SolicitudCompraItem) => {
    setBajando(s.id);
    try {
      const { archivo } = await clienteApi.descargar(`/api/intervenciones/${intervencionId}/solicitudes/${s.id}/csv`);
      guardarArchivo(nombreArchivoSolicitud(s.id), archivo);
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setBajando(null);
    }
  };

  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>
        Requerimientos enviados
      </Text>
      {solicitudes.map((s, i) => {
        const envio = textoEnvioSolicitud(s);
        const accion = acciones[i];
        const quien = [s.creado_por.nombre, s.creado_por.apellido].filter(Boolean).join(' ');
        return (
          <Paper key={s.id} p="xs" withBorder>
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Stack gap={2} style={{ minWidth: 0, flex: '1 1 220px' }}>
                <Group gap="xs" align="center">
                  <Text size="sm" fw={600}>
                    Requerimiento N.º {s.id}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {textoRenglones(s.renglones)}
                  </Text>
                  {s.cancelada && (
                    <Badge color="gray" variant="light" size="sm">
                      Cancelado
                    </Badge>
                  )}
                </Group>
                <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                  {habilitado ? textoDatosEnvio(s, quien) : `${quien} · ${formatFechaHora(s.creado_en)} · a ${s.destino}`}
                </Text>
                {(!habilitado || s.estado_envio !== 'ENVIADO') && (
                  <Text size="xs" c={envio.color} fw={envio.resaltado ? 700 : 400}>
                    {envio.texto}
                  </Text>
                )}
                {habilitado && <CostoDelRequerimiento solicitud={s} />}
              </Stack>
              <Group gap="xs">
                {accion?.tipo === 'ESPERAR' && (
                  <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                    {accion.texto}
                  </Text>
                )}
                {accion?.tipo === 'INTENTAR' && (
                  <Button
                    size="xs"
                    variant={s.estado_envio === 'ERROR' ? 'filled' : 'default'}
                    color={s.estado_envio === 'ERROR' ? 'red' : undefined}
                    leftSection={<IconSend size={14} />}
                    loading={reenviando === s.id}
                    onClick={() => mandar(s, false)}
                  >
                    Intentar ahora
                  </Button>
                )}
                {accion?.tipo === 'REENVIAR' && (
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconSend size={14} />}
                    loading={reenviando === s.id}
                    onClick={() => setAConfirmar({ solicitud: s, texto: accion.confirmacion })}
                  >
                    Reenviar
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<IconDownload size={14} />}
                  loading={bajando === s.id}
                  onClick={() => descargar(s)}
                >
                  Descargar CSV
                </Button>
              </Group>
            </Group>
          </Paper>
        );
      })}

      <Modal
        opened={aConfirmar !== null}
        onClose={() => setAConfirmar(null)}
        title={aConfirmar ? `¿Reenviar el requerimiento N.º ${aConfirmar.solicitud.id}?` : ''}
      >
        <Stack gap="md">
          <Text size="sm">{aConfirmar?.texto}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setAConfirmar(null)}>
              Cancelar
            </Button>
            <Button color="marca" onClick={() => aConfirmar && mandar(aConfirmar.solicitud, true)}>
              Reenviar
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
