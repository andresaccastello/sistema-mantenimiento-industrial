import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Modal,
  Stack,
  TextInput,
  Textarea,
  Select,
  Group,
  Button,
  SegmentedControl,
  Text,
} from '@mantine/core';
import { DatePickerInput, DateStringValue } from '@mantine/dates';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { clienteApi } from '../../api/cliente';
import {
  CuerpoPedido,
  PedidoIntervencionItem,
  RepuestoOpcion,
  ProveedorOpcion,
  TipoPedido,
} from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import { hoyLocal, validarCantidad } from '../../lib/repuestos';
import { pedidoYaSolicitado } from '../../lib/solicitudesCompra';
import { CampoNumero } from '../CampoNumero';
import { trabajoVacio, validarTrabajo, type BorradorTrabajo, type ErroresTrabajo } from '../../lib/servicios';
import { CamposTrabajoRealizado } from '../compras/CamposTrabajoRealizado';
import { EnlaceAltaRapida, ModalAltaRapidaRepuesto } from './ModalAltaRapidaRepuesto';

export interface ModalPedidoProps {
  abierto: boolean;
  onCerrar: () => void;
  intervencionId: number;
  pedido?: PedidoIntervencionItem | null;
  onExito?: () => void;
  /** PC1, 6.1: después de crear un pedido, con el pedido creado. */
  onCreado?: (pedido: PedidoIntervencionItem) => void;
  /**
   * CO1, 4.4: con compras habilitado se elige material o servicio, el proveedor es una
   * sugerencia y la fecha del pedido la pone el envío.
   */
  compras?: boolean;
  /** CO5, 1.5: con qué se abre un renglón nuevo. */
  tipoInicial?: TipoPedido;
  /** CO5 (D-051): solo un servicio ya hecho, con la intervención finalizada. */
  soloRealizado?: boolean;
  /** CO5, 1.1: un servicio que ya se hizo no se guarda acá: se crea al enviar el requerimiento. */
  onTrabajoHecho?: (trabajo: BorradorTrabajo) => void;
  /** Si el usuario puede cargar las horas de ese trabajo. */
  conHoras?: boolean;
}

/**
 * Mantine 9 entrega y recibe los días como `YYYY-MM-DD`, igual que la API:
 * se usan tal cual, sin pasar por `Date`.
 */
