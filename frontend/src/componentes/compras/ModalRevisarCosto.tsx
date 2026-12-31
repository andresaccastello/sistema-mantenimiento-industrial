import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  Paper,
  Radio,
  SegmentedControl,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useDebouncedValue, useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconAlertCircle } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type {
  ComprobanteCostoItem,
  CuerpoDecisionCosto,
  DecisionCostoRespuesta,
  OpcionesRenglonRespuesta,
  RenglonComprobanteCosto,
  RepuestoDetalle,
  RepuestoOpcion,
  TipoGastoRecibido,
} from '../../api/tipos';
import {
  TIPOS_GASTO_RECIBIDO,
  cuerpoDecision,
  decisionInicial,
  textoCambioTotal,
  textoComprobante,
  textoEstadoRenglon,
  textoMotivosOpcion,
  textoNumeroRecibido,
  textoProveedorComprobante,
  textoTipoGasto,
  type BorradorDecision,
} from '../../lib/costosRecibidos';
import { mensajeError } from '../../lib/errores';
import { formatCantidad, formatMoneda } from '../../lib/formato';
import { CLAVES_COSTOS } from './clavesCostos';

type Props = {
  abierto: boolean;
  /** El renglón a revisar. Al cerrar sigue el mismo, para que el diálogo no se vacíe mientras se va. */
  renglon: RenglonComprobanteCosto;
  comprobante: ComprobanteCostoItem;
  onCerrar: () => void;
};

const ajuste = { overflowWrap: 'anywhere' as const };
const rutaAsignacion = (id: number) => `/api/costos-recibidos/renglones/${id}/asignacion`;

/** null es "Volver a automático": borra la decisión. */
function mandar(id: number, cuerpo: CuerpoDecisionCosto | null, simular: boolean): Promise<DecisionCostoRespuesta> {
  const opciones = simular ? { params: { simular: true } } : undefined;
  return cuerpo === null
    ? clienteApi.delete<DecisionCostoRespuesta>(rutaAsignacion(id), undefined, opciones)
    : clienteApi.put<DecisionCostoRespuesta>(rutaAsignacion(id), cuerpo, opciones);
}

