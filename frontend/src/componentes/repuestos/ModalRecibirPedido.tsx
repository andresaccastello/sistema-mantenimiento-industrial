import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal, Stack, TextInput, Switch, Group, Button, Checkbox, Select, Text, Alert, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconInfoCircle, IconPlus } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type {
  CuerpoRecepcion,
  IntervencionTareasRespuesta,
  PedidoBase,
  RecepcionPedidoRespuesta,
  RepuestoOpcion,
} from '../../api/tipos';
import { useAuth } from '../../auth/AuthContext';
import { mensajeError } from '../../lib/errores';
import { formatCantidad } from '../../lib/formato';
import { Momento, momentoAIso } from '../../lib/fechas';
import { validarCantidad, validarCosto } from '../../lib/repuestos';
import { permiteUsarAlRecibir, textoResumenRecepcion } from '../../lib/compras';
import { tareaConPrevisto, textoRepuestoPrevisto } from '../../lib/previstos';
import { validarMotivoCosto } from '../../lib/costos';
import { cuerpoQuien, errorHorasServicio, errorQuien } from '../../lib/servicios';
import { CampoHorasServicio, CampoQuienVino } from '../compras/CamposTrabajoRealizado';
import { useProveedoresOpciones } from '../compras/useProveedoresOpciones';
import { SelectorMomento } from '../SelectorMomento';
import { CampoNumero } from '../CampoNumero';
import { ModalRepuesto } from './ModalRepuesto';

export interface ModalRecibirPedidoProps {
  abierto: boolean;
  onCerrar: () => void;
  pedido: PedidoBase | null;
  onExito?: () => void;
  /**
   * PC1, 6.2: solo desde la intervención. Con la intervención en proceso o esperando
   * repuestos, y si el usuario puede cargar usos, se ofrece "Usar en esta intervención".
   */
  usoEnIntervencion?: { estado: string; puedeRegistrar: boolean };
  /** PC1, 6.3: la respuesta de la recepción, para ofrecer "Reanudar". */
  onRecibido?: (respuesta: RecepcionPedidoRespuesta) => void;
  /** CO1, 4.6: con compras habilitado, el costo y el comprobante los carga compras. */
  ocultarCostoYComprobante?: boolean;
  /** CO5, 1.2: con la intervención finalizada, las horas de un servicio llevan un motivo. */
  estadoIntervencion?: string;
}

