import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import { IconBan } from '@tabler/icons-react';
import type { RenglonCosto } from '../../api/tipos';
import { etiquetaTipoCosto, formatHoras, textoImporteRenglon } from '../../lib/costos';
import { formatFechaHora } from '../../lib/formato';
import { nombreCompleto } from '../../lib/personas';
import { FichaProveedor } from '../repuestos/FichaProveedor';

type Props = {
  renglones: RenglonCosto[];
  puedeAnular: boolean;
  onAnular: (r: RenglonCosto) => void;
};

/** CO3, 6.7 (D-031): las horas y los ajustes en el celular, una tarjeta por renglón. */
export function TarjetasCostos({ renglones, puedeAnular, onAnular }: Props) {
  return (
    <Stack gap="xs" hiddenFrom="sm">
      {renglones.map((r) => {
        const tachado = r.anulado ? 'line-through' : undefined;
        const tipo = etiquetaTipoCosto(r.tipo);
        // Sin descripción, el título ya es el tipo: no se repite
        const detalle = [
          r.descripcion !== tipo ? tipo : null,
          r.horas !== null ? formatHoras(r.horas) : null,
          r.persona ? nombreCompleto(r.persona) : null,
        ].filter(Boolean);
        return (
          <Paper key={r.id} withBorder radius="md" p="sm" style={{ opacity: r.anulado ? 0.6 : 1 }}>
            <Stack gap={6}>
              <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
                <Text size="sm" fw={500} td={tachado} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  {r.descripcion}
                </Text>
                <Text size="sm" fw={600} td={tachado} style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                  {textoImporteRenglon(r, true)}
                </Text>
              </Group>
              {detalle.length > 0 && (
                <Text size="sm" c="dimmed">
                  {detalle.join(' · ')}
                </Text>
              )}
              {r.proveedor && <FichaProveedor proveedor={r.proveedor} size="xs" />}
              {r.anulado && (
                <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                  Anulado por {nombreCompleto(r.anulado_por)} el {formatFechaHora(r.anulado_en)}: {r.motivo_anulacion}
                </Text>
              )}
              <Text size="xs" c="dimmed">
                {nombreCompleto(r.registrado_por)} · {formatFechaHora(r.registrado_en)}
              </Text>
              {puedeAnular && !r.anulado && (
                <Group>
                  <Button variant="default" color="red" leftSection={<IconBan size={16} />} onClick={() => onAnular(r)}>
                    Anular
                  </Button>
                </Group>
              )}
            </Stack>
          </Paper>
        );
      })}
    </Stack>
  );
}
