import React, { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, Stack, Text } from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { useMediaQuery } from '@mantine/hooks';
import { IconAlertCircle } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { IntervencionDetalle } from '../../api/tipos';
import { fechaLocalAIso, fechaLocalTexto } from '../../lib/fechas';
import { formatFechaHora } from '../../lib/formato';
import {
  corrigeInicioDeParada,
  limiteInferiorHoras,
  maximoHoraFalla,
  minimoHoraFalla,
  validarHoraFalla,
} from '../../lib/horaFalla';
import { useAccionIntervencion } from '../acciones/useAccionIntervencion';

export interface ModalHoraFallaProps {
  abierto: boolean;
  onCerrar: () => void;
  intervencionId: number;
  estadoAlAbrir: string;
  reporte: Pick<IntervencionDetalle, 'fecha_creacion' | 'fecha_falla' | 'fecha_inicio' | 'periodos_detencion'>;
}

/** HF1, 4.2 y 1.5: corregir la hora de la falla de una correctiva. */
export function ModalHoraFalla({ abierto, onCerrar, intervencionId, estadoAlAbrir, reporte }: ModalHoraFallaProps) {
  const isMobile = useMediaQuery('(max-width: 48em)');
  const [valor, setValor] = useState<string | null>(null);

  const { guardando, errorModal, setErrorModal, ejecutar } = useAccionIntervencion({
    intervencionId,
    onCerrar,
    avisoExito: 'Hora de la falla corregida.',
  });

  // Solo al abrir: el detalle se vuelve a pedir cada minuto y no tiene que pisar lo elegido
  const inicial = limiteInferiorHoras(reporte);
  useEffect(() => {
    if (abierto) {
      setValor(fechaLocalTexto(new Date(inicial)));
      setErrorModal(null);
    }
  }, [abierto]);

  const maximo = maximoHoraFalla(reporte);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const error = validarHoraFalla(valor, reporte.fecha_creacion);
    if (error) {
      setErrorModal(error);
      return;
    }
    const iso = fechaLocalAIso(valor);
    if (!iso) {
      setErrorModal('La fecha no es válida.');
      return;
    }
    if (Math.floor(new Date(iso).getTime() / 60000) > Math.floor(new Date(maximo).getTime() / 60000)) {
      setErrorModal(`No puede quedar después del ${formatFechaHora(maximo)}, por el inicio del trabajo o las detenciones.`);
      return;
    }
    // Dentro del mismo minuto del máximo, se manda el máximo para no pasarlo por segundos
    const enviar = new Date(iso).getTime() > new Date(maximo).getTime() ? maximo : iso;
    ejecutar(() =>
      clienteApi.patch(`/api/intervenciones/${intervencionId}`, {
        estado_esperado: estadoAlAbrir,
        fecha_falla: enviar,
      })
    );
  };

  return (
    <Modal
      opened={abierto}
      onClose={() => !guardando && onCerrar()}
      title="Corregir la hora de la falla"
      size="md"
      centered
      fullScreen={isMobile}
    >
      <form onSubmit={handleSubmit} noValidate>
        <Stack gap="md">
          {errorModal && (
            <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}>
              {errorModal}
            </Alert>
          )}
          <Text size="sm" c="dimmed">
            Cargada el {formatFechaHora(reporte.fecha_creacion)}. La falla puede ser de hasta 7 días antes.
          </Text>
          {corrigeInicioDeParada(reporte) && (
            <Alert color="blue" variant="light">
              También se corrige el inicio de la parada.
            </Alert>
          )}
          <DateTimePicker
            label="¿Cuándo se rompió?"
            valueFormat="DD/MM/YYYY HH:mm"
            placeholder="DD/MM/YYYY HH:mm"
            value={valor}
            onChange={(val: unknown) => {
              setValor(typeof val === 'string' ? val : val instanceof Date ? fechaLocalTexto(val) : null);
            }}
            minDate={fechaLocalTexto(minimoHoraFalla(reporte.fecha_creacion))}
            maxDate={fechaLocalTexto(new Date(maximo))}
            disabled={guardando}
            required
          />
          <Group justify="flex-end" gap="sm" mt="md">
            <Button variant="default" onClick={onCerrar} disabled={guardando}>
              Volver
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
