import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Group, Modal, Paper, Select, Skeleton, Stack, Text, Textarea } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconPlus } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { BorradorSolicitud, ProveedorOpcion, SolicitudEnviadaRespuesta } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import { formatCantidad } from '../../lib/formato';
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

interface Props {
  abierto: boolean;
  onCerrar: () => void;
  intervencionId: number;
  /** A dónde sale. */
  emailCompras: string | null;
  /** CO1, 4.5: después de enviar, con la solicitud, para preguntar una vez por la espera. */
  onEnviada?: (solicitud: SolicitudEnviadaRespuesta) => void;
}

/** CO1, 4.4 y 8.1: el diálogo "Pedir materiales o servicios", con los pedidos sin enviar y los previstos que faltan. */
export function ModalPedirACompras({ abierto, onCerrar, intervencionId, emailCompras, onEnviada }: Props) {
  const queryClient = useQueryClient();
  const isMobile = useMediaQuery('(max-width: 48em)');
  const [desmarcados, setDesmarcados] = useState<Set<string>>(new Set());
  const [editados, setEditados] = useState<Map<number, PrevistoEditado>>(new Map());
  const [observacion, setObservacion] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [agregando, setAgregando] = useState(false);

  const claveBorrador = ['intervencion', intervencionId, 'solicitudes', 'borrador'];
  const { data: borrador, isLoading } = useQuery<BorradorSolicitud>({
    queryKey: claveBorrador,
    queryFn: () => clienteApi.get<BorradorSolicitud>(`/api/intervenciones/${intervencionId}/solicitudes/borrador`),
    enabled: abierto,
  });
  const { data: proveedores } = useQuery<ProveedorOpcion[]>({
    queryKey: ['proveedores', 'opciones'],
    queryFn: () => clienteApi.get<ProveedorOpcion[]>('/api/proveedores/opciones'),
    enabled: abierto,
  });
  const opcionesProveedor = (proveedores ?? []).map((p) => ({ value: String(p.id), label: p.nombre }));

  useEffect(() => {
    if (abierto) {
      setDesmarcados(new Set());
      setEditados(new Map());
      setObservacion('');
    }
  }, [abierto]);

  const marcados = renglonesMarcados(borrador, desmarcados);
  const cantidadMarcados = marcados.pedidos.length + marcados.previstos.length;
  const avisoSinCodigo = textoSinCodigo(renglonesSinCodigo(marcados));
  const vacio = Boolean(borrador) && borrador!.pedidos.length === 0 && borrador!.previstos.length === 0;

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
    setEnviando(true);
    try {
      const s = await clienteApi.post<SolicitudEnviadaRespuesta>(
        `/api/intervenciones/${intervencionId}/solicitudes`,
        cuerpoSolicitud(marcados, editados, observacion)
      );
      const aviso = textoSolicitudEnviada(s);
      notifications.show({ message: aviso.texto, color: aviso.color });
      queryClient.invalidateQueries({ queryKey: ['intervencion', intervencionId] });
      queryClient.invalidateQueries({ queryKey: ['pedidos-repuesto'] });
      queryClient.invalidateQueries({ queryKey: ['repuestos'] });
      onCerrar();
      if (onEnviada) onEnviada(s);
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
      queryClient.invalidateQueries({ queryKey: claveBorrador });
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Modal opened={abierto} onClose={onCerrar} title="Pedir materiales o servicios" size="lg" fullScreen={isMobile}>
      <Stack gap="md">
        {isLoading || !borrador ? (
          <Skeleton height={120} />
        ) : vacio ? (
          <Text size="sm" c="dimmed">
            No hay nada sin enviar. Agregá un renglón con lo que necesitás.
          </Text>
        ) : (
          <Stack gap="xs">
            {borrador.pedidos.map((p) => {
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
            {borrador.previstos.map((p) => {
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
          </Stack>
        )}

        <Group>
          <Button variant="light" color="marca" size="xs" leftSection={<IconPlus size={14} />} onClick={() => setAgregando(true)}>
            Agregar renglón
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

        <Group justify="flex-end">
          <Button variant="default" onClick={onCerrar} disabled={enviando}>
            Cerrar
          </Button>
          <Button color="marca" onClick={enviar} loading={enviando} disabled={cantidadMarcados === 0}>
            {textoBotonEnviar(cantidadMarcados)}
          </Button>
        </Group>
      </Stack>

      {/* "Agregar renglón": el alta de pedido de siempre, en modo compras. Si se cierra sin enviar, queda "Sin enviar" */}
      <ModalPedido
        abierto={agregando}
        onCerrar={() => setAgregando(false)}
        intervencionId={intervencionId}
        compras
        onExito={() => queryClient.invalidateQueries({ queryKey: claveBorrador })}
      />
    </Modal>
  );
}
