import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Group, Modal, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { clienteApi } from '../../api/cliente';
import type { CuerpoHorasServicio, PedidoIntervencionItem } from '../../api/tipos';
import { validarHoras, validarMotivoCosto } from '../../lib/costos';
import { mensajeError } from '../../lib/errores';
import { cuerpoQuien, datosRealizacion, errorQuien, textoRealizacion } from '../../lib/servicios';
import { CampoHorasServicio, CampoQuienVino } from './CamposTrabajoRealizado';
import { useProveedoresOpciones } from './useProveedoresOpciones';

interface Props {
  pedido: PedidoIntervencionItem | null;
  onCerrar: () => void;
  estadoIntervencion: string;
}

/** CO5, 1.2: cargar, corregir o quitar las horas de un servicio ya realizado. */
export function ModalHorasServicio({ pedido, onCerrar, estadoIntervencion }: Props) {
  const queryClient = useQueryClient();
  const finalizada = estadoIntervencion === 'FINALIZADA';
  const actuales = pedido?.realizacion?.horas ?? null;
  // Los realizados antes de la CO5 no dicen quién vino: se completa acá
  const faltaQuien = pedido !== null && !pedido.realizacion?.por;
  const proveedores = useProveedoresOpciones(faltaQuien);

  const [horas, setHoras] = useState<number | string>('');
  const [quien, setQuien] = useState('');
  const [motivo, setMotivo] = useState('');
  const [errores, setErrores] = useState<{ horas?: string | null; quien?: string | null; motivo?: string | null }>({});
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (pedido) {
      setHoras(pedido.realizacion?.horas ?? '');
      setQuien(pedido.proveedor?.nombre ?? '');
      setMotivo('');
      setErrores({});
    }
  }, [pedido]);

  if (!pedido) return null;
  const realizado = datosRealizacion(pedido);

  const guardar = async (nuevas: number | null) => {
    const e = {
      horas: nuevas === null ? null : validarHoras(horas),
      quien: nuevas !== null && faltaQuien ? errorQuien(quien) : null,
      motivo: finalizada ? validarMotivoCosto(motivo) : null,
    };
    setErrores(e);
    if (e.horas || e.quien || e.motivo) return;

    const cuerpo: CuerpoHorasServicio = {
      horas: nuevas,
      ...(nuevas !== null && faltaQuien ? cuerpoQuien(quien, proveedores, pedido.proveedor) : {}),
      ...(finalizada ? { motivo: motivo.trim() } : {}),
    };
    setGuardando(true);
    try {
      await clienteApi.post<PedidoIntervencionItem>(`/api/intervenciones/${pedido.intervencion_id}/pedidos/${pedido.id}/horas`, cuerpo);
      notifications.show({ message: nuevas === null ? 'Horas quitadas.' : 'Horas guardadas.', color: 'green' });
      queryClient.invalidateQueries({ queryKey: ['intervencion', pedido.intervencion_id] });
      queryClient.invalidateQueries({ queryKey: ['pedidos-repuesto'] });
      queryClient.invalidateQueries({ queryKey: ['reportes'] });
      onCerrar();
    } catch (err: unknown) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal opened onClose={onCerrar} title={actuales === null ? 'Cargar las horas del servicio' : 'Corregir las horas del servicio'}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          guardar(Number(horas));
        }}
      >
        <Stack gap="md">
          <Stack gap={2}>
            <Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>
              {pedido.descripcion}
            </Text>
            {realizado && (
              <Text size="sm" c="dimmed">
                {textoRealizacion(realizado)}
              </Text>
            )}
          </Stack>
          {faltaQuien && <CampoQuienVino valor={quien} onCambio={setQuien} proveedores={proveedores} error={errores.quien} />}
          <CampoHorasServicio valor={horas} onCambio={setHoras} error={errores.horas} />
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
          <Group justify="flex-end" mt="md">
            {actuales !== null && (
              <Button variant="subtle" color="red" onClick={() => guardar(null)} disabled={guardando}>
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
