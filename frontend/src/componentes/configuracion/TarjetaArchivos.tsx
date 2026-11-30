import { useQuery } from '@tanstack/react-query';
import { Card, Progress, Skeleton, Stack, Text, Title } from '@mantine/core';
import { clienteApi } from '../../api/cliente';
import type { UsoAlmacenamiento } from '../../api/tipos';
import { formatearTamano, porcentajeUso } from '../../lib/archivos';
import { mensajeError } from '../../lib/errores';

/** Con más de esto usado, la barra pasa a color de peligro. */
const UMBRAL_AVISO = 90;

/** MQ2, 4: cuánto ocupan los archivos subidos, contra los 10 GB gratis de R2. */
export function TarjetaArchivos() {
  const { data, isPending, error } = useQuery<UsoAlmacenamiento>({
    queryKey: ['configuracion', 'almacenamiento'],
    queryFn: () => clienteApi.get<UsoAlmacenamiento>('/api/configuracion/almacenamiento'),
  });

  const porcentaje = data ? porcentajeUso(data.bytes, data.limite_gratis_bytes) : 0;

  return (
    <Card withBorder radius="md" padding="lg">
      <Stack gap="sm">
        <Title order={3}>Archivos</Title>
        {isPending ? (
          <Skeleton height={36} />
        ) : error || !data ? (
          <Text size="sm" c="var(--sm-peligro)">
            {mensajeError(error)}
          </Text>
        ) : !data.habilitado ? (
          <Text size="sm" c="var(--sm-tenue)">
            La subida de archivos no está configurada
          </Text>
        ) : (
          <Stack gap={6}>
            <Text size="sm" c="var(--sm-texto)">
              Usados {formatearTamano(data.bytes)} de {formatearTamano(data.limite_gratis_bytes)} gratis
            </Text>
            <Progress
              value={porcentaje}
              color={porcentaje > UMBRAL_AVISO ? 'var(--sm-peligro)' : 'var(--sm-info)'}
              aria-label="Espacio usado"
            />
            <Text size="xs" c="var(--sm-tenue)">
              {data.archivos === 1 ? '1 archivo' : `${data.archivos.toLocaleString('es-AR')} archivos`}
            </Text>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
