import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Group, Modal, Paper, Select, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { clienteApi } from '../../api/cliente';
import type { ReposicionItem, SolicitudEnviadaRespuesta } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import { formatCantidad } from '../../lib/formato';
import { cuerpoRequerimientoStock, erroresParaPedir, renglonInicial, type RenglonParaPedir } from '../../lib/reposicion';
import { rutaRequerimiento } from '../../lib/requerimientos';
import { textoSolicitudEnviada } from '../../lib/solicitudesCompra';
import { useEsCelular } from '../../lib/useEsCelular';
import { CampoNumero } from '../CampoNumero';
import { useProveedoresOpciones } from '../compras/useProveedoresOpciones';

interface Props {
  abierto: boolean;
  elegidos: ReposicionItem[];
  onCerrar: () => void;
  onPedido: () => void;
}

/** CO7, 1.4: se corrigen la cantidad y el proveedor, y sale un solo requerimiento para stock. */
export function ModalPedirStock({ abierto, elegidos, onCerrar, onPedido }: Props) {
  const esCelular = useEsCelular();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const proveedores = useProveedoresOpciones(abierto);
  const [renglones, setRenglones] = useState<RenglonParaPedir[]>([]);
  const [errores, setErrores] = useState<Map<number, string>>(new Map());
  const [observacion, setObservacion] = useState('');
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    setRenglones(elegidos.map(renglonInicial));
    setErrores(new Map());
    setObservacion('');
    // Solo al abrir: si la lista se actualiza mientras tanto, no se pierde lo escrito
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);

  const cambiar = (id: number, parcial: Partial<RenglonParaPedir>) => {
    setRenglones((prev) => prev.map((r) => (r.repuestoId === id ? { ...r, ...parcial } : r)));
    setErrores(new Map());
  };

  const enviar = async () => {
    const e = erroresParaPedir(renglones);
    setErrores(e);
    if (e.size > 0) return;
    setEnviando(true);
    try {
      const s = await clienteApi.post<SolicitudEnviadaRespuesta>('/api/requerimientos', cuerpoRequerimientoStock(renglones, observacion));
      const aviso = textoSolicitudEnviada(s);
      notifications.show({ message: aviso.texto, color: aviso.color });
      queryClient.invalidateQueries({ queryKey: ['repuestos'] });
      queryClient.invalidateQueries({ queryKey: ['requerimientos'] });
      onPedido();
      navigate(rutaRequerimiento(s.id));
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setEnviando(false);
    }
  };

  const opciones = proveedores.map((p) => ({ value: String(p.id), label: p.nombre }));
  return (
    <Modal opened={abierto} onClose={() => !enviando && onCerrar()} title="Pedir para stock" size="lg" fullScreen={esCelular}>
      <Stack gap="md">
        <Text size="sm">Sale un solo requerimiento, sin intervención, con estos repuestos:</Text>
        {renglones.map((r) => {
          const fila = elegidos.find((x) => x.repuesto.id === r.repuestoId);
          if (!fila) return null;
          return (
            <Paper key={r.repuestoId} withBorder p="sm">
              <Stack gap="xs">
                <Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>
                  {fila.repuesto.nombre}
                </Text>
                <Text size="xs" c="dimmed">
                  {fila.pedir > 0 ? `Hacen falta ${formatCantidad(fila.pedir)}` : 'No hace falta pedirlo'} · hay {formatCantidad(fila.hay)}
                </Text>
                <Group grow align="flex-start" gap="xs">
                  <CampoNumero
                    label={`Cantidad (${fila.repuesto.unidad})`}
                    decimalScale={3}
                    value={r.cantidad}
                    onChange={(cantidad) => cambiar(r.repuestoId, { cantidad })}
                    error={errores.get(r.repuestoId)}
                  />
                  <Select
                    label="Proveedor sugerido"
                    placeholder="Opcional"
                    data={opciones}
                    value={r.proveedorId === null ? null : String(r.proveedorId)}
                    onChange={(v) => cambiar(r.repuestoId, { proveedorId: v === null ? null : Number(v) })}
                    clearable
                    searchable
                    nothingFoundMessage="Ningún proveedor con ese nombre"
                  />
                </Group>
              </Stack>
            </Paper>
          );
        })}
        <Textarea
          label="Observación para administración"
          placeholder="Opcional"
          maxLength={500}
          rows={2}
          value={observacion}
          onChange={(e) => setObservacion(e.currentTarget.value)}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onCerrar} disabled={enviando}>
            Cancelar
          </Button>
          <Button onClick={enviar} loading={enviando}>
            Enviar requerimiento
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