export function ModalRecibirPedido({
  abierto,
  onCerrar,
  pedido,
  onExito,
  usoEnIntervencion,
  onRecibido,
  ocultarCostoYComprobante = false,
  estadoIntervencion,
}: ModalRecibirPedidoProps) {
  const queryClient = useQueryClient();
  const { tienePermiso } = useAuth();
  // CO1, 4.6: un servicio solo pide la fecha; nunca entra al stock ni se usa
  const esServicio = pedido?.tipo === 'SERVICIO';
  const muestraCostoYComprobante = !ocultarCostoYComprobante && !esServicio;
  const puedeCargarCostos =
    muestraCostoYComprobante && (tienePermiso('COSTOS_REGISTRAR') || tienePermiso('REPUESTOS_GESTIONAR'));
  const puedeCrearRepuesto = tienePermiso('REPUESTOS_GESTIONAR');

  const puedeUsar = Boolean(
    !esServicio &&
    usoEnIntervencion && usoEnIntervencion.puedeRegistrar && permiteUsarAlRecibir(usoEnIntervencion.estado)
  );

  // CO1, 8.4: un repuesto previsto en una tarea sin hacer se usa al marcarla, no al recibirlo
  const { data: tareas } = useQuery<IntervencionTareasRespuesta>({
    queryKey: ['intervencion', pedido?.intervencion_id, 'tareas'],
    queryFn: () => clienteApi.get<IntervencionTareasRespuesta>(`/api/intervenciones/${pedido?.intervencion_id}/tareas`),
    enabled: abierto && puedeUsar && Boolean(pedido),
  });
  const tareaPrevistoPedido = tareaConPrevisto(tareas?.tareas, pedido?.repuesto?.id);
  const ofreceUsar = puedeUsar && tareaPrevistoPedido === null;

  const [momento, setMomento] = useState<Momento>({ modo: 'ahora', fecha: null });
  const [ingresarStock, setIngresarStock] = useState(false);
  const [costoUnitario, setCostoUnitario] = useState<number | string>('');
  const [costoTocado, setCostoTocado] = useState(false);
  const [comprobante, setComprobante] = useState('');
  const [usar, setUsar] = useState(false);
  const [cantidadUso, setCantidadUso] = useState<number | string>('');
  const [repuestoElegido, setRepuestoElegido] = useState<string | null>(null);
  const [nuevoRepuestoAbierto, setNuevoRepuestoAbierto] = useState(false);
  const [errorCosto, setErrorCosto] = useState<string | null>(null);
  const [errorUso, setErrorUso] = useState<string | null>(null);
  const [errorRepuesto, setErrorRepuesto] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  // CO5, 1.2 (D-051): con el circuito, un servicio dice quién lo hizo y, si se quiere, sus horas
  const pideQuien = esServicio && ocultarCostoYComprobante;
  const finalizada = estadoIntervencion === 'FINALIZADA';
  const conHoras = pideQuien && tienePermiso('COSTOS_REGISTRAR') && (!finalizada || tienePermiso('INTERVENCIONES_CORREGIR'));
  const proveedores = useProveedoresOpciones(abierto && pideQuien);
  const [quien, setQuien] = useState('');
  const [horas, setHoras] = useState<number | string>('');
  const [motivo, setMotivo] = useState('');
  const [erroresServicio, setErroresServicio] = useState<{ quien?: string | null; horas?: string | null; motivo?: string | null }>({});
  const llevaMotivo = conHoras && finalizada && String(horas).trim() !== '';

  // Las opciones del catálogo: el costo actual para precargar y el Select de un pedido de texto libre
  const { data: opciones } = useQuery<RepuestoOpcion[]>({
    queryKey: ['repuestos', 'opciones'],
    queryFn: () => clienteApi.get<RepuestoOpcion[]>('/api/repuestos/opciones'),
    enabled: abierto,
  });

  const textoLibre = !pedido?.repuesto;
  const elegido = textoLibre && repuestoElegido ? opciones?.find((o) => String(o.id) === repuestoElegido) ?? null : null;
  // El repuesto con el que se recibe: el del pedido o, para usarlo, el elegido del catálogo (D2)
  const repuesto: { id: number; lleva_stock: boolean } | null = pedido?.repuesto ?? (usar ? elegido : null);
  const llevaStock = Boolean(repuesto?.lleva_stock);
  const usarMarcado = ofreceUsar && usar;
  // Un pedido de texto libre: el repuesto que se elige para usarlo también puede estar previsto
  const tareaPrevistoElegido = usarMarcado && textoLibre ? tareaConPrevisto(tareas?.tareas, elegido?.id) : null;
  const stockObligatorio = usarMarcado && llevaStock;
  const ingresarEfectivo = llevaStock && (ingresarStock || stockObligatorio);

  useEffect(() => {
    if (abierto) {
      setMomento({ modo: 'ahora', fecha: null });
      setIngresarStock(Boolean(pedido?.repuesto && pedido.repuesto.lleva_stock));
      setCostoUnitario('');
      setCostoTocado(false);
      setComprobante('');
      setUsar(ofreceUsar);
      setCantidadUso(pedido?.cantidad ?? '');
      setRepuestoElegido(null);
      setErrorCosto(null);
      setErrorUso(null);
      setErrorRepuesto(null);
      setQuien(pedido?.proveedor?.nombre ?? '');
      setHoras('');
      setMotivo('');
      setErroresServicio({});
    }
  }, [abierto, pedido, ofreceUsar]);

  // Precarga el costo actual del repuesto, mientras el usuario no lo haya tocado
  const idParaCosto = repuesto?.id ?? null;
  useEffect(() => {
    if (!abierto || costoTocado || idParaCosto === null) return;
    const costo = opciones?.find((o) => o.id === idParaCosto)?.costo_unitario;
    setCostoUnitario(costo !== null && costo !== undefined ? costo : '');
  }, [abierto, costoTocado, idParaCosto, opciones]);

  if (!pedido) return null;

  const cantidadPedido = pedido.cantidad;
  const costoNumero = puedeCargarCostos && costoUnitario !== '' && !isNaN(Number(costoUnitario)) ? Number(costoUnitario) : null;
  const usoListo = usarMarcado && repuesto !== null;
  // LE1, 7.2: el stock de antes, para el total que queda
  const opcionRepuesto = repuesto ? opciones?.find((o) => o.id === repuesto.id) : undefined;
  const resumen = textoResumenRecepcion({
    stockAntes: opcionRepuesto ? opcionRepuesto.cantidad_disponible : null,
    cantidad: cantidadPedido,
    llevaStock,
    ingresarStock: ingresarEfectivo,
    usar: usoListo,
    cantidadUso: llevaStock ? Number(cantidadUso) || 0 : cantidadPedido,
    costoUnitario: costoNumero,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorCosto(null);
    setErrorUso(null);
    setErrorRepuesto(null);

    if (puedeCargarCostos) {
      const errC = validarCosto(costoUnitario);
      if (errC) {
        setErrorCosto(errC);
        return;
      }
    }
    if (usarMarcado && textoLibre && !elegido) {
      setErrorRepuesto('Elegí el repuesto del catálogo para usarlo.');
      return;
    }
    if (tareaPrevistoElegido !== null) return; // el Select ya lo dice
    if (usoListo && llevaStock) {
      const errU = validarCantidad(cantidadUso);
      if (errU) {
        setErrorUso(errU);
        return;
      }
      if (Number(cantidadUso) > cantidadPedido) {
        setErrorUso(`Como mucho, lo recibido: ${formatCantidad(cantidadPedido)}.`);
        return;
      }
    }

    if (pideQuien) {
      const e = {
        quien: errorQuien(quien),
        horas: conHoras ? errorHorasServicio(horas) : null,
        motivo: llevaMotivo ? validarMotivoCosto(motivo) : null,
      };
      setErroresServicio(e);
      if (e.quien || e.horas || e.motivo) return;
    }

    setGuardando(true);
    try {
      const payload: CuerpoRecepcion = { ingresar_stock: ingresarEfectivo };
      if (pideQuien) Object.assign(payload, cuerpoQuien(quien, proveedores, pedido.proveedor));
      if (conHoras && String(horas).trim() !== '') payload.horas = Number(horas);
      if (llevaMotivo) payload.motivo = motivo.trim();
      if (muestraCostoYComprobante) payload.comprobante = comprobante.trim() ? comprobante.trim() : null;
      const iso = momentoAIso(momento);
      if (iso) payload.recibido_en = iso;
      if (costoNumero !== null) payload.costo_unitario = costoNumero;
      if (usoListo) {
        payload.usar = { cantidad: llevaStock ? Number(cantidadUso) : cantidadPedido };
        if (textoLibre && elegido) payload.repuesto_id = elegido.id;
      }

      const respuesta = await clienteApi.post<RecepcionPedidoRespuesta>(
        `/api/intervenciones/${pedido.intervencion_id}/pedidos/${pedido.id}/recibir`,
        payload
      );

      notifications.show({
        message: esServicio ? 'Servicio marcado como realizado.' : ocultarCostoYComprobante ? 'Material recibido.' : 'Pedido marcado como recibido.',
        color: 'green',
      });
      queryClient.invalidateQueries({ queryKey: ['pedidos-repuesto'] });
      queryClient.invalidateQueries({ queryKey: ['requerimientos'] });
      queryClient.invalidateQueries({ queryKey: ['intervencion', pedido.intervencion_id] });
      queryClient.invalidateQueries({ queryKey: ['repuestos'] });
      queryClient.invalidateQueries({ queryKey: ['reportes'] });
      const repuestoId = respuesta.repuesto?.id ?? pedido.repuesto?.id;
      if (repuestoId) {
        queryClient.invalidateQueries({ queryKey: ['repuesto', repuestoId] });
      }
      onCerrar();
      if (onExito) onExito();
      if (onRecibido) onRecibido(respuesta);
    } catch (err: unknown) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setGuardando(false);
    }
  };

  const selectRepuestos = (opciones ?? []).map((r) => ({
    value: String(r.id),
    label: r.codigo ? `${r.codigo} · ${r.nombre}` : r.nombre,
  }));

  return (
    <Modal opened={abierto} onClose={onCerrar} title={esServicio ? 'Marcar el servicio como realizado' : ocultarCostoYComprobante ? 'Recibir material' : 'Recibir pedido de repuesto'}>
      <form onSubmit={handleSubmit} noValidate>
        <Stack gap="md">
          <SelectorMomento
            label={esServicio ? '¿Cuándo se hizo?' : '¿Cuándo llegó el repuesto?'}
            value={momento}
            onChange={setMomento}
          />

          {pideQuien && <CampoQuienVino valor={quien} onCambio={setQuien} proveedores={proveedores} error={erroresServicio.quien} />}
          {conHoras && <CampoHorasServicio valor={horas} onCambio={setHoras} error={erroresServicio.horas} />}
          {llevaMotivo && (
            <Textarea
              label="Motivo de la corrección"
              description="La intervención está finalizada: las horas quedan en el historial."
              placeholder="Mínimo 5 caracteres"
              required
              rows={2}
              maxLength={500}
              value={motivo}
              onChange={(e) => setMotivo(e.currentTarget.value)}
              error={erroresServicio.motivo}
            />
          )}

          {muestraCostoYComprobante && (
            <TextInput
              label="Comprobante (factura o remito)"
              placeholder="Ej. A-0001-00012345"
              maxLength={60}
              value={comprobante}
              onChange={(e) => setComprobante(e.currentTarget.value)}
            />
          )}

          {puedeCargarCostos && (
            <CampoNumero
              label="Costo unitario"
              placeholder="0,00"
              prefix="$ "
              decimalScale={2}
              value={costoUnitario}
              onChange={(v) => {
                setCostoTocado(true);
                setCostoUnitario(v);
              }}
              error={errorCosto}
            />
          )}

          {puedeUsar && tareaPrevistoPedido !== null && (
            <Alert color="blue" variant="light" icon={<IconInfoCircle size={16} />}>
              {textoRepuestoPrevisto(tareaPrevistoPedido)}
            </Alert>
          )}

          {ofreceUsar && (
            <Checkbox
              label="Usar en esta intervención"
              checked={usar}
              onChange={(e) => setUsar(e.currentTarget.checked)}
            />
          )}

          {usarMarcado && textoLibre && (
            <Group align="flex-end" gap="xs" wrap="nowrap">
              <Select
                label="Repuesto del catálogo"
                placeholder="Elegí el repuesto"
                data={selectRepuestos}
                value={repuestoElegido}
                onChange={setRepuestoElegido}
                searchable
                required
                error={errorRepuesto ?? (tareaPrevistoElegido !== null ? textoRepuestoPrevisto(tareaPrevistoElegido) : null)}
                style={{ flex: 1 }}
              />
              {puedeCrearRepuesto && (
                <Button variant="default" leftSection={<IconPlus size={14} />} onClick={() => setNuevoRepuestoAbierto(true)}>
                  Nuevo repuesto
                </Button>
              )}
            </Group>
          )}

          {llevaStock && (
            <Switch
              label="Ingresar al stock"
              description={
                stockObligatorio
                  ? 'Para usarlo, primero entra al stock'
                  : 'Suma la cantidad recibida a las existencias del catálogo'
              }
              checked={ingresarEfectivo}
              disabled={stockObligatorio}
              onChange={(e) => setIngresarStock(e.currentTarget.checked)}
            />
          )}

          {usoListo && (
            <CampoNumero
              label="Cantidad a usar"
              description={llevaStock ? `Hasta lo recibido: ${formatCantidad(cantidadPedido)}` : 'Sin stock, se usa todo lo recibido'}
              decimalScale={3}
              value={llevaStock ? cantidadUso : cantidadPedido}
              onChange={setCantidadUso}
              disabled={!llevaStock}
              error={errorUso}
            />
          )}

          {!esServicio && (
            <Text size="sm" c="dimmed">
              {resumen}
            </Text>
          )}

          <Group justify="flex-end" mt="md">
            <Button variant="default" onClick={onCerrar} disabled={guardando}>
              Cancelar
            </Button>
            <Button type="submit" color="marca" loading={guardando}>
              {esServicio ? 'Marcar como realizado' : 'Confirmar recepción'}
            </Button>
          </Group>
        </Stack>
      </form>

      {puedeCrearRepuesto && (
        <ModalRepuesto
          abierto={nuevoRepuestoAbierto}
          onCerrar={() => setNuevoRepuestoAbierto(false)}
          onExito={(id) => setRepuestoElegido(String(id))}
        />
      )}
    </Modal>
  );
}
