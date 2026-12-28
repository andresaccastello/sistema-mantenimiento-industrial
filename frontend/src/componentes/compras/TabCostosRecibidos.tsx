import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Group,
  Pagination,
  Paper,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { DatePickerInput, type DateStringValue } from '@mantine/dates';
import { IconAlertCircle, IconAlertTriangle, IconFiles, IconFileUpload, IconReceipt } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type {
  ComprobanteCostoItem,
  ComprobantesCostoRespuesta,
  ImportacionesCostosRespuesta,
  RenglonComprobanteCosto,
  TipoComprobanteCosto,
} from '../../api/tipos';
import { useAuth } from '../../auth/AuthContext';
import { formatFechaHora } from '../../lib/formato';
import {
  FILTROS_COSTOS_POR_DEFECTO,
  type FiltrosCostos,
  TIPOS_COMPROBANTE_COSTO,
  hayFiltrosCostos,
  importacionConErrores,
  paramsComprobantes,
  resumenImportacion,
  textoOrigenImportacion,
  textoTipoComprobante,
} from '../../lib/costosRecibidos';
import { ListaComprobantesCosto } from './ListaComprobantesCosto';
import { ModalArchivosCostos } from './ModalArchivosCostos';
import { ModalRevisarCosto } from './ModalRevisarCosto';
import { ModalSubirCostos } from './ModalSubirCostos';

const POR_PAGINA = 20;
const ajuste = { overflowWrap: 'anywhere' as const };

/** 5.2: el último archivo recibido; con errores, en amarillo y con "Ver detalle". */
function UltimoArchivo({ onVerDetalle }: { onVerDetalle: (id: number) => void }) {
  const { data, isLoading } = useQuery<ImportacionesCostosRespuesta>({
    queryKey: ['costos-recibidos', 'importaciones', { limit: 1, offset: 0 }],
    queryFn: () => clienteApi.get<ImportacionesCostosRespuesta>('/api/costos-recibidos/importaciones', { params: { limit: 1 } }),
  });
  if (isLoading) return <Skeleton height={56} />;
  const ultima = data?.importaciones[0];
  if (!ultima) {
    return (
      <Text size="sm" c="dimmed">
        Todavía no llegó ningún archivo del sistema contable.
      </Text>
    );
  }
  const texto = `Último archivo: ${formatFechaHora(ultima.creado_en)} · ${textoOrigenImportacion(ultima.origen, ultima.remitente)} · ${resumenImportacion(ultima)}`;
  if (importacionConErrores(ultima.estado)) {
    return (
      <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
        <Group justify="space-between" gap="xs" wrap="wrap">
          <Text size="sm" style={ajuste}>
            {texto}
          </Text>
          <Button size="xs" variant="default" onClick={() => onVerDetalle(ultima.id)}>
            Ver detalle
          </Button>
        </Group>
      </Alert>
    );
  }
  return (
    <Text size="sm" c="dimmed" style={ajuste}>
      {texto}
    </Text>
  );
}

/**
 * CO2, 5: la pestaña "Costos recibidos" de Repuestos: lo que llegó del sistema contable.
 * CO3, 6.3 y 6.4 (D-048): a dónde fue cada renglón, y "Revisar" para decidirlo.
 */
