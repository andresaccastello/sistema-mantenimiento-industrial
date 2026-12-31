import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Alert, Button, Checkbox, Group, Modal, Paper, Select, Skeleton, Stack, Text, Textarea } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconPlus, IconTrash } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { BorradorSolicitud, CuerpoSolicitud, SolicitudEnviadaRespuesta, TipoPedido } from '../../api/tipos';
import { validarMotivoCosto } from '../../lib/costos';
import { mensajeError } from '../../lib/errores';
import { formatCantidad } from '../../lib/formato';
import { hoyLocal } from '../../lib/repuestos';
import { cuerpoTrabajo, textoTrabajoCargado, textoTrabajosSinEnviar, type BorradorTrabajo } from '../../lib/servicios';
import {
  claveRenglon,
  cuerpoSolicitud,
  previstoInvalido,
  renglonesMarcados,
  renglonesSinCodigo,
  textoBotonEnviar,
  textoSinCodigo,
  textoSolicitudEnviada,
  tituloPedido,
  type PrevistoEditado,
} from '../../lib/solicitudesCompra';
import { CampoNumero } from '../CampoNumero';
import { ModalPedido } from '../repuestos/ModalPedido';
import { useProveedoresOpciones } from './useProveedoresOpciones';

interface Props {
  abierto: boolean;
  onCerrar: () => void;
  intervencionId: number;
  /** A dónde sale. */
  emailCompras: string | null;
  /** CO1, 4.5: después de enviar algo que hay que conseguir, con la solicitud y qué tiene, para preguntar una vez por la espera. */
  onEnviada?: (solicitud: SolicitudEnviadaRespuesta, tipos: TipoPedido[]) => void;
  /** CO5, 1.5: se abre con un servicio ya elegido. */
  conServicio?: boolean;
  /** CO5 (D-051): con la intervención finalizada, solo trabajos ya hechos y con un motivo. */
  soloRealizados?: boolean;
  /** Si el usuario puede cargar las horas de un trabajo ya hecho. */
  conHoras?: boolean;
}

