import type { ReactNode } from 'react';
import { Alert, Button, Group, Paper, SegmentedControl, Stack, Text } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import type { Ejecucion, PedidoIntervencionItem } from '../../api/tipos';
import { QUIEN_LO_HIZO, textoServicioSinMarcar } from '../../lib/servicios';
import { CamposTrabajoRealizado } from './CamposTrabajoRealizado';
import type { TrabajoDeAfuera } from './useTrabajoDeAfuera';

const SI_NO = [
  { label: 'No', value: 'no' },
  { label: 'Sí', value: 'si' },
];

function Pregunta({ texto, children }: { texto: string; children: ReactNode }) {
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>
        {texto}
      </Text>
      {children}
    </Stack>
  );
}

/**
 * CO5, 3 y CO6, 4.2 (D-053): quién hizo el trabajo. Con el circuito, si vino alguien de afuera (y, con Sí, lo
 * mismo que se pide de un trabajo ya hecho) y si además trabajó la empresa. Apagado, "¿Quién lo hizo?".
 */
export function SeccionQuienLoHizo({ trabajo: t, disabled }: { trabajo: TrabajoDeAfuera; disabled: boolean }) {
  if (!t.circuito) {
    return (
      <Pregunta texto="¿Quién lo hizo?">
        <SegmentedControl
          aria-label="¿Quién lo hizo?"
          value={t.quienLoHizo ?? ''}
          onChange={(v) => t.setQuienLoHizo(v as Ejecucion)}
          data={[...QUIEN_LO_HIZO]}
          disabled={disabled}
        />
      </Pregunta>
    );
  }
  return (
    <>
      {t.pregunta && (
        <Pregunta texto="¿Trabajó alguien de afuera?">
          <SegmentedControl
            aria-label="¿Trabajó alguien de afuera?"
            value={t.respuesta ? 'si' : 'no'}
            onChange={(v) => t.setRespuesta(v === 'si')}
            data={SI_NO}
            disabled={disabled}
          />
        </Pregunta>
      )}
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
      {t.preguntaPropio && (
        <Pregunta texto="¿También trabajó gente de la empresa?">
          <SegmentedControl
            aria-label="¿También trabajó gente de la empresa?"
            value={t.propio === null ? '' : t.propio ? 'si' : 'no'}
            onChange={(v) => t.setPropio(v === 'si')}
            data={SI_NO}
            disabled={disabled}
          />
        </Pregunta>
      )}
    </>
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
