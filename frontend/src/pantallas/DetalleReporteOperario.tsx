import React, { useState } from 'react';
import {
  Stack,
  Group,
  Card,
  Text,
  Badge,
  Button,
  Box,
  Title,
  Timeline,
  Loader,
  Center,
  Anchor,
} from '@mantine/core';
import {
  IconArrowLeft,
  IconEdit,
} from '@tabler/icons-react';
import { useParams, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { clienteApi } from '../api/cliente';
import { EstadoBadge } from '../componentes/EstadoBadge';
import { PantallaVacia } from '../componentes/PantallaVacia';
import { ModalEditarReporte } from '../componentes/ModalEditarReporte';
import { etiquetaMaquina } from '../lib/maquinas';
import { formatFechaHora, formatHace, formatDuracion, parsearId } from '../lib/formato';
import { nombreCompleto } from '../lib/personas';
import { itemHistorial } from '../lib/intervenciones';
import { obtenerInfoEstado } from '../lib/estados';
import { mensajeError, ApiError } from '../lib/errores';
import type { IntervencionDetalle } from '../api/tipos';
import { BloqueFotos } from '../componentes/fotos/BloqueFotos';

export function DetalleReporteOperario() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const idValido = parsearId(id);

  // Estado para el modal de edición
  const [modalEditarAbierto, setModalEditarAbierto] = useState(false);

  // Consulta del detalle de la intervención
  const {
    data: reporte,
    isLoading,
    error,
  } = useQuery<IntervencionDetalle, ApiError>({
    queryKey: ['intervencion', idValido],
    queryFn: () => clienteApi.get<IntervencionDetalle>(`/api/intervenciones/${idValido}`),
    enabled: idValido !== null,
    refetchInterval: 60000,
    retry: false,
  });

  // Manejo de carga
  if (isLoading) {
    return (
      <Center py="xl">
        <Loader color="marca" />
      </Center>
    );
  }

  // Manejo de no encontrado o error 404 (o ID inválido)
  if (idValido === null || error || !reporte) {
    const es404 =
      idValido === null ||
      error?.status === 404 ||
      error?.codigo === 'INTERVENCION_NO_ENCONTRADA';

    return (
      <PantallaVacia
        titulo={es404 ? 'No encontramos este reporte.' : 'Error al cargar reporte'}
        mensaje={
          es404
            ? 'Puede que no exista o que no tengas permiso para verlo.'
            : mensajeError(error)
        }
        accion={
          <Button
            variant="default"
            size="md"
            onClick={() => navigate('/mis-reportes')}
          >
            Volver a Mis reportes
          </Button>
        }
      />
    );
  }

  // Lógica de visualización de datos
  const puedeEditar = reporte.acciones_disponibles?.includes('EDITAR');

  // ¿Detuvo la máquina?
  const tienePeriodos =
    reporte.periodos_detencion && reporte.periodos_detencion.length > 0;
  const sigueDetenida =
    tienePeriodos && reporte.periodos_detencion.some((p) => p.esta_abierto);
  const textoDetencion = !tienePeriodos
    ? 'No'
    : sigueDetenida
    ? 'Sí (sigue detenida)'
    : 'Sí';

  return (
    <Stack gap="lg" maw={800}>
      {/* Navegación y encabezado */}
      <Stack gap="xs">
        <Anchor
          component="button"
          type="button"
          onClick={() => navigate('/mis-reportes')}
          size="sm"
          c="var(--sm-tenue)"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
        >
          <IconArrowLeft size={16} />
          Mis reportes
        </Anchor>

        <Group justify="space-between" align="center" wrap="wrap">
          <Title order={2} size="h2" c="var(--sm-titulo)">
            Reporte N.º {reporte.id}
          </Title>
          <EstadoBadge entidad="intervencion" estado={reporte.estado} size="lg" />
        </Group>
      </Stack>

      {/* Botón editar si está disponible */}
      {puedeEditar && (
        <Group justify="flex-start">
          <Button
            size="md"
            variant="light"
            color="marca"
            leftSection={<IconEdit size={18} />}
            onClick={() => setModalEditarAbierto(true)}
          >
            Editar
          </Button>
        </Group>
      )}

      {/* Tarjeta Máquina */}
      <Card withBorder radius="md" p="md">
        <Stack gap="xs">
          <Text size="xs" fw={700} tt="uppercase" c="var(--sm-tenue)">
            Máquina
          </Text>
          <Group justify="space-between" align="flex-start" wrap="wrap">
            <Box>
              <Text fw={600} size="md" c="var(--sm-titulo)">
                {etiquetaMaquina(reporte.maquina)}
              </Text>
              <Text size="sm" c="var(--sm-tenue)">
                Sector: {reporte.maquina.sector.nombre}
              </Text>
            </Box>
            <Group gap="xs" align="center">
              <Text size="xs" c="var(--sm-tenue)">
                Estado de la máquina:
              </Text>
              <EstadoBadge
                entidad="maquina"
                estado={reporte.maquina.estado}
                size="sm"
              />
            </Group>
          </Group>
        </Stack>
      </Card>

      {/* Tarjeta Seguimiento */}
      <Card withBorder radius="md" p="md">
        <Stack gap="md">
          <Text size="xs" fw={700} tt="uppercase" c="var(--sm-tenue)">
            Seguimiento
          </Text>

          <Stack gap="xs">
            <Group justify="space-between" wrap="nowrap">
              <Text size="sm" c="var(--sm-tenue)">
                Reportado
              </Text>
              <Text size="sm" fw={500} c="var(--sm-texto-fuerte)" style={{ textAlign: 'right' }}>
                {formatFechaHora(reporte.fecha_creacion)} ({formatHace(reporte.fecha_creacion)})
              </Text>
            </Group>

            <Group justify="space-between" wrap="nowrap">
              <Text size="sm" c="var(--sm-tenue)">
                Reportado por
              </Text>
              <Text size="sm" fw={500} c="var(--sm-texto-fuerte)" style={{ textAlign: 'right' }}>
                {nombreCompleto(reporte.creado_por)}
              </Text>
            </Group>

            <Group justify="space-between" wrap="nowrap">
              <Text size="sm" c="var(--sm-tenue)">
                Responsable
              </Text>
              <Text size="sm" fw={500} c="var(--sm-texto-fuerte)" style={{ textAlign: 'right' }}>
                {nombreCompleto(reporte.responsable) || 'Sin asignar todavía'}
              </Text>
            </Group>

            <Group justify="space-between" wrap="nowrap">
              <Text size="sm" c="var(--sm-tenue)">
                Espera
              </Text>
              <Group gap={6} justify="flex-end">
                <Text size="sm" fw={500} c="var(--sm-texto-fuerte)">
                  {formatDuracion(reporte.tiempos.espera_minutos)}
                </Text>
                {reporte.tiempos.espera_en_curso && (
                  <Badge size="xs" color="blue" variant="light">
                    en curso
                  </Badge>
                )}
              </Group>
            </Group>

            <Group justify="space-between" wrap="nowrap">
              <Text size="sm" c="var(--sm-tenue)">
                ¿Detuvo la máquina?
              </Text>
              <Text size="sm" fw={500} c={sigueDetenida ? 'red' : 'var(--sm-texto-fuerte)'} style={{ textAlign: 'right' }}>
                {textoDetencion}
              </Text>
            </Group>

            {reporte.fecha_finalizacion && (
              <Group justify="space-between" wrap="nowrap">
                <Text size="sm" c="var(--sm-tenue)">
                  Finalizado
                </Text>
                <Text size="sm" fw={500} c="var(--sm-texto-fuerte)" style={{ textAlign: 'right' }}>
                  {formatFechaHora(reporte.fecha_finalizacion)}
                </Text>
              </Group>
            )}
          </Stack>
        </Stack>
      </Card>

      {/* Tarjeta Descripción */}
      <Card withBorder radius="md" p="md">
        <Stack gap="md">
          <Text size="xs" fw={700} tt="uppercase" c="var(--sm-tenue)">
            Descripción
          </Text>

          <Text size="sm" c="var(--sm-texto-fuerte)" style={{ whiteSpace: 'pre-wrap' }}>
            {reporte.descripcion}
          </Text>

          {reporte.observaciones && (
            <Box mt="xs" pt="xs" style={{ borderTop: '1px solid var(--sm-separador)' }}>
              <Text size="xs" fw={600} c="var(--sm-tenue)" mb={4}>
                Observaciones:
              </Text>
              <Text size="sm" c="var(--sm-texto-medio)" style={{ whiteSpace: 'pre-wrap' }}>
                {reporte.observaciones}
              </Text>
            </Box>
          )}

          {reporte.trabajo_realizado && (
            <Box mt="xs" pt="xs" style={{ borderTop: '1px solid var(--sm-separador)' }}>
              <Text size="xs" fw={600} c="var(--mantine-color-marca-6)" mb={4}>
                Trabajo realizado:
              </Text>
              <Text size="sm" c="var(--sm-texto-fuerte)" style={{ whiteSpace: 'pre-wrap' }}>
                {reporte.trabajo_realizado}
              </Text>
            </Box>
          )}
        </Stack>
      </Card>

      {/* FT1: fotos */}
      <BloqueFotos intervencionId={reporte.id} />

      {/* Tarjeta Historial */}
      <Card withBorder radius="md" p="md">
        <Stack gap="md">
          <Text size="xs" fw={700} tt="uppercase" c="var(--sm-tenue)">
            Historial
          </Text>

          {reporte.historial_estados && reporte.historial_estados.length > 0 ? (
            <Timeline
              active={reporte.historial_estados.length - 1}
              bulletSize={18}
              lineWidth={2}
            >
              {reporte.historial_estados.map((h, i) => {
                const info = itemHistorial(h);
                const infoEstado = obtenerInfoEstado('intervencion', info.estado);
                return (
                  <Timeline.Item
                    key={h.id || i}
                    title={info.titulo}
                    color={infoEstado.color}
                  >
                    <Text size="xs" c="var(--sm-tenue)" mt={2}>
                      {formatFechaHora(info.fecha)} · por {nombreCompleto(h.cambiado_por)}
                    </Text>
                    {h.observacion && (
                      <Text
                        size="sm"
                        c="var(--sm-tenue)"
                        mt={4}
                        style={{ fontStyle: 'italic' }}
                      >
                        {h.observacion}
                      </Text>
                    )}
                  </Timeline.Item>
                );
              })}
            </Timeline>
          ) : (
            <Text size="sm" c="var(--sm-tenue)">
              Sin movimientos registrados
            </Text>
          )}
        </Stack>
      </Card>

      {/* Modal de edición */}
      {reporte && idValido !== null && (
        <ModalEditarReporte
          abierto={modalEditarAbierto}
          onCerrar={() => setModalEditarAbierto(false)}
          intervencionId={idValido}
          estadoEsperado={reporte.estado}
          descripcionInicial={reporte.descripcion}
          observacionesIniciales={reporte.observaciones}
        />
      )}
    </Stack>
  );
}
export default DetalleReporteOperario;
