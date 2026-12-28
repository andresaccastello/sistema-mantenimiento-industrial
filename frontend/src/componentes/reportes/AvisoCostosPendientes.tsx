import { Alert } from '@mantine/core';
import { IconClockDollar } from '@tabler/icons-react';
import { textoCostosPendientesReporte } from '../../lib/costosRecibidos';

/** CO3, 6.5 (D-048): los usos de la selección que esperan su costo del sistema contable. */
export function AvisoCostosPendientes({ cantidad }: { cantidad: number }) {
  const texto = textoCostosPendientesReporte(cantidad);
  if (!texto) return null;
  return (
    <Alert mt="md" color="yellow" variant="light" icon={<IconClockDollar size={16} />}>
      {texto}
    </Alert>
  );
}
