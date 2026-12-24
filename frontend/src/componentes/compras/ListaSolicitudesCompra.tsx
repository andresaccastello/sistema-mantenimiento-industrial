import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconSend } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { SolicitudCompraItem, SolicitudEnviadaRespuesta } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import { formatFechaHora } from '../../lib/formato';
import { nombreArchivoSolicitud, textoEnvioSolicitud, textoReenvio, textoRenglones } from '../../lib/solicitudesCompra';
import { guardarArchivo } from '../intervenciones/BotonExportar';

interface Props {
  intervencionId: number;
  solicitudes: SolicitudCompraItem[];
}

/** CO1, 4.3: las solicitudes de compra de la intervención, con "Reenviar" y "Descargar CSV". */
export function ListaSolicitudesCompra({ intervencionId, solicitudes }: Props) {
  const queryClient = useQueryClient();
  const [reenviando, setReenviando] = useState<number | null>(null);
  const [bajando, setBajando] = useState<number | null>(null);

  if (solicitudes.length === 0) return null;

  const reenviar = async (s: SolicitudCompraItem) => {
    setReenviando(s.id);
    try {
      const r = await clienteApi.post<SolicitudEnviadaRespuesta>(
        `/api/intervenciones/${intervencionId}/solicitudes/${s.id}/reenviar`
      );
      const aviso = textoReenvio(r);
      notifications.show({ message: aviso.texto, color: aviso.color });
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setReenviando(null);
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
        Solicitudes a compras
      </Text>
      {solicitudes.map((s) => {
        const envio = textoEnvioSolicitud(s);
        const quien = [s.creado_por.nombre, s.creado_por.apellido].filter(Boolean).join(' ');
        return (
          <Paper key={s.id} p="xs" withBorder>
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Stack gap={2} style={{ minWidth: 0, flex: '1 1 220px' }}>
                <Group gap="xs" align="center">
                  <Text size="sm" fw={600}>
                    Solicitud N.º {s.id}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {textoRenglones(s.renglones)}
                  </Text>
                  {s.cancelada && (
                    <Badge color="gray" variant="light" size="sm">
                      Cancelada
                    </Badge>
                  )}
                </Group>
                <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                  {quien} · {formatFechaHora(s.creado_en)} · a {s.destino}
                </Text>
                <Text size="xs" c={envio.color} fw={envio.resaltado ? 700 : 400}>
                  {envio.texto}
                </Text>
              </Stack>
              <Group gap="xs">
                {s.puede_reenviar && (
                  <Button
                    size="xs"
                    variant={s.estado_envio === 'ERROR' ? 'filled' : 'default'}
                    color={s.estado_envio === 'ERROR' ? 'red' : undefined}
                    leftSection={<IconSend size={14} />}
                    loading={reenviando === s.id}
                    onClick={() => reenviar(s)}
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
    </Stack>
  );
}
