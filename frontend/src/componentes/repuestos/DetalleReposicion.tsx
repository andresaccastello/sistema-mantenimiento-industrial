import { Link } from 'react-router';
import { Anchor, Group, Stack, Text } from '@mantine/core';
import type { ReposicionItem } from '../../api/tipos';
import { useAuth } from '../../auth/AuthContext';
import { formatCantidad } from '../../lib/formato';
import { rutaRequerimiento } from '../../lib/requerimientos';
import { textoFecha, textoPlanesSinFecha, textoPreventivo } from '../../lib/reposicion';

const ajuste = { overflowWrap: 'anywhere' as const, minWidth: 0 };

/** CO7, 1.3: de dónde sale lo ya pedido y lo de los próximos preventivos. */
export function DetalleReposicion({ r }: { r: ReposicionItem }) {
  const { tienePermiso } = useAuth();
  const sinFecha = textoPlanesSinFecha(r.planes_sin_fecha);
  const unidades = (n: number) => `${formatCantidad(n)} ${r.repuesto.unidad}`;
  // El plan se abre con otro permiso: sin él, solo su nombre
  const conEnlace = (a: string) => !a.startsWith('/preventivos') || tienePermiso('PLANES_GESTIONAR');
  return (
    <Stack gap="sm">
      <Stack gap={2}>
        <Text size="sm" fw={600}>
          Ya pedido: {unidades(r.ya_pedido)}
        </Text>
        {r.detalle.pedidos.length === 0 && (
          <Text size="sm" c="dimmed">
            No hay nada pedido para stock.
          </Text>
        )}
        {r.detalle.pedidos.map((p) => (
          <Text key={p.pedido_id} size="sm" style={ajuste}>
            {unidades(p.falta)} ·{' '}
            <Anchor component={Link} to={rutaRequerimiento(p.requerimiento)} size="sm">
              Requerimiento N.º {p.requerimiento}
            </Anchor>
            , del {textoFecha(p.pedido_en)}
          </Text>
        ))}
      </Stack>
      <Stack gap={2}>
        <Text size="sm" fw={600}>
          Próximos preventivos: {unidades(r.preventivos)}
        </Text>
        {r.detalle.preventivos.length === 0 && (
          <Text size="sm" c="dimmed">
            Ninguno lo necesita en ese plazo.
          </Text>
        )}
        {r.detalle.preventivos.map((p, i) => {
          const { enlace, texto } = textoPreventivo(p);
          return (
            <Group key={i} gap={4} wrap="nowrap" align="flex-start">
              <Text size="sm" style={ajuste}>
                {unidades(p.cantidad)} ·{' '}
                {enlace &&
                  (conEnlace(enlace.a) ? (
                    <Anchor component={Link} to={enlace.a} size="sm">
                      {enlace.texto}
                    </Anchor>
                  ) : (
                    enlace.texto
                  ))}
                {texto}
              </Text>
            </Group>
          );
        })}
        {sinFecha && (
          <Text size="sm" c="var(--mantine-color-yellow-light-color)">
            {sinFecha}
          </Text>
        )}
      </Stack>
    </Stack>
  );
}
