import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Group, Modal, Stack, Text, Textarea } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { clienteApi } from '../../api/cliente';
import type { PedidoIntervencionItem } from '../../api/tipos';
import { validarMotivoCosto } from '../../lib/costos';
import { mensajeError } from '../../lib/errores';
import {
  borradorCorreccion,
  cuerpoCorreccion,
  datosRealizacion,
  errorHorasServicio,
  errorQuien,
  textoRealizacion,
  type BorradorCorreccion,
} from '../../lib/servicios';
import { CampoHorasServicio, CampoQuienVino } from './CamposTrabajoRealizado';
import { useProveedoresOpciones } from './useProveedoresOpciones';

interface Props {
  pedido: PedidoIntervencionItem | null;
  onCerrar: () => void;
  estadoIntervencion: string;
  /** Sin el permiso de los costos, las horas no se muestran. */
  conHoras: boolean;
}

/** CO5, 1.2 y CO6, 4: corregir un servicio ya realizado: quién vino, cuándo y sus horas. */
export function ModalHorasServicio({ pedido, onCerrar, estadoIntervencion, conHoras }: Props) {
  const queryClient = useQueryClient();
  const finalizada = estadoIntervencion === 'FINALIZADA';
  const proveedores = useProveedoresOpciones(pedido !== null);

  const [borrador, setBorrador] = useState<BorradorCorreccion>({ quien: '', fecha: null, horas: '' });
  const [motivo, setMotivo] = useState('');
  const [errores, setErrores] = useState<{ quien?: string | null; fecha?: string | null; horas?: string | null; motivo?: string | null }>({});
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (pedido) {
      setBorrador(borradorCorreccion(pedido));
      setMotivo('');
      setErrores({});
    }
  }, [pedido]);

  if (!pedido) return null;
  const realizado = datosRealizacion(pedido);
  const cambiar = (cambios: Partial<BorradorCorreccion>) => {
    setBorrador((prev) => ({ ...prev, ...cambios }));
    setErrores({});
  };

  const guardar = async (b: BorradorCorreccion) => {
    const cuerpo = cuerpoCorreccion(pedido, b, proveedores, { realizacion: true, horas: conHoras });
    const e = {
      quien: errorQuien(b.quien),
      fecha: b.fecha ? null : 'Indicá la fecha.',
      horas: conHoras ? errorHorasServicio(b.horas) : null,
      motivo: finalizada && cuerpo !== null ? validarMotivoCosto(motivo) : null,
    };
    setErrores(e);
    if (e.quien || e.fecha || e.horas || e.motivo) return;
    if (cuerpo === null) {
      onCerrar();
      return;
    }
    if (finalizada) cuerpo.motivo = motivo.trim();

    setGuardando(true);
    try {
      await clienteApi.post<PedidoIntervencionItem>(`/api/intervenciones/${pedido.intervencion_id}/pedidos/${pedido.id}/horas`, cuerpo);
      notifications.show({ message: 'Servicio corregido.', color: 'green' });
      for (const clave of [['intervencion', pedido.intervencion_id], ['pedidos-repuesto'], ['requerimientos'], ['reportes']]) {
        queryClient.invalidateQueries({ queryKey: clave });
      }
      onCerrar();
    } catch (err: unknown) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal opened onClose={onCerrar} title="Corregir el servicio">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          guardar(borrador);
        }}
      >
        <Stack gap="md">
          <Stack gap={2}>
            <Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>
              {pedido.descripcion}
            </Text>
            {realizado && (
              <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                {textoRealizacion(realizado)}
              </Text>
            )}
          </Stack>
          <CampoQuienVino valor={borrador.quien} onCambio={(quien) => cambiar({ quien })} proveedores={proveedores} error={errores.quien} />
          <DatePickerInput
            label="Cuándo se hizo"
            valueFormat="DD/MM/YYYY"
            required
            maxDate={new Date()}
            value={borrador.fecha}
            onChange={(fecha) => cambiar({ fecha })}
            error={errores.fecha}
          />
          {conHoras && <CampoHorasServicio valor={borrador.horas} onCambio={(horas) => cambiar({ horas })} error={errores.horas} />}
          {finalizada && (
            <Textarea
              label="Motivo de la corrección"
              placeholder="Mínimo 5 caracteres"
              required
              rows={2}
              maxLength={500}
              value={motivo}
              onChange={(e) => setMotivo(e.currentTarget.value)}
              error={errores.motivo}
            />
          )}
          {pedido.solicitud?.enviado_en && (
            <Text size="xs" c="dimmed">
              El mail que ya recibió administración no cambia, y no se manda otro.
            </Text>
          )}
          <Group justify="flex-end" mt="md">
            {conHoras && (pedido.realizacion?.horas ?? null) !== null && (
              <Button variant="subtle" color="red" onClick={() => guardar({ ...borradorCorreccion(pedido), horas: '' })} disabled={guardando}>
                Quitar las horas
              </Button>
            )}
            <Button variant="default" onClick={onCerrar} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" color="marca" loading={guardando}>
              Guardar
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
