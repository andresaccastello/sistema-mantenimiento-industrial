import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Box, Button, Card, Center, Group, Modal, Stack, Text, Title } from '@mantine/core';
import { IconCircleCheck } from '@tabler/icons-react';
import type { IntervencionCreada } from '../../api/tipos';
import { EstadoBadge } from '../EstadoBadge';
import { SubidaFotosReporte } from '../fotos/SubidaFotosReporte';

interface Props {
  reporteCreado: IntervencionCreada;
  /** La máquina como se eligió en el formulario, o el nombre que devolvió la API. */
  etiquetaMaquina: string;
  /** Con el modo simple, el operario vuelve a sus reportes; si no, al inicio. */
  modoSimple: boolean;
  onReportarOtra: () => void;
  /** FT1, 4.2: las fotos elegidas, que suben acá, con el reporte ya guardado. */
  fotos?: File[];
}

/** La confirmación después de reportar una falla. */
export function ConfirmacionReporte({ reporteCreado, etiquetaMaquina, modoSimple, onReportarOtra, fotos = [] }: Props) {
  const navigate = useNavigate();
  const maqResp = reporteCreado.maquina;
  const [subiendo, setSubiendo] = useState(false);
  // Irse con fotos subiendo: primero se avisa (4.2)
  const [salida, setSalida] = useState<(() => void) | null>(null);
  const salir = (accion: () => void) => (subiendo ? setSalida(() => accion) : accion());

  return (
    <Center py="xl">
      <Card
        withBorder
        radius="md"
        p="xl"
        maw={560}
        w="100%"
        style={{ textAlign: 'center' }}
      >
        <Stack align="center" gap="md">
          <Box c="var(--sm-exito)">
            <IconCircleCheck size={64} stroke={1.5} />
          </Box>

          <Title order={2} size="h3" c="var(--sm-titulo)">
            Reporte N.º {reporteCreado.id} registrado
          </Title>

          <Text size="lg" fw={500} c="var(--sm-texto)">
            {etiquetaMaquina}
          </Text>

          <Group gap="xs" justify="center">
            <Text size="sm" c="var(--sm-tenue)">
              Estado de la máquina:
            </Text>
            <EstadoBadge entidad="maquina" estado={maqResp.estado_actual} size="md" />
          </Group>

          {fotos.length > 0 && (
            <SubidaFotosReporte intervencionId={reporteCreado.id} fotos={fotos} onEnCurso={setSubiendo} />
          )}

          <Stack gap="sm" w="100%" mt="lg">
            <Button
              size="lg"
              color="marca"
              onClick={() => salir(() => navigate(`/intervenciones/${reporteCreado.id}`))}
            >
              Ver el reporte
            </Button>

            <Button
              size="lg"
              variant="light"
              color="marca"
              onClick={() => salir(onReportarOtra)}
            >
              Reportar otra falla
            </Button>

            <Button
              size="lg"
              variant="subtle"
              color="gray"
              onClick={() => salir(() => navigate(modoSimple ? '/mis-reportes' : '/'))}
            >
              {modoSimple ? 'Ver mis reportes' : 'Ir al inicio'}
            </Button>
          </Stack>
        </Stack>
      </Card>

      <Modal opened={salida !== null} onClose={() => setSalida(null)} title="Hay fotos subiendo" centered>
        <Stack gap="md">
          <Text size="sm">El reporte ya quedó guardado. Si salís ahora, las fotos que faltan no se suben.</Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => setSalida(null)}>
              Esperar
            </Button>
            <Button
              color="red"
              onClick={() => {
                const accion = salida;
                setSalida(null);
                accion?.();
              }}
            >
              Salir igual
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Center>
  );
}