function Contenido({ renglon: r, comprobante: c, onCerrar }: Omit<Props, 'abierto'>) {
  const queryClient = useQueryClient();
  const a = r.asignacion;
  const [b, setB] = useState<BorradorDecision>(() => decisionInicial(r));
  const [guardando, setGuardando] = useState(false);
  const cambiar = (parcial: Partial<BorradorDecision>) => setB((prev) => ({ ...prev, ...parcial }));

  const { data: sugeridas, isLoading: cargandoSugeridas } = useQuery<OpcionesRenglonRespuesta>({
    queryKey: ['costos-recibidos', 'opciones', r.id],
    queryFn: () => clienteApi.get<OpcionesRenglonRespuesta>(`/api/costos-recibidos/renglones/${r.id}/opciones`),
  });
  const { data: repuestos } = useQuery<RepuestoOpcion[]>({
    queryKey: ['repuestos', 'opciones'],
    queryFn: () => clienteApi.get<RepuestoOpcion[]>('/api/repuestos/opciones'),
  });
  // El código del sistema contable que ya tiene el repuesto elegido, para ofrecer guardar el del renglón
  const { data: elegido } = useQuery<RepuestoDetalle>({
    queryKey: ['repuesto', b.repuestoId],
    queryFn: () => clienteApi.get<RepuestoDetalle>(`/api/repuestos/${b.repuestoId}`),
    enabled: b.repuestoId !== null,
  });
  const repuesto = b.repuestoId !== null && elegido?.id === b.repuestoId ? elegido : null;
  const ofreceCodigo = (b.decision === 'ASIGNAR' || (b.decision === 'STOCK' && b.tipoGasto === 'REPUESTOS')) && Boolean(r.articulo_codigo) && repuesto !== null && !repuesto.codigo_externo;

  // Con una sola sugerida y nada elegido, queda elegida. Si no coinciden, la elige la persona
  const unica = a.motivo_pendiente !== 'NO_COINCIDE' && sugeridas?.opciones.length === 1 ? sugeridas.opciones[0].id : null;
  useEffect(() => {
    if (unica !== null) setB((prev) => (prev.intervencionId === null && !prev.otra ? { ...prev, intervencionId: unica } : prev));
  }, [unica]);

  const opcionesRepuesto = useMemo(() => {
    const lista = (repuestos ?? []).map((x) => ({ value: String(x.id), label: x.codigo ? `${x.codigo} · ${x.nombre}` : x.nombre }));
    // Uno desactivado no viene en las opciones, pero puede ser el que ya tiene
    if (a.repuesto && !lista.some((x) => x.value === String(a.repuesto!.id))) {
      lista.unshift({ value: String(a.repuesto.id), label: a.repuesto.codigo ? `${a.repuesto.codigo} · ${a.repuesto.nombre}` : a.repuesto.nombre });
    }
    return lista;
  }, [repuestos, a.repuesto]);

  // CO7 (D-054): para stock, primero lo que pidió el requerimiento y después los demás que llevan stock
  const paraStock = sugeridas?.para_stock;
  const opcionesStock = useMemo(() => {
    const nombre = (x: { codigo: string | null; nombre: string }) => (x.codigo ? `${x.codigo} · ${x.nombre}` : x.nombre);
    const pedidos = paraStock?.repuestos ?? [];
    const otros = (repuestos ?? []).filter((x) => x.lleva_stock && !pedidos.some((p) => p.id === x.id));
    const items = (xs: { id: number; codigo: string | null; nombre: string }[]) => xs.map((x) => ({ value: String(x.id), label: nombre(x) }));
    return [
      { group: 'Del requerimiento', items: items(pedidos) },
      { group: 'Otros con stock', items: items(otros) },
    ].filter((g) => g.items.length > 0);
  }, [repuestos, paraStock]);
  const elegirDecision = (decision: BorradorDecision['decision']) => {
    const unico = paraStock?.repuestos.length === 1 ? paraStock.repuestos[0].id : null;
    cambiar({ decision, ...(decision === 'STOCK' && b.repuestoId === null && unico !== null ? { repuestoId: unico } : {}) });
  };

  // 6.4: antes de confirmar, cómo queda el total. La API hace la cuenta y no guarda nada
  const cuerpo = cuerpoDecision({ ...b, guardarCodigo: b.guardarCodigo && ofreceCodigo });
  const listo = b.decision === 'AUTOMATICO' || cuerpo !== null;
  const clave = listo ? JSON.stringify(cuerpo) : null;
  const [claveDemorada] = useDebouncedValue(clave, 350);
  const previa = useQuery<DecisionCostoRespuesta>({
    queryKey: ['costos-recibidos', 'simular', r.id, claveDemorada],
    queryFn: () => mandar(r.id, JSON.parse(claveDemorada!) as CuerpoDecisionCosto | null, true),
    enabled: claveDemorada !== null && !guardando,
    retry: false,
    gcTime: 0,
  });
  const alDia = clave !== null && clave === claveDemorada && !previa.isFetching;

  const confirmar = async () => {
    setGuardando(true);
    try {
      const res = await mandar(r.id, cuerpo, false);
      notifications.show({ message: `Listo: ${textoEstadoRenglon(res.asignacion)}.`, color: 'green' });
      for (const k of CLAVES_COSTOS) queryClient.invalidateQueries({ queryKey: [k] });
      onCerrar(); // Sigue en "guardando" mientras se cierra: no se puede confirmar dos veces
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
      queryClient.invalidateQueries({ queryKey: ['costos-recibidos'] });
      setGuardando(false);
    }
  };

  const numero = textoNumeroRecibido(r);
  const puedeAutomatico = a.manual || a.motivo_pendiente === 'SIN_PROCESAR';
  const aStock = paraStock !== undefined || b.decision === 'STOCK';

  const guardarCodigo = ofreceCodigo && (
    <Checkbox
      label={`Guardar el código ${r.articulo_codigo} en el repuesto`}
      description="La próxima vez se reconoce solo, y se unen los demás renglones con ese código."
      checked={b.guardarCodigo}
      onChange={(e) => cambiar({ guardarCodigo: e.currentTarget.checked })}
    />
  );

  return (
    <Stack gap="md">
      <Paper withBorder p="sm">
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Text size="sm" fw={600} style={ajuste}>
              {r.descripcion}
            </Text>
            <Text size="xs" c="dimmed" style={ajuste}>
              {textoComprobante(c)} · {textoProveedorComprobante(c)}
            </Text>
            <Text size="xs" c="dimmed" style={ajuste}>
              {formatCantidad(r.cantidad)} × {formatMoneda(r.costo_unitario)}
              {r.articulo_codigo ? ` · Artículo ${r.articulo_codigo}` : ''}
            </Text>
            <Text size="xs" style={ajuste}>
              Ahora: {textoEstadoRenglon(a)}
              {numero ? ` (vino con el ${numero})` : ''}
              {a.estado === 'PENDIENTE' && a.intervencion ? ` (vino para la intervención N.º ${a.intervencion.id})` : ''}
            </Text>
          </Stack>
          <Text size="sm" fw={600} style={{ flexShrink: 0 }}>
            {formatMoneda(r.costo_total)}
          </Text>
        </Group>
      </Paper>

      <SegmentedControl
        fullWidth
        orientation={puedeAutomatico || aStock ? 'vertical' : 'horizontal'}
        value={b.decision}
        onChange={(v) => elegirDecision(v as BorradorDecision['decision'])}
        data={[
          { value: 'ASIGNAR', label: 'Es de una intervención' },
          ...(aStock ? [{ value: 'STOCK', label: 'Es para stock' }] : []),
          { value: 'DESCARTAR', label: 'No corresponde' },
          ...(puedeAutomatico ? [{ value: 'AUTOMATICO', label: 'Volver a automático' }] : []),
        ]}
      />

      {b.decision === 'ASIGNAR' && (
        <>
          <Radio.Group
            label="¿De qué intervención es?"
            value={b.otra ? 'otra' : b.intervencionId === null ? null : String(b.intervencionId)}
            onChange={(v) => cambiar(v === 'otra' ? { otra: true } : { otra: false, intervencionId: Number(v) })}
          >
            <Stack gap="xs" mt="xs">
              {cargandoSugeridas && <Loader size="sm" />}
              {(sugeridas?.opciones ?? []).map((o) => (
                <Radio
                  key={o.id}
                  value={String(o.id)}
                  label={`N.º ${o.id} · ${o.maquina.codigo ? `${o.maquina.codigo} · ` : ''}${o.maquina.nombre}: ${o.descripcion}`}
                  description={textoMotivosOpcion(o.motivos)}
                  styles={{ label: { ...ajuste }, body: { alignItems: 'flex-start' }, labelWrapper: { minWidth: 0 } }}
                />
              ))}
              <Radio value="otra" label={sugeridas?.opciones.length ? 'Otra' : 'Buscar por número'} />
            </Stack>
          </Radio.Group>
          {b.otra && (
            <TextInput
              label="N.º de intervención"
              placeholder="Por ejemplo, 57"
              inputMode="numeric"
              value={b.numero}
              onChange={(e) => cambiar({ numero: e.currentTarget.value })}
            />
          )}
          <Select
            label="Tipo de gasto"
            data={TIPOS_GASTO_RECIBIDO.map((t) => ({ value: t, label: textoTipoGasto(t) }))}
            value={b.tipoGasto}
            onChange={(v) => v && cambiar({ tipoGasto: v as TipoGastoRecibido })}
            allowDeselect={false}
          />
          <Select
            label="Repuesto"
            description="Opcional: si es uno del catálogo, su costo queda en ese repuesto."
            placeholder="Buscar por código o nombre..."
            data={opcionesRepuesto}
            value={b.repuestoId === null ? null : String(b.repuestoId)}
            onChange={(v) =>
              cambiar({ repuestoId: v === null ? null : Number(v), guardarCodigo: v !== null, ...(v !== null ? { tipoGasto: 'REPUESTOS' as const } : {}) })
            }
            searchable
            clearable
            nothingFoundMessage="Ningún repuesto con ese texto"
          />
          {guardarCodigo}
          {repuesto?.lleva_stock && (
            <Text size="sm" c="dimmed">
              Es un repuesto con stock: si lo asignás a una intervención, el importe suma ahí.
            </Text>
          )}
        </>
      )}

      {b.decision === 'STOCK' && (
        <>
          <Text size="sm" c="dimmed">
            {paraStock ? `El requerimiento ${paraStock.requerimiento} es para reponer stock: no suma en ninguna intervención.` : 'No suma en ninguna intervención.'}
          </Text>
          <Select
            label="Tipo de gasto"
            data={TIPOS_GASTO_RECIBIDO.map((t) => ({ value: t, label: textoTipoGasto(t) }))}
            value={b.tipoGasto}
            onChange={(v) => v && cambiar({ tipoGasto: v as TipoGastoRecibido })}
            allowDeselect={false}
          />
          {b.tipoGasto === 'REPUESTOS' && (
            <Select
              label="¿Qué repuesto es?"
              description="Su último costo pasa a ser el de este renglón, si es el más nuevo."
              placeholder="Buscar por código o nombre..."
              data={opcionesStock}
              value={b.repuestoId === null ? null : String(b.repuestoId)}
              onChange={(v) => cambiar({ repuestoId: v === null ? null : Number(v), guardarCodigo: v !== null })}
              searchable
              required
              nothingFoundMessage="Ningún repuesto con ese texto"
            />
          )}
          {guardarCodigo}
        </>
      )}

      {b.decision === 'DESCARTAR' && (
        <Textarea
          label="¿Por qué no corresponde?"
          description="No suma en ninguna intervención."
          placeholder="Mínimo 5 caracteres"
          required
          rows={2}
          maxLength={500}
          value={b.motivo}
          onChange={(e) => cambiar({ motivo: e.currentTarget.value })}
        />
      )}

      {b.decision === 'AUTOMATICO' && (
        <Text size="sm" c="dimmed">
          Se borra la decisión y el sistema lo vuelve a asignar con sus reglas.
        </Text>
      )}

      {listo && (
        <Alert
          color={alDia && previa.error ? 'red' : 'marca'}
          variant="light"
          icon={alDia && previa.error ? <IconAlertCircle size={16} /> : undefined}
          title={alDia && !previa.error ? 'Cómo queda' : undefined}
        >
          {!alDia ? (
            <Group gap="xs">
              <Loader size="xs" />
              <Text size="sm">Calculando cómo queda…</Text>
            </Group>
          ) : previa.error ? (
            <Text size="sm" style={ajuste}>
              {mensajeError(previa.error)}
            </Text>
          ) : previa.data ? (
            <Stack gap={2}>
              {/* Asignado, la intervención ya está en el renglón del total */}
              {previa.data.asignacion.estado !== 'ASIGNADO' && <Text size="sm">{textoEstadoRenglon(previa.data.asignacion)}</Text>}
              {previa.data.intervenciones.map((i) => (
                <Text key={i.id} size="sm" fw={600}>
                  {textoCambioTotal(i)}
                </Text>
              ))}
            </Stack>
          ) : null}
        </Alert>
      )}

      <Group justify="flex-end">
        <Button variant="default" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </Button>
        <Button onClick={confirmar} loading={guardando} disabled={!alDia || Boolean(previa.error) || !previa.data}>
          Confirmar
        </Button>
      </Group>
    </Stack>
  );
}

/** CO3, 6.4 (D-048): de qué intervención es un costo recibido, qué tipo de gasto y, si se sabe, qué repuesto. */
export function ModalRevisarCosto({ abierto, renglon, comprobante, onCerrar }: Props) {
  const esCelular = useMediaQuery('(max-width: 48em)');
  return (
    <Modal opened={abierto} onClose={onCerrar} title="Revisar un costo" size="lg" fullScreen={esCelular}>
      <Contenido key={renglon.id} renglon={renglon} comprobante={comprobante} onCerrar={onCerrar} />
    </Modal>
  );
}
