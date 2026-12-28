import { Badge, Group, Paper, Stack, Text } from '@mantine/core';
import type { CostoRecibidoItem } from '../../api/tipos';
import { fechaCompra } from '../../lib/compras';
import {
  colorEstadoRenglon,
  textoComprobante,
  textoEstadoRenglon,
  textoProveedorComprobante,
  textoTipoGasto,
} from '../../lib/costosRecibidos';
import { formatCantidad, formatMoneda } from '../../lib/formato';

const ajuste = { overflowWrap: 'anywhere' as const };

/** CO3, 6.2 (D-048): lo que llegó del sistema contable para la intervención. Lo que está por revisar no suma. */
export function CostosRecibidosIntervencion({ recibidos }: { recibidos: CostoRecibidoItem[] }) {
  if (recibidos.length === 0) return null;
  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>
        Recibidos del sistema contable
      </Text>
      {recibidos.map((r) => {
        const suma = r.estado === 'ASIGNADO';
        return (
          <Paper key={r.renglon_id} withBorder p="xs" radius="sm" data-recibido={r.renglon_id}>
            <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
              <Stack gap={2} style={{ minWidth: 0 }}>
                <Text size="sm" fw={500} style={ajuste}>
                  {r.repuesto ? `${r.repuesto.codigo ? `${r.repuesto.codigo} · ` : ''}${r.repuesto.nombre}` : r.descripcion}
                </Text>
                <Text size="xs" c="dimmed" style={ajuste}>
                  {textoComprobante(r.comprobante)} · {fechaCompra(r.comprobante.fecha)} ·{' '}
                  {textoProveedorComprobante({ ...r.comprobante, proveedor_codigo: null })}
                </Text>
                <Text size="xs" c="dimmed">
                  {textoTipoGasto(r.tipo_gasto)} · {formatCantidad(r.cantidad)}
                </Text>
                {!suma && (
                  <Badge color={colorEstadoRenglon(r.estado)} variant="light" size="sm" tt="none" h="auto" style={{ whiteSpace: 'normal' }}>
                    {textoEstadoRenglon({ estado: r.estado, motivo_pendiente: r.motivo_pendiente, intervencion: null })}
                  </Badge>
                )}
              </Stack>
              <Text size="sm" fw={600} c={suma ? undefined : 'dimmed'} style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                {formatMoneda(r.importe)}
              </Text>
            </Group>
          </Paper>
        );
      })}
    </Stack>
  );
}