function diaValido(s: string | null | undefined): DateStringValue | null {
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

export function ModalPedido({
  abierto,
  onCerrar,
  intervencionId,
  pedido,
  onExito,
  onCreado,
  compras = false,
  tipoInicial = 'MATERIAL',
  soloRealizado = false,
  onTrabajoHecho,
  conHoras = false,
}: ModalPedidoProps) {
  const queryClient = useQueryClient();
  // En el celular: a pantalla completa, y lo que en la computadora va de a dos, uno debajo del otro
  const esCelular = useMediaQuery('(max-width: 48em)');
  const esEdicion = Boolean(pedido);
  // CO1, 1.7: lo ya mandado a compras solo cambia la fecha esperada y la observación
  const solicitado = pedidoYaSolicitado(pedido);
  const [tipo, setTipo] = useState<TipoPedido>('MATERIAL');
  const esServicio = (pedido ? pedido.tipo : tipo) === 'SERVICIO';
  const muestraFechaPedido = !compras && !solicitado;

  const [repuestoId, setRepuestoId] = useState<string | null>(null);
  const [descripcion, setDescripcion] = useState('');
  const [cantidad, setCantidad] = useState<number | string>(1);
  const [proveedorId, setProveedorId] = useState<string | null>(null);
  const [pedidoEn, setPedidoEn] = useState<DateStringValue | null>(null);
  const [esperadoPara, setEsperadoPara] = useState<DateStringValue | null>(null);
  const [observacion, setObservacion] = useState('');

  const [errorDescripcion, setErrorDescripcion] = useState<string | null>(null);
  const [errorCantidad, setErrorCantidad] = useState<string | null>(null);
  const [errorFechas, setErrorFechas] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [altaRapida, setAltaRapida] = useState(false);
  // CO5, 1.1: "¿Ya se hizo?"
  const [yaSeHizo, setYaSeHizo] = useState(false);
  const [trabajo, setTrabajo] = useState<BorradorTrabajo>(() => trabajoVacio(hoyLocal()));
  const [erroresTrabajo, setErroresTrabajo] = useState<ErroresTrabajo>({});
  const preguntaHecho = compras && !esEdicion && esServicio && onTrabajoHecho !== undefined;
  const esTrabajoHecho = preguntaHecho && (yaSeHizo || soloRealizado);

  // Opciones de repuestos
  const { data: opcionesRepuestos } = useQuery<RepuestoOpcion[]>({
    queryKey: ['repuestos', 'opciones'],
    queryFn: () => clienteApi.get<RepuestoOpcion[]>('/api/repuestos/opciones'),
    enabled: abierto,
  });

  // Opciones de proveedores
  const { data: opcionesProveedores } = useQuery<ProveedorOpcion[]>({
    queryKey: ['proveedores', 'opciones'],
    queryFn: () => clienteApi.get<ProveedorOpcion[]>('/api/proveedores/opciones'),
    enabled: abierto,
  });

  const selectRepuestos = (opcionesRepuestos || []).map((r) => ({
    value: String(r.id),
    label: r.codigo ? `${r.codigo} · ${r.nombre}` : r.nombre,
  }));

  const selectProveedores = (opcionesProveedores || []).map((p) => ({
    value: String(p.id),
    label: p.nombre,
  }));

  useEffect(() => {
    if (abierto) {
      setErrorDescripcion(null);
      setErrorCantidad(null);
      setErrorFechas(null);
      setTipo(soloRealizado ? 'SERVICIO' : tipoInicial);
      setYaSeHizo(false);
      setTrabajo(trabajoVacio(hoyLocal()));
      setErroresTrabajo({});
      if (pedido) {
        setRepuestoId(pedido.repuesto ? String(pedido.repuesto.id) : null);
        setDescripcion(pedido.descripcion || '');
        setCantidad(pedido.cantidad);
        setProveedorId(pedido.proveedor ? String(pedido.proveedor.id) : null);
        setPedidoEn(diaValido(pedido.pedido_en));
        setEsperadoPara(diaValido(pedido.esperado_para));
        setObservacion(pedido.observacion || '');
      } else {
        setRepuestoId(null);
        setDescripcion('');
        setCantidad(1);
        setProveedorId(null);
        setPedidoEn(null);
        setEsperadoPara(null);
        setObservacion('');
      }
    }
  }, [abierto, pedido, tipoInicial, soloRealizado]);

  const handleRepuestoChange = (val: string | null) => {
    setRepuestoId(val);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorDescripcion(null);
    setErrorCantidad(null);
    setErrorFechas(null);

    if (esTrabajoHecho) {
      const hecho: BorradorTrabajo = { ...trabajo, observacion };
      const errores = validarTrabajo(hecho, hoyLocal());
      setErroresTrabajo(errores);
      if (Object.keys(errores).length > 0) return;
      onCerrar();
      onTrabajoHecho(hecho);
      return;
    }

    if (!solicitado && !repuestoId && (!descripcion.trim() || descripcion.trim().length < 3)) {
      setErrorDescripcion('Indicá una descripción de al menos 3 caracteres si no elegís un repuesto.');
      return;
    }

    const errCant = solicitado ? null : validarCantidad(cantidad);
    if (errCant) {
      setErrorCantidad(errCant);
      return;
    }
    const cantNum = Number(cantidad);

    const pedidoEnStr = muestraFechaPedido ? diaValido(pedidoEn) : null;
    const esperadoParaStr = diaValido(esperadoPara);

    const hoy = hoyLocal();
    if (pedidoEnStr && pedidoEnStr > hoy) {
      setErrorFechas('La fecha del pedido no puede ser futura.');
      return;
    }

    if (pedidoEnStr && esperadoParaStr && esperadoParaStr < pedidoEnStr) {
      setErrorFechas('La fecha prevista no puede ser anterior a la del pedido.');
      return;
    }

    setGuardando(true);

    try {
      const payload: CuerpoPedido = {
        repuesto_id: repuestoId && !esServicio ? Number(repuestoId) : null,
        descripcion: descripcion.trim() ? descripcion.trim() : null,
        cantidad: cantNum,
        proveedor_id: proveedorId ? Number(proveedorId) : null,
        esperado_para: esperadoParaStr,
        observacion: observacion.trim() ? observacion.trim() : null,
      };
      // Con compras, la fecha del pedido la pone el envío: no se manda (CO1, 1.6)
      if (muestraFechaPedido) payload.pedido_en = pedidoEnStr;
      if (compras && !esEdicion) payload.tipo = tipo;
      if (solicitado) {
        // CO1, 1.7: solo lo que se puede cambiar
        delete payload.repuesto_id;
        delete payload.descripcion;
        delete payload.proveedor_id;
        payload.cantidad = pedido ? pedido.cantidad : cantNum;
      }

      let creado: PedidoIntervencionItem | null = null;
      if (esEdicion && pedido) {
        await clienteApi.patch<PedidoIntervencionItem>(`/api/intervenciones/${intervencionId}/pedidos/${pedido.id}`, payload);
        notifications.show({ message: compras ? 'Renglón actualizado.' : 'Pedido actualizado.', color: 'green' });
      } else {
        creado = await clienteApi.post<PedidoIntervencionItem>(`/api/intervenciones/${intervencionId}/pedidos`, payload);
        notifications.show({ message: compras ? 'Renglón agregado.' : 'Pedido creado.', color: 'green' });
      }

      queryClient.invalidateQueries({ queryKey: ['intervencion', intervencionId, 'pedidos'] });
      queryClient.invalidateQueries({ queryKey: ['pedidos-repuesto'] });
      queryClient.invalidateQueries({ queryKey: ['requerimientos'] });
      queryClient.invalidateQueries({ queryKey: ['repuestos'] });
      onCerrar();
      if (onExito) onExito();
      if (creado && onCreado) onCreado(creado);
    } catch (err: unknown) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal
      opened={abierto}
      onClose={onCerrar}
      title={esEdicion ? (compras ? 'Editar renglón' : 'Editar pedido de repuesto') : soloRealizado ? 'Agregar un trabajo ya realizado' : compras ? 'Agregar renglón' : 'Agregar pedido de repuesto'}
      size="md"
      fullScreen={esCelular}
    >
      <form onSubmit={handleSubmit} noValidate>
        <Stack gap="md">
          {compras && !esEdicion && !soloRealizado && (
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                ¿Qué necesitás?
              </Text>
              <SegmentedControl
                fullWidth
                orientation={esCelular ? 'vertical' : 'horizontal'}
                value={tipo}
                onChange={(v) => setTipo(v as TipoPedido)}
                data={[
                  { value: 'MATERIAL', label: 'Repuesto o material' },
                  { value: 'SERVICIO', label: 'Servicio de un tercero' },
                ]}
              />
            </Stack>
          )}
          {preguntaHecho && !soloRealizado && (
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                ¿Ya se hizo?
              </Text>
              <SegmentedControl
                fullWidth
                orientation={esCelular ? 'vertical' : 'horizontal'}
                value={yaSeHizo ? 'si' : 'no'}
                onChange={(v) => setYaSeHizo(v === 'si')}
                data={[
                  { value: 'no', label: 'No, hay que conseguirlo' },
                  { value: 'si', label: 'Sí, ya vino' },
                ]}
              />
            </Stack>
          )}
          {esTrabajoHecho && (
            <CamposTrabajoRealizado
              borrador={trabajo}
              errores={erroresTrabajo}
              onCambio={(cambios) => {
                setTrabajo((prev) => ({ ...prev, ...cambios }));
                setErroresTrabajo({});
              }}
              proveedores={opcionesProveedores ?? []}
              conHoras={conHoras}
            />
          )}
          {solicitado && (
            <Text size="sm" c="dimmed">
              Ya se mandó a administración: solo se cambian la fecha esperada y la observación.
            </Text>
          )}
          {!esServicio && (
            <>
              <Select
                label="Repuesto del catálogo"
                placeholder="Elegir repuesto (opcional)"
                data={selectRepuestos}
                value={repuestoId}
                onChange={handleRepuestoChange}
                clearable
                searchable
                disabled={solicitado}
              />
              {/* MQ1, 4.5: el repuesto nuevo queda elegido */}
              {!solicitado && <EnlaceAltaRapida onClick={() => setAltaRapida(true)} />}
            </>
          )}

          {!esTrabajoHecho && (!repuestoId || esServicio) && (
            <TextInput
              label={esServicio ? 'Qué servicio se necesita' : 'Descripción de lo que se pide'}
              placeholder={esServicio ? 'Ej. Rebobinado del motor principal' : 'Ej. Correa dentada 150 XL 037'}
              required
              disabled={solicitado}
              value={descripcion}
              onChange={(e) => {
                setDescripcion(e.currentTarget.value);
                if (errorDescripcion) setErrorDescripcion(null);
              }}
              error={errorDescripcion}
            />
          )}

          {!esTrabajoHecho && (<>
          <Group grow={!esCelular} align="flex-start" style={esCelular ? { flexDirection: 'column', alignItems: 'stretch' } : undefined}>
            <CampoNumero
              label="Cantidad"
              required
              decimalScale={3}
              value={cantidad}
              onChange={setCantidad}
              error={errorCantidad}
              disabled={solicitado}
            />
            <Select
              label={compras || solicitado ? 'Proveedor sugerido' : 'Proveedor'}
              disabled={solicitado}
              placeholder="Opcional"
              data={selectProveedores}
              value={proveedorId}
              onChange={setProveedorId}
              clearable
              searchable
            />
          </Group>

          <Group grow={!esCelular} align="flex-start" style={esCelular ? { flexDirection: 'column', alignItems: 'stretch' } : undefined}>
            {muestraFechaPedido && (
              <DatePickerInput
                label="Fecha del pedido"
                placeholder="Hoy o fecha pasada"
                value={pedidoEn}
                onChange={(d: DateStringValue | null) => {
                  setPedidoEn(d);
                  if (errorFechas) setErrorFechas(null);
                }}
                maxDate={new Date()}
                clearable
              />
            )}
            <DatePickerInput
              label="Se espera para"
              placeholder="Fecha estimada"
              value={esperadoPara}
              onChange={(d: DateStringValue | null) => {
                setEsperadoPara(d);
                if (errorFechas) setErrorFechas(null);
              }}
              minDate={muestraFechaPedido ? pedidoEn || undefined : new Date()}
              clearable
            />
          </Group>
          {errorFechas && (
            <TextInput
              style={{ display: 'none' }}
              error={errorFechas}
            />
          )}
          </>)}

          <Textarea
            label="Observación"
            placeholder="N.º de cotización, contacto de urgencia, etc."
            rows={2}
            value={observacion}
            onChange={(e) => setObservacion(e.currentTarget.value)}
          />

          <Group justify="flex-end" mt="md">
            <Button variant="default" onClick={onCerrar} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" color="marca" loading={guardando}>
              {esEdicion ? 'Guardar cambios' : esTrabajoHecho || compras ? 'Agregar' : 'Crear pedido'}
            </Button>
          </Group>
        </Stack>
      </form>
      <ModalAltaRapidaRepuesto
        abierto={altaRapida}
        onCerrar={() => setAltaRapida(false)}
        onCreado={(r) => {
          setAltaRapida(false);
          setRepuestoId(String(r.id));
        }}
      />
    </Modal>
  );
}
