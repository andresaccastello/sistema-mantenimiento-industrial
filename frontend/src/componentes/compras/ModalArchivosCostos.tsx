import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Button, Group, Modal, Pagination, Paper, Skeleton, Stack, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconAlertCircle, IconArrowLeft } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { ImportacionCostosDetalle, ImportacionesCostosRespuesta } from '../../api/tipos';
import { formatFechaHora } from '../../lib/formato';
import { infoEstadoImportacion, resumenImportacion, textoOrigenImportacion } from '../../lib/costosRecibidos';
import { ResultadoImportacionCostos } from './ResultadoImportacionCostos';

type Props = {
  abierto: boolean;
  onCerrar: () => void;
  /** Si viene, abre directo el detalle de ese archivo ("Ver detalle"). */
  detalleInicial: number | null;
};

const POR_PAGINA = 10;
const ajuste = { overflowWrap: 'anywhere' as const };

function DetalleArchivo({ id, onVolver }: { id: number; onVolver: () => void }) {
  const { data, isLoading, error } = useQuery<ImportacionCostosDetalle>({
    queryKey: ['costos-recibidos', 'importacion', id],
    queryFn: () => clienteApi.get<ImportacionCostosDetalle>(`/api/costos-recibidos/importaciones/${id}`),
  });
  return (
    <Stack gap="md">
      <Group>
        <Button variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} onClick={onVolver}>
          Todos los archivos
        </Button>
      </Group>
      {isLoading ? (
        <Skeleton height={120} />
      ) : error || !data ? (
        <Alert color="red" icon={<IconAlertCircle size={16} />}>
          No se pudo cargar el archivo.
        </Alert>
      ) : (
        <>
          <Stack gap={2}>
            <Text fw={600} style={ajuste}>
              {data.nombre_archivo}
            </Text>
            <Text size="sm" c="dimmed" style={ajuste}>
              {formatFechaHora(data.creado_en)} · {textoOrigenImportacion(data.origen, data.remitente)}
              {data.creado_por ? ` · ${data.creado_por.nombre} ${data.creado_por.apellido}` : ''}
            </Text>
          </Stack>
          <ResultadoImportacionCostos resultado={data} />
        </>
      )}
    </Stack>
  );
}

/** CO2, 5.6: los archivos recibidos, con su resultado y su detalle. */
export function ModalArchivosCostos({ abierto, onCerrar, detalleInicial }: Props) {
  const esCelular = useMediaQuery('(max-width: 48em)');
  const [pagina, setPagina] = useState(1);
  const [detalle, setDetalle] = useState<number | null>(detalleInicial);

  useEffect(() => {
    if (abierto) setDetalle(detalleInicial);
  }, [abierto, detalleInicial]);

  const { data, isLoading, error } = useQuery<ImportacionesCostosRespuesta>({
    queryKey: ['costos-recibidos', 'importaciones', { limit: POR_PAGINA, offset: (pagina - 1) * POR_PAGINA }],
    queryFn: () =>
      clienteApi.get<ImportacionesCostosRespuesta>('/api/costos-recibidos/importaciones', {
        params: { limit: POR_PAGINA, offset: (pagina - 1) * POR_PAGINA },
      }),
    enabled: abierto && detalle === null,
  });
  const totalPaginas = Math.max(1, Math.ceil((data?.total ?? 0) / POR_PAGINA));

  return (
    <Modal opened={abierto} onClose={onCerrar} title="Archivos recibidos" size="lg" fullScreen={esCelular}>
      {detalle !== null ? (
        <DetalleArchivo id={detalle} onVolver={() => setDetalle(null)} />
      ) : isLoading ? (
        <Stack gap="xs">
          <Skeleton height={60} />
          <Skeleton height={60} />
        </Stack>
      ) : error || !data ? (
        <Alert color="red" icon={<IconAlertCircle size={16} />}>
          No se pudieron cargar los archivos.
        </Alert>
      ) : data.importaciones.length === 0 ? (
        <Text size="sm" c="dimmed">
          Todavía no llegó ningún archivo del sistema contable.
        </Text>
      ) : (
        <Stack gap="xs">
          {data.importaciones.map((i) => {
            const estado = infoEstadoImportacion(i.estado);
            return (
              <Paper key={i.id} withBorder p="sm">
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Text size="sm" fw={600} style={ajuste}>
                      {i.nombre_archivo}
                    </Text>
                    <Text size="xs" c="dimmed" style={ajuste}>
                      {formatFechaHora(i.creado_en)} · {textoOrigenImportacion(i.origen, i.remitente)}
                    </Text>
                    <Text size="sm" style={ajuste}>
                      {resumenImportacion(i)}
                    </Text>
                  </Stack>
                  <Stack gap={6} align="flex-end" style={{ flexShrink: 0 }}>
                    <Badge color={estado.color} variant="light">
                      {estado.etiqueta}
                    </Badge>
                    <Button size="xs" variant="light" onClick={() => setDetalle(i.id)}>
                      Ver detalle
                    </Button>
                  </Stack>
                </Group>
              </Paper>
            );
          })}
          {totalPaginas > 1 && (
            <Group justify="center" mt="xs">
              <Pagination total={totalPaginas} value={pagina} onChange={setPagina} size="sm" />
            </Group>
          )}
        </Stack>
      )}
    </Modal>
  );
}
