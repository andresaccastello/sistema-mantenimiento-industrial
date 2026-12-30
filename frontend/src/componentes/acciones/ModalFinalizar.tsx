import React, { useState, useEffect } from 'react';
import {
  Modal,
  Stack,
  Text,
  Textarea,
  SegmentedControl,
  Group,
  Button,
  Alert,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { IconAlertCircle, IconPackage } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import { SelectorMomento } from '../SelectorMomento';
import { SeccionRecuperacionMaquina } from '../SeccionRecuperacionMaquina';
import { validarMomento, momentoAIso, Momento } from '../../lib/fechas';
import type { CierreIntervencionRespuesta, IntervencionPedidosRespuesta, PedidoIntervencionItem, PeriodoDetencion } from '../../api/tipos';
import { bloqueoPedidosAbiertos } from '../../lib/compras';
import { useAccionIntervencion } from './useAccionIntervencion';
import { SeccionTrabajoDeAfuera, AvisoServiciosSinMarcar } from '../compras/SeccionTrabajoDeAfuera';
import { useComprasHabilitado } from '../compras/useComprasHabilitado';
import { useTrabajoDeAfuera } from '../compras/useTrabajoDeAfuera';
import { ModalRecibirPedido } from '../repuestos/ModalRecibirPedido';
import { pedidosQueFrenan, serviciosSinMarcar } from '../../lib/servicios';
import { AvisoTareasSinMarcar } from '../preventivos/AvisoTareasSinMarcar';

export interface ModalFinalizarProps {
  abierto: boolean;
  onCerrar: () => void;
  intervencionId: number;
  estadoAlAbrir: string;
  fechaInicio?: string | null;
  fechaCreacion: string;
  periodoAbierto?: PeriodoDetencion | null;
  puedeConfirmarRecuperacion: boolean;
  /** PV2: una preventiva, para avisar de las tareas sin marcar. */
  conTareas?: boolean;
}

export function ModalFinalizar({
  abierto,
  onCerrar,
  intervencionId,
  estadoAlAbrir,
  fechaInicio,
  fechaCreacion,
  periodoAbierto,
  puedeConfirmarRecuperacion,
  conTareas = false,
}: ModalFinalizarProps) {
  const isMobile = useMediaQuery('(max-width: 48em)');

  const [trabajoRealizadoTexto, setTrabajoRealizadoTexto] = useState('');
  const [ejecucionValor, setEjecucionValor] = useState<string>('');
  const [momentoAccion, setMomentoAccion] = useState<Momento>({ modo: 'ahora', fecha: null });
  const [observacionTexto, setObservacionTexto] = useState('');

  // Recuperación de máquina
  const [maquinaRecuperada, setMaquinaRecuperada] = useState<boolean | null>(null);
  const [momentoRecuperacion, setMomentoRecuperacion] = useState<Momento>({ modo: 'ahora', fecha: null });
  const [observacionRecuperacion, setObservacionRecuperacion] = useState('');

  const { guardando, errorModal, setErrorModal, ejecutar } = useAccionIntervencion({
    intervencionId,
    onCerrar,
    avisoExito: 'Intervención finalizada.',
  });

  // D1, 1: con pedidos sin recibir no se finaliza (reemplaza el aviso de la PC1, D5)
  const { data: datosPedidos } = useQuery<IntervencionPedidosRespuesta>({
    queryKey: ['intervencion', intervencionId, 'pedidos'],
    queryFn: () => clienteApi.get<IntervencionPedidosRespuesta>(`/api/intervenciones/${intervencionId}/pedidos`),
    enabled: abierto,
  });
  // CO5, 3 (D-051): con el circuito, un servicio ya pedido no frena: se avisa y se puede completar acá
  const circuito = useComprasHabilitado();
  const pedidos = datosPedidos?.pedidos ?? [];
  const bloqueo = bloqueoPedidosAbiertos(pedidosQueFrenan(pedidos, circuito));
  const servicioSinEnviar = circuito && pedidos.some((p) => p.tipo === 'SERVICIO' && p.estado === 'PENDIENTE');
  const sinMarcar = serviciosSinMarcar(pedidos, circuito);
  const [servicioParaMarcar, setServicioParaMarcar] = useState<PedidoIntervencionItem | null>(null);
  const trabajoDeAfuera = useTrabajoDeAfuera(abierto, datosPedidos?.pedidos, ejecucionValor);

  useEffect(() => {
    if (abierto) {
      setTrabajoRealizadoTexto('');
      setEjecucionValor('');
      setMomentoAccion({ modo: 'ahora', fecha: null });
      setObservacionTexto('');
      setMaquinaRecuperada(null);
      setMomentoRecuperacion({ modo: 'ahora', fecha: null });
      setObservacionRecuperacion('');
      setErrorModal(null);
    }
  }, [abierto, setErrorModal]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (bloqueo) return;
    const ahora = new Date();

    const trabTrim = trabajoRealizadoTexto.trim();
    if (trabTrim.length < 5) {
      setErrorModal('Describí el trabajo realizado (al menos 5 caracteres).');
      return;
    }
    if (!ejecucionValor) {
      setErrorModal('Indicá si lo hizo personal propio o un servicio externo.');
      return;
    }

    const minimoFin = fechaInicio || fechaCreacion;
    const errMom = validarMomento(momentoAccion, minimoFin, ahora);
    if (errMom) {
      setErrorModal(errMom);
      return;
    }
    const fFinIso = momentoAIso(momentoAccion, minimoFin);

    // Recuperación
    let reqRecuperada: boolean | undefined = undefined;
    let reqFechaRec: string | undefined = undefined;
    let reqObsRec: string | undefined = undefined;

    if (periodoAbierto) {
      if (!puedeConfirmarRecuperacion) {
        reqRecuperada = false;
      } else {
        if (maquinaRecuperada === null) {
          setErrorModal('Indicá si la máquina volvió a funcionar.');
          return;
        }
        reqRecuperada = maquinaRecuperada;
        if (maquinaRecuperada) {
          const errMomRec = validarMomento(momentoRecuperacion, periodoAbierto.desde, ahora);
          if (errMomRec) {
            setErrorModal(errMomRec);
            return;
          }
          reqFechaRec = momentoAIso(momentoRecuperacion, periodoAbierto.desde);
          reqObsRec = observacionRecuperacion.trim() || undefined;
        }
      }
    }

    // CO5, 3: lo que hizo alguien de afuera
    const servicios = trabajoDeAfuera.servicios();
    if (servicios === null) {
      setErrorModal('Completá los datos del trabajo de afuera, o elegí No.');
      return;
    }

    const obsTrim = observacionTexto.trim();

    ejecutar(async () => {
      const r = await clienteApi.post<CierreIntervencionRespuesta>(`/api/intervenciones/${intervencionId}/finalizar`, {
        estado_esperado: estadoAlAbrir,
        trabajo_realizado: trabTrim,
        ejecucion: ejecucionValor,
        fecha_finalizacion: fFinIso,
        observacion: obsTrim.length > 0 ? obsTrim : undefined,
        maquina_recuperada: reqRecuperada,
        fecha_recuperacion: reqFechaRec,
        observacion_recuperacion: reqObsRec,
        servicios_realizados: servicios,
      });
      trabajoDeAfuera.avisar(r);
    });
  };

  return (
    <Modal
      opened={abierto}
      onClose={() => !guardando && onCerrar()}
      title="Finalizar intervención"
      size="lg"
      centered
      fullScreen={isMobile}
    >
      <form onSubmit={handleSubmit} noValidate>
        <Stack gap="md">
          <AvisoTareasSinMarcar intervencionId={intervencionId} activo={abierto && conTareas} />
          {bloqueo && (
            <Alert color="red" variant="light" icon={<IconPackage size={16} />} title={bloqueo.titulo}>
              <Stack gap={4}>
                {bloqueo.pedidos.map((linea, i) => (
                  <Text key={i} size="sm">
                    {linea}
                  </Text>
                ))}
                <Text size="sm" fw={600}>
                  {servicioSinEnviar
                    ? 'Recibilos o cancelalos antes de finalizar. Un servicio sin enviar se manda en un requerimiento, o se cancela.'
                    : 'Recibilos o cancelalos antes de finalizar.'}
                </Text>
              </Stack>
            </Alert>
          )}
          <AvisoServiciosSinMarcar servicios={sinMarcar} onCompletar={setServicioParaMarcar} disabled={guardando} />
          {errorModal && (
            <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}>
              {errorModal}
            </Alert>
          )}

          <Textarea
            label="Trabajo realizado"
            placeholder="Describí las tareas que se hicieron (al menos 5 caracteres)"
            value={trabajoRealizadoTexto}
            onChange={(e) => setTrabajoRealizadoTexto(e.currentTarget.value)}
            disabled={guardando}
            minRows={3}
            required
          />

          <Stack gap={4}>
            <Text size="sm" fw={500}>
              ¿Quién lo hizo?
            </Text>
            <SegmentedControl
              value={ejecucionValor}
              onChange={setEjecucionValor}
              data={[
                { label: 'Personal propio', value: 'INTERNA' },
                { label: 'Servicio externo', value: 'EXTERNA' },
              ]}
              disabled={guardando}
            />
          </Stack>

          <SeccionTrabajoDeAfuera trabajo={trabajoDeAfuera} disabled={guardando} />

          <SelectorMomento
            label="¿Cuándo terminó?"
            opcionAhoraLabel="Ahora"
            minimo={fechaInicio || fechaCreacion}
            value={momentoAccion}
            onChange={setMomentoAccion}
            disabled={guardando}
          />

          <Textarea
            label="Observación (opcional)"
            placeholder="Detalles adicionales del cierre"
            value={observacionTexto}
            onChange={(e) => setObservacionTexto(e.currentTarget.value)}
            disabled={guardando}
          />

          {periodoAbierto && (
            <SeccionRecuperacionMaquina
              puedeConfirmar={puedeConfirmarRecuperacion}
              minimoDesde={periodoAbierto.desde}
              primeraOpcionFechaLabel="Al terminar el trabajo"
              maquinaRecuperada={maquinaRecuperada}
              onMaquinaRecuperadaChange={setMaquinaRecuperada}
              momentoRecuperacion={momentoRecuperacion}
              onMomentoRecuperacionChange={setMomentoRecuperacion}
              observacionRecuperacion={observacionRecuperacion}
              onObservacionRecuperacionChange={setObservacionRecuperacion}
              disabled={guardando}
            />
          )}

          <Group justify="flex-end" gap="sm" mt="md">
            <Button variant="default" onClick={onCerrar} disabled={guardando}>
              Volver
            </Button>
            <Button type="submit" color="marca" loading={guardando} disabled={Boolean(bloqueo)}>
              Finalizar
            </Button>
          </Group>
        </Stack>
      </form>

      {/* Fuera del formulario: su "Marcar como realizado" no finaliza la intervención */}
      <ModalRecibirPedido
        abierto={servicioParaMarcar !== null}
        onCerrar={() => setServicioParaMarcar(null)}
        pedido={servicioParaMarcar}
        ocultarCostoYComprobante
        estadoIntervencion={estadoAlAbrir}
      />
    </Modal>
  );
}
