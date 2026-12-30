import { Alert, Button, Group, Paper, SegmentedControl, Stack, Text } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import type { PedidoIntervencionItem } from '../../api/tipos';
import { textoServicioSinMarcar } from '../../lib/servicios';
import { CamposTrabajoRealizado } from './CamposTrabajoRealizado';
import type { TrabajoDeAfuera } from './useTrabajoDeAfuera';

/** CO5, 3: la pregunta del cierre y, con Sí, lo mismo que se pide de un trabajo ya hecho. */
export function SeccionTrabajoDeAfuera({ trabajo: t, disabled }: { trabajo: TrabajoDeAfuera; disabled: boolean }) {
  if (!t.pregunta) return null;
  return (
    <Stack gap="xs">
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          ¿Trabajó alguien de afuera?
        </Text>
        <SegmentedControl
          value={t.respuesta ? 'si' : 'no'}
          onChange={(v) => t.setRespuesta(v === 'si')}
          data={[
            { label: 'No', value: 'no' },
            { label: 'Sí', value: 'si' },
          ]}
          disabled={disabled}
        />
      </Stack>
      {t.respuesta && (
        <Paper withBorder p="sm" radius="md">
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              Se le avisa a administración, para que cargue la factura con esta intervención.
            </Text>
            <CamposTrabajoRealizado
              borrador={t.borrador}
              errores={t.errores}
              onCambio={t.cambiar}
              proveedores={t.proveedores}
              conHoras={t.conHoras}
              disabled={disabled}
            />
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}

interface AvisoProps {
  servicios: PedidoIntervencionItem[];
  onCompletar: (p: PedidoIntervencionItem) => void;
  disabled: boolean;
}

/** CO5, 3: los servicios pedidos que faltan marcar como realizados. No frena el cierre. */
export function AvisoServiciosSinMarcar({ servicios, onCompletar, disabled }: AvisoProps) {
  if (servicios.length === 0) return null;
  return (
    <Alert
      color="yellow"
      variant="light"
      icon={<IconInfoCircle size={16} />}
      title={servicios.length === 1 ? 'Hay 1 servicio sin marcar como realizado' : `Hay ${servicios.length} servicios sin marcar como realizados`}
    >
      <Stack gap="xs">
        {servicios.map((p) => (
          <Group key={p.id} justify="space-between" gap="xs">
            <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
              {textoServicioSinMarcar(p)}
            </Text>
            <Button size="xs" variant="default" onClick={() => onCompletar(p)} disabled={disabled}>
              Marcar como realizado
            </Button>
          </Group>
        ))}
        <Text size="sm">Si ya se hizo, marcalo ahora con sus horas. También podés finalizar y marcarlo después.</Text>
      </Stack>
    </Alert>
  );
}
