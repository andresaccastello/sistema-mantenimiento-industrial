import { useState, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Modal,
  Stack,
  Textarea,
  Text,
  Group,
  Button,
  Alert,
} from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { clienteApi } from '../../api/cliente';
import { PedidoBase } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import { textoRecibido } from '../../lib/reposicion';
import { AVISO_CANCELAR_SERVICIO, AVISO_CANCELAR_SOLICITADO, pedidoYaSolicitado, rutaApiPedido } from '../../lib/solicitudesCompra';
import { useComprasHabilitado } from '../compras/useComprasHabilitado';

export interface ModalCancelarPedidoProps {
  abierto: boolean;
  onCerrar: () => void;
  pedido: PedidoBase | null;
  onExito?: () => void;
}

export function ModalCancelarPedido({
  abierto,
  onCerrar,
  pedido,
  onExito,
}: ModalCancelarPedidoProps) {
  const queryClient = useQueryClient();
  const circuito = useComprasHabilitado();
  const [motivo, setMotivo] = useState('');
  const [errorMotivo, setErrorMotivo] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (abierto) {
      setMotivo('');
      setErrorMotivo(null);
    }
  }, [abierto]);

  if (!pedido) return null;

  // CO6, 3: con el circuito, es un renglón: se nombra por lo que es
  const esServicio = pedido.tipo === 'SERVICIO';
  // CO7, 3.2: si ya llegó una parte, se cierra con eso y no hace falta un motivo
  const parcial = Boolean(pedido.recepcion?.recibida);
  const cosa = !circuito ? 'pedido' : esServicio ? 'servicio' : 'material';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMotivo(null);

    const m = motivo.trim();
    if (!parcial && m.length < 5) {
      setErrorMotivo('Ingresá un motivo de al menos 5 caracteres.');
      return;
    }

    setGuardando(true);

    try {
      await clienteApi.post(
        `${rutaApiPedido(pedido)}/cancelar`,
        parcial ? {} : { motivo: m }
      );

      notifications.show({ message: parcial ? 'Quedó recibido con lo que llegó.' : circuito ? 'Renglón cancelado.' : 'Pedido cancelado.', color: 'green' });
      queryClient.invalidateQueries({ queryKey: ['pedidos-repuesto'] });
      queryClient.invalidateQueries({ queryKey: ['requerimientos'] });
      if (pedido.intervencion_id !== null) queryClient.invalidateQueries({ queryKey: ['intervencion', pedido.intervencion_id] });
      queryClient.invalidateQueries({ queryKey: ['repuestos'] });
      if (pedido.repuesto?.id) {
        queryClient.invalidateQueries({ queryKey: ['repuesto', pedido.repuesto.id] });
      }
      onCerrar();
      if (onExito) onExito();
    } catch (err: unknown) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal opened={abierto} onClose={onCerrar} title={parcial ? 'El resto no viene' : circuito ? `Cancelar ${cosa}` : 'Cancelar pedido de repuesto'}>
      <form onSubmit={handleSubmit} noValidate>
        <Stack gap="md">
          <Text size="sm">
            {parcial ? (
              <>
                <strong>{pedido.repuesto?.nombre}</strong>. {textoRecibido(pedido)}. El renglón se cierra con lo que llegó. Esta acción no se
                puede deshacer.
              </>
            ) : (
              <>
                {circuito ? 'Vas a cancelar' : 'Vas a cancelar el pedido de'}{' '}
                <strong>{pedido.repuesto?.nombre || pedido.descripcion}</strong>. Esta acción no se
                puede deshacer.
              </>
            )}
          </Text>

          {/* CO1, 1.8: cancelar no manda otro mail */}
          {!parcial && pedidoYaSolicitado(pedido) && (
            <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
              {esServicio ? AVISO_CANCELAR_SERVICIO : AVISO_CANCELAR_SOLICITADO}
            </Alert>
          )}

          {!parcial && <Textarea
            label="Motivo de la cancelación"
            maxLength={500}
            placeholder={circuito ? 'Indicá por qué se cancela (mínimo 5 caracteres)' : 'Indicá por qué se cancela el pedido (mínimo 5 caracteres)'}
            required
            rows={3}
            value={motivo}
            onChange={(e) => {
              setMotivo(e.currentTarget.value);
              if (errorMotivo) setErrorMotivo(null);
            }}
            error={errorMotivo}
          />}

          <Group justify="flex-end" mt="md">
            <Button variant="default" onClick={onCerrar} disabled={guardando}>
              Volver
            </Button>
            <Button type="submit" color={parcial ? undefined : 'red'} loading={guardando}>
              {parcial ? 'Cerrar el renglón' : `Cancelar ${cosa}`}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
