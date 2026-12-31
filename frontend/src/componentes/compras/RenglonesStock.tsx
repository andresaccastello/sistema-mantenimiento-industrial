import { useState } from 'react';
import { Link } from 'react-router';
import { Anchor, Badge, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { IconCheck, IconX } from '@tabler/icons-react';
import type { PedidoIntervencionItem } from '../../api/tipos';
import { formatCantidad } from '../../lib/formato';
import { badgeColorStock, infoPedido } from '../../lib/repuestos';
import { textoRecibido } from '../../lib/reposicion';
import { useEsCelular } from '../../lib/useEsCelular';
import { FichaProveedor } from '../repuestos/FichaProveedor';
import { ModalCancelarPedido } from '../repuestos/ModalCancelarPedido';
import { ModalRecibirStock } from './ModalRecibirStock';

/** CO7, 2 y 3 (D-054): los renglones de un requerimiento para stock, para recibirlos o cancelarlos. */
export function RenglonesStock({ pedidos }: { pedidos: PedidoIntervencionItem[] }) {
  const esCelular = useEsCelular();
  const [recibiendo, setRecibiendo] = useState<PedidoIntervencionItem | null>(null);
  const [cancelando, setCancelando] = useState<PedidoIntervencionItem | null>(null);
  return (
    <Stack gap="xs">
      {pedidos.map((p) => {
        const info = infoPedido(p);
        const abierto = p.estado === 'PENDIENTE' || p.estado === 'PEDIDO';
        const recibido = textoRecibido(p);
        return (
          <Paper key={p.id} p="xs" withBorder bg={abierto ? 'var(--mantine-color-body)' : 'var(--sm-fondo-grupo)'}>
            <Group justify="space-between" gap="xs">
              <Stack gap={2} style={{ minWidth: 0, flex: '1 1 220px' }}>
                <Group gap="xs">
                  <Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>
                    {p.repuesto && (
                      <Anchor component={Link} to={`/repuestos/${p.repuesto.id}`} size="sm" fw={600}>
                        {p.repuesto.nombre}
                      </Anchor>
                    )}{' '}
                    × {formatCantidad(p.cantidad)} {p.repuesto?.unidad}
                  </Text>
                  <Badge color={badgeColorStock(info.color)} variant="light" size="sm">
                    {info.etiqueta}
                  </Badge>
                </Group>
                {recibido && <Text size="sm">{recibido}</Text>}
                {p.proveedor && (
                  <Text size="xs" c="dimmed">
                    Proveedor sugerido: <FichaProveedor proveedor={p.proveedor} size="xs" />
                  </Text>
                )}
                {p.motivo_cancelacion && (
                  <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                    {p.motivo_cancelacion}
                  </Text>
                )}
              </Stack>
              {abierto && (
                <Group gap="xs" grow={esCelular} w={esCelular ? '100%' : undefined}>
                  <Button
                    size={esCelular ? 'sm' : 'xs'}
                    variant="light"
                    color="green"
                    leftSection={<IconCheck size={14} />}
                    onClick={() => setRecibiendo(p)}
                  >
                    Recibir
                  </Button>
                  <Button size={esCelular ? 'sm' : 'xs'} variant="default" px={esCelular ? 'xs' : undefined} leftSection={esCelular ? undefined : <IconX size={14} />} onClick={() => setCancelando(p)}>
                    {p.recepcion?.recibida ? 'El resto no viene' : 'Cancelar'}
                  </Button>
                </Group>
              )}
            </Group>
          </Paper>
        );
      })}
      <ModalRecibirStock pedido={recibiendo} onCerrar={() => setRecibiendo(null)} />
      <ModalCancelarPedido abierto={cancelando !== null} pedido={cancelando} onCerrar={() => setCancelando(null)} />
    </Stack>
  );
}