export function TabCostosRecibidos() {
  const { tienePermiso } = useAuth();
  const puedeSubir = tienePermiso('CONFIGURACION_GESTIONAR');
  // El API pide los dos; ver la pestaña ya pide REPUESTOS_GESTIONAR
  const puedeRevisar = tienePermiso('COSTOS_REGISTRAR') && tienePermiso('REPUESTOS_GESTIONAR');
  // Desde "Ver los costos por revisar" de una intervención
  const [url] = useSearchParams();
  const [filtros, setFiltros] = useState<FiltrosCostos>(() => ({
    ...FILTROS_COSTOS_POR_DEFECTO,
    intervencion: url.get('intervencion') ?? '',
    soloPorRevisar: url.get('por_revisar') === '1',
  }));
  // Al cerrar queda el renglón: si no, el diálogo se vacía mientras se va
  const [revisando, setRevisando] = useState<{ r: RenglonComprobanteCosto; c: ComprobanteCostoItem } | null>(null);
  const [revisarAbierto, setRevisarAbierto] = useState(false);
  const [pagina, setPagina] = useState(1);

  const abrirRevisar = (r: RenglonComprobanteCosto, c: ComprobanteCostoItem) => {
    setRevisando({ r, c });
    setRevisarAbierto(true);
  };

  const [subirAbierto, setSubirAbierto] = useState(false);
  const [archivos, setArchivos] = useState<{ abierto: boolean; detalle: number | null }>({ abierto: false, detalle: null });

  const cambiar = (parcial: Partial<FiltrosCostos>) => {
    setFiltros((f) => ({ ...f, ...parcial }));
    setPagina(1);
  };

  const params = paramsComprobantes(filtros, pagina, POR_PAGINA);
  const { data, isLoading, error } = useQuery<ComprobantesCostoRespuesta>({
    queryKey: ['costos-recibidos', 'comprobantes', params],
    queryFn: () => clienteApi.get<ComprobantesCostoRespuesta>('/api/costos-recibidos/comprobantes', { params }),
  });
  const totalPaginas = Math.max(1, Math.ceil((data?.total ?? 0) / POR_PAGINA));

  return (
    <Stack gap="md">
      <UltimoArchivo onVerDetalle={(id) => setArchivos({ abierto: true, detalle: id })} />

      <Group justify="flex-end" gap="xs">
        <Button variant="default" leftSection={<IconFiles size={16} />} onClick={() => setArchivos({ abierto: true, detalle: null })}>
          Archivos
        </Button>
        {puedeSubir && (
          <Button leftSection={<IconFileUpload size={16} />} onClick={() => setSubirAbierto(true)}>
            Subir archivo
          </Button>
        )}
      </Group>

      <Switch
        label="Por revisar"
        checked={filtros.soloPorRevisar === true}
        onChange={(e) => cambiar({ soloPorRevisar: e.currentTarget.checked })}
      />
      <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }} spacing="sm">
        <DatePickerInput
          label="Desde"
          placeholder="Cualquier fecha"
          valueFormat="DD/MM/YYYY"
          clearable
          value={filtros.desde}
          onChange={(v: DateStringValue | null) => cambiar({ desde: v })}
        />
        <DatePickerInput
          label="Hasta"
          placeholder="Cualquier fecha"
          valueFormat="DD/MM/YYYY"
          clearable
          value={filtros.hasta}
          onChange={(v: DateStringValue | null) => cambiar({ hasta: v })}
        />
        <Select
          label="Tipo"
          placeholder="Todos"
          clearable
          data={TIPOS_COMPROBANTE_COSTO.map((t) => ({ value: t, label: textoTipoComprobante(t) }))}
          value={filtros.tipo}
          onChange={(v) => cambiar({ tipo: (v as TipoComprobanteCosto | null) ?? null })}
        />
        <TextInput
          label="Intervención"
          placeholder="N.º"
          inputMode="numeric"
          value={filtros.intervencion}
          onChange={(e) => cambiar({ intervencion: e.currentTarget.value })}
        />
      </SimpleGrid>
      <Group justify="space-between" gap="xs">
        <Switch
          label="Solo sin intervención"
          checked={filtros.soloSinIntervencion}
          onChange={(e) => cambiar({ soloSinIntervencion: e.currentTarget.checked })}
        />
        {hayFiltrosCostos(filtros) && (
          <Button variant="subtle" size="xs" onClick={() => cambiar({ ...FILTROS_COSTOS_POR_DEFECTO, soloPorRevisar: false })}>
            Sacar los filtros
          </Button>
        )}
      </Group>

      {isLoading ? (
        <Stack gap="xs">
          <Skeleton height={40} />
          <Skeleton height={40} />
          <Skeleton height={40} />
        </Stack>
      ) : error || !data ? (
        <Alert color="red" icon={<IconAlertCircle size={16} />}>
          No se pudieron cargar los costos recibidos.
        </Alert>
      ) : data.comprobantes.length === 0 ? (
        <Paper p="xl" withBorder style={{ textAlign: 'center' }}>
          <IconReceipt size={48} color="gray" style={{ marginBottom: 12, opacity: 0.5 }} />
          <Text size="md" c="dimmed">
            {hayFiltrosCostos(filtros) ? 'No hay comprobantes con esos filtros.' : 'Todavía no hay costos recibidos.'}
          </Text>
        </Paper>
      ) : (
        <>
          <ListaComprobantesCosto
            key={String(filtros.soloPorRevisar)}
            comprobantes={data.comprobantes}
            abiertosAlEmpezar={filtros.soloPorRevisar}
            onRevisar={puedeRevisar ? abrirRevisar : undefined}
          />
          <Group justify="space-between" gap="xs">
            <Text size="sm" c="dimmed">
              {data.total} {data.total === 1 ? 'comprobante' : 'comprobantes'} · importes en pesos, sin IVA
            </Text>
            {totalPaginas > 1 && <Pagination total={totalPaginas} value={pagina} onChange={setPagina} size="sm" />}
          </Group>
        </>
      )}

      {puedeSubir && <ModalSubirCostos abierto={subirAbierto} onCerrar={() => setSubirAbierto(false)} />}
      {revisando && (
        <ModalRevisarCosto abierto={revisarAbierto} renglon={revisando.r} comprobante={revisando.c} onCerrar={() => setRevisarAbierto(false)} />
      )}
      <ModalArchivosCostos
        abierto={archivos.abierto}
        detalleInicial={archivos.detalle}
        onCerrar={() => setArchivos({ abierto: false, detalle: null })}
      />
    </Stack>
  );
}
