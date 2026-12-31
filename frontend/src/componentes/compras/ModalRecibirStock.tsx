import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Group, Modal, Radio, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { PedidoBase, PedidoIntervencionItem } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import { momentoAIso, type Momento } from '../../lib/fechas';
import { formatCantidad } from '../../lib/formato';
import { casoRecepcion, cuerpoRecepcionStock, faltaRecibir, textoRecibido } from '../../lib/reposicion';
import { validarCantidad } from '../../lib/repuestos';
import { rutaApiPedido } from '../../lib/solicitudesCompra';
import { CampoNumero } from '../CampoNumero';
import { SelectorMomento } from '../SelectorMomento';

interface Props {
  /** Null: cerrado. */
  pedido: PedidoBase | null;
  onCerrar: () => void;
}

function Contenido({ pedido, onCerrar }: { pedido: PedidoBase; onCerrar: () => void }) {
  const queryClient = useQueryClient();
  const falta = faltaRecibir(pedido);
  const [cantidad, setCantidad] = useState<string | number>(falta);
  const [errorCantidad, setErrorCantidad] = useState<string | null>(null);
  const [resto, setResto] = useState<'PENDIENTE' | 'NO_VIENE'>('PENDIENTE');
  const [confirmado, setConfirmado] = useState(false);
  const [momento, setMomento] = useState<Momento>({ modo: 'ahora', fecha: null });
  const [guardando, setGuardando] = useState(false);
  const caso = casoRecepcion(cantidad, falta);
  const unidad = pedido.repuesto?.unidad ?? '';
  const recibido = textoRecibido(pedido);

  const recibir = async () => {
    const error = validarCantidad(cantidad);
    setErrorCantidad(error);
    if (error) return;
    setGuardando(true);
    try {
      const cuerpo = cuerpoRecepcionStock({ cantidad, resto, recibidoEn: momentoAIso(momento) }, falta);
      await clienteApi.post<PedidoIntervencionItem>(`${rutaApiPedido(pedido)}/recibir`, cuerpo);
      notifications.show({ message: `Entraron ${formatCantidad(cuerpo.cantidad)} ${unidad} al stock.`, color: 'green' });
      onCerrar();
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
      setGuardando(false);
    } finally {
      // También si falló: pudo recibirlo otra persona
      for (const k of ['requerimientos', 'pedidos-repuesto', 'repuestos', 'repuesto', 'reportes']) queryClient.invalidateQueries({ queryKey: [k] });
    }
  };

  return (
    <Stack gap="md">
      <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
        <strong>{pedido.repuesto?.nombre}</strong>: faltan {formatCantidad(falta)} {unidad}
        {recibido ? `. ${recibido}` : ''}
      </Text>
      <CampoNumero
        label={`¿Cuánto llegó? (${unidad})`}
        decimalScale={3}
        value={cantidad}
        onChange={(v) => {
          setCantidad(v);
          setErrorCantidad(null);
          setConfirmado(false);
        }}
        error={errorCantidad}
        data-autofocus
      />
      {caso === 'MENOS' && (
        <Radio.Group label="Llegó menos de lo que falta" value={resto} onChange={(v) => setResto(v as typeof resto)}>
          <Stack gap="xs" mt="xs">
            <Radio value="PENDIENTE" label="El resto sigue pendiente" />
            <Radio value="NO_VIENE" label="El resto no viene" description="El renglón se cierra con lo que llegó." />
          </Stack>
        </Radio.Group>
      )}
      {caso === 'MAS' && (
        <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
          <Checkbox
            label={`Llegó más de lo que faltaba (${formatCantidad(falta)}). Es correcto, entra todo al stock.`}
            checked={confirmado}
            onChange={(e) => setConfirmado(e.currentTarget.checked)}
          />
        </Alert>
      )}
      <SelectorMomento label="¿Cuándo llegó?" value={momento} onChange={setMomento} />
      <Group justify="flex-end">
        <Button variant="default" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </Button>
        <Button color="green" onClick={recibir} loading={guardando} disabled={caso === 'MAS' && !confirmado}>
          Recibir
        </Button>
      </Group>
    </Stack>
  );
}

/** CO7, 3 (D-054): recibir lo que se pidió para stock, todo o una parte. Es lo que sube el stock. */
export function ModalRecibirStock({ pedido, onCerrar }: Props) {
  // Al cerrar sigue el mismo, para que el diálogo no se vacíe mientras se va
  const [ultimo, setUltimo] = useState(pedido);
  useEffect(() => {
    if (pedido) setUltimo(pedido);
  }, [pedido]);
  const visible = pedido ?? ultimo;
  return (
    <Modal opened={pedido !== null} onClose={onCerrar} title="Recibir para stock">
      {visible && <Contenido key={visible.id} pedido={visible} onCerrar={onCerrar} />}
    </Modal>
  );
}