/** CO1, 4.4 y 8.1: el diálogo "Pedir materiales o servicios", con los pedidos sin enviar y los previstos que faltan. */
export function ModalPedirACompras({
  abierto,
  onCerrar,
  intervencionId,
  emailCompras,
  onEnviada,
  conServicio = false,
  soloRealizados = false,
  conHoras = false,
}: Props) {
  const queryClient = useQueryClient();
  const isMobile = useMediaQuery('(max-width: 48em)');
  const [desmarcados, setDesmarcados] = useState<Set<string>>(new Set());
  const [editados, setEditados] = useState<Map<number, PrevistoEditado>>(new Map());
  const [observacion, setObservacion] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [agregando, setAgregando] = useState(false);
  // CO5, 1.1: los trabajos ya hechos viven acá hasta que se envía
  const [trabajos, setTrabajos] = useState<BorradorTrabajo[]>([]);
  const [confirmandoCierre, setConfirmandoCierre] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [errorMotivo, setErrorMotivo] = useState<string | null>(null);

  const claveBorrador = ['intervencion', intervencionId, 'solicitudes', 'borrador'];
  const { data: borrador, isLoading } = useQuery<BorradorSolicitud>({
    queryKey: claveBorrador,
    queryFn: () => clienteApi.get<BorradorSolicitud>(`/api/intervenciones/${intervencionId}/solicitudes/borrador`),
    enabled: abierto && !soloRealizados,
  });
  const proveedores = useProveedoresOpciones(abierto);
  const opcionesProveedor = proveedores.map((p) => ({ value: String(p.id), label: p.nombre }));

  useEffect(() => {
    if (abierto) {
      setDesmarcados(new Set());
      setEditados(new Map());
      setObservacion('');
      setTrabajos([]);
      setConfirmandoCierre(false);
      setMotivo('');
      setErrorMotivo(null);
      setAgregando(conServicio || soloRealizados);
    }
  }, [abierto, conServicio, soloRealizados]);

  const marcados = renglonesMarcados(borrador, desmarcados);
  const porConseguir = marcados.pedidos.length + marcados.previstos.length;
  const cantidadMarcados = porConseguir + trabajos.length;
  const avisoSinCodigo = textoSinCodigo(renglonesSinCodigo(marcados));
  const vacio =
    trabajos.length === 0 && (soloRealizados || (Boolean(borrador) && borrador!.pedidos.length === 0 && borrador!.previstos.length === 0));

  // Cerrar, la X, Escape y el clic afuera: con trabajos sin enviar, piden confirmación
  const intentarCerrar = () => {
    if (enviando) return;
    if (trabajos.length > 0) setConfirmandoCierre(true);
    else onCerrar();
  };

  const alternar = (clave: string, marcado: boolean) => {
    setDesmarcados((prev) => {
      const siguiente = new Set(prev);
      if (marcado) siguiente.delete(clave);
      else siguiente.add(clave);
      return siguiente;
    });
  };
  const editar = (repuestoId: number, cambio: Partial<PrevistoEditado>, original: PrevistoEditado) => {
    setEditados((prev) => {
      const siguiente = new Map(prev);
      siguiente.set(repuestoId, { ...(prev.get(repuestoId) ?? original), ...cambio });
      return siguiente;
    });
  };

  const enviar = async () => {
    const invalido = previstoInvalido(marcados, editados);
    if (invalido !== null) {
      notifications.show({ message: 'Cargá una cantidad mayor que 0 en cada previsto marcado.', color: 'red' });
      return;
    }
    const errMotivo = soloRealizados ? validarMotivoCosto(motivo) : null;
    setErrorMotivo(errMotivo);
    if (errMotivo) return;
    const cuerpo: CuerpoSolicitud = cuerpoSolicitud(marcados, editados, observacion);
    if (trabajos.length > 0) cuerpo.servicios_realizados = trabajos.map((t) => cuerpoTrabajo(t, proveedores));
    if (soloRealizados) cuerpo.motivo = motivo.trim();

    setEnviando(true);
    try {
      const s = await clienteApi.post<SolicitudEnviadaRespuesta>(
        `/api/intervenciones/${intervencionId}/solicitudes`,
        cuerpo
      );
      const aviso = textoSolicitudEnviada(s);
      notifications.show({ message: aviso.texto, color: aviso.color });
      queryClient.invalidateQueries({ queryKey: ['intervencion', intervencionId] });
      queryClient.invalidateQueries({ queryKey: ['pedidos-repuesto'] });
      queryClient.invalidateQueries({ queryKey: ['requerimientos'] });
      queryClient.invalidateQueries({ queryKey: ['repuestos'] });
      if (trabajos.length > 0) queryClient.invalidateQueries({ queryKey: ['reportes'] });
      onCerrar();
      if (onEnviada && porConseguir > 0) {
        const tipos = marcados.pedidos.map((p) => p.tipo);
        onEnviada(s, [...tipos, ...marcados.previstos.map(() => 'MATERIAL' as const), ...trabajos.map(() => 'SERVICIO' as const)]);
      }
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
      queryClient.invalidateQueries({ queryKey: claveBorrador });
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Modal
      opened={abierto}
      onClose={intentarCerrar}
      title={soloRealizados ? 'Cargar un trabajo ya realizado' : 'Pedir materiales o servicios'}
      size="lg"
      fullScreen={isMobile}
    >
      <Stack gap="md">
        {!soloRealizados && (isLoading || !borrador) ? (
          <Skeleton height={120} />
        ) : vacio ? (
          <Text size="sm" c="dimmed">
            {soloRealizados
              ? 'Agregá el trabajo que hizo alguien de afuera.'
              : 'No hay nada sin enviar. Agregá un renglón con lo que necesitás.'}
          </Text>
        ) : (
          <Stack gap="xs">
            {borrador?.pedidos.map((p) => {
              const clave = claveRenglon('pedido', p.id);
              return (
                <Paper key={clave} p="xs" withBorder>
                  <Checkbox
                    checked={!desmarcados.has(clave)}
                    onChange={(e) => alternar(clave, e.currentTarget.checked)}
                    label={tituloPedido(p, formatCantidad)}
                    description={[
                      p.proveedor ? `Proveedor sugerido: ${p.proveedor.nombre}` : null,
                      !p.codigo_externo ? 'Sin código del sistema contable' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                </Paper>
              );
            })}
            {borrador?.previstos.map((p) => {
              const clave = claveRenglon('previsto', p.repuesto.id);
              const original: PrevistoEditado = { cantidad: p.cantidad, proveedorId: p.proveedor?.id ?? null };
              const actual = editados.get(p.repuesto.id) ?? original;
              const marcado = !desmarcados.has(clave);
              return (
                <Paper key={clave} p="xs" withBorder>
                  <Stack gap="xs">
                    <Checkbox
                      checked={marcado}
                      onChange={(e) => alternar(clave, e.currentTarget.checked)}
                      label={`${p.repuesto.nombre} (previsto en las tareas)`}
                      description={p.repuesto.codigo_externo ? undefined : 'Sin código del sistema contable'}
                    />
                    <Group grow align="flex-start" gap="xs" pl={isMobile ? 0 : 'xl'}>
                      <CampoNumero
                        label={`Cantidad (${p.repuesto.unidad})`}
                        size="xs"
                        decimalScale={3}
                        value={actual.cantidad}
                        disabled={!marcado}
                        onChange={(v) => editar(p.repuesto.id, { cantidad: v }, original)}
                      />
                      <Select
                        label="Proveedor sugerido"
                        placeholder="Opcional"
                        size="xs"
                        data={opcionesProveedor}
                        value={actual.proveedorId === null ? null : String(actual.proveedorId)}
                        disabled={!marcado}
                        onChange={(v) => editar(p.repuesto.id, { proveedorId: v ? Number(v) : null }, original)}
                        clearable
                        searchable
                      />
                    </Group>
                  </Stack>
                </Paper>
              );
            })}
            {trabajos.map((t, i) => (
              <Paper key={i} p="xs" withBorder>
                <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
                  <Stack gap={2} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    <Text size="sm">{t.descripcion.trim()} (ya realizado)</Text>
                    <Text size="xs" c="dimmed">
                      {textoTrabajoCargado(t, hoyLocal())}
                    </Text>
                  </Stack>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    size={isMobile ? 40 : 'md'}
                    aria-label={`Quitar ${t.descripcion.trim()}`}
                    disabled={enviando}
                    onClick={() => {
                      setTrabajos((prev) => prev.filter((_, j) => j !== i));
                      setConfirmandoCierre(false);
                    }}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Group>
              </Paper>
            ))}
          </Stack>
        )}

        <Group>
          <Button variant="light" color="marca" size="xs" leftSection={<IconPlus size={14} />} onClick={() => setAgregando(true)}>
            {soloRealizados ? 'Agregar trabajo' : 'Agregar renglón'}
          </Button>
        </Group>

        <Textarea
          label="Observación para administración"
          placeholder="Por ejemplo, la urgencia o a quién llamar"
          maxLength={500}
          rows={2}
          value={observacion}
          onChange={(e) => setObservacion(e.currentTarget.value)}
        />

        {soloRealizados && (
          <Textarea
            label="Motivo de la corrección"
            description="La intervención está finalizada: queda en el historial."
            placeholder="Mínimo 5 caracteres"
            required
            rows={2}
            maxLength={500}
            value={motivo}
            onChange={(e) => {
              setMotivo(e.currentTarget.value);
              setErrorMotivo(null);
            }}
            error={errorMotivo}
          />
        )}

        {avisoSinCodigo && (
          <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
            {avisoSinCodigo}
          </Alert>
        )}

        {emailCompras && (
          <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
            Se manda a {emailCompras}
          </Text>
        )}

        {confirmandoCierre && trabajos.length > 0 ? (
          <Stack gap="xs">
            <Text size="sm" fw={500}>
              {textoTrabajosSinEnviar(trabajos.length)}
            </Text>
            <Group justify="flex-end" wrap="wrap">
              <Button variant="default" onClick={() => setConfirmandoCierre(false)}>
                Seguir cargando
              </Button>
              <Button color="red" onClick={onCerrar}>
                Cerrar sin enviar
              </Button>
            </Group>
          </Stack>
        ) : (
          <Group justify="flex-end">
            <Button variant="default" onClick={intentarCerrar} disabled={enviando}>
              Cerrar
            </Button>
            <Button color="marca" onClick={enviar} loading={enviando} disabled={cantidadMarcados === 0}>
              {textoBotonEnviar(cantidadMarcados)}
            </Button>
          </Group>
        )}
      </Stack>

      {/* "Agregar renglón": el alta de pedido de siempre, en modo compras. Si se cierra sin enviar, queda "Sin enviar" */}
      <ModalPedido
        abierto={agregando}
        onCerrar={() => setAgregando(false)}
        intervencionId={intervencionId}
        compras
        tipoInicial={conServicio ? 'SERVICIO' : 'MATERIAL'}
        soloRealizado={soloRealizados}
        conHoras={conHoras}
        onTrabajoHecho={(t) => {
          setTrabajos((prev) => [...prev, t]);
          setConfirmandoCierre(false);
        }}
        onExito={() => queryClient.invalidateQueries({ queryKey: claveBorrador })}
      />
    </Modal>
  );
}
