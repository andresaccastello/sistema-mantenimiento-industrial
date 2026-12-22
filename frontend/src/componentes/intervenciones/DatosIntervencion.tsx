import { Link } from 'react-router';
import { Anchor, Card, Group, Stack, Text } from '@mantine/core';
import type { IntervencionDetalle } from '../../api/tipos';
import { etiquetaMaquina } from '../../lib/maquinas';
import { formatFechaHora } from '../../lib/formato';
import { nombreCompleto, textoAutor } from '../../lib/personas';
import { EstadoBadge } from '../EstadoBadge';
import { FichaProveedor } from '../repuestos/FichaProveedor';
import { hayParticipantes, textoInternos } from '../../lib/participantes';
import { textoFallaYCarga } from '../../lib/horaFalla';

/**
 * La columna lateral del detalle: los datos de la intervención y su máquina.
 * `onCorregirHoraFalla`: si viene, el botón para corregir la hora de la falla (HF1, 4.2).
 */
export function DatosIntervencion({
  reporte,
  onCorregirHoraFalla,
}: {
  reporte: IntervencionDetalle;
  onCorregirHoraFalla?: () => void;
}) {
  const esPreventivo = reporte.tipo === 'PREVENTIVO';
  const fallaYCarga = textoFallaYCarga(reporte.fecha_falla, reporte.fecha_creacion);
  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="xs">
        <Text fw={700} size="sm" tt="uppercase" c="var(--sm-tenue)">Datos</Text>
        <Group justify="space-between" align="flex-start">
          <Text size="sm" c="dimmed">Máquina</Text>
          <Text
            component={Link}
            to={`/maquinas/${reporte.maquina.id}`}
            size="sm"
            fw={600}
            c="blue"
            ta="right"
            style={{ textDecoration: 'none' }}
          >
            {etiquetaMaquina(reporte.maquina)}
          </Text>
        </Group>
        <Group justify="space-between" align="flex-start">
          <Text size="sm" c="dimmed">Sector</Text>
          <Text size="sm">{reporte.maquina.sector.nombre}</Text>
        </Group>
        <Group justify="space-between" align="flex-start">
          <Text size="sm" c="dimmed">Estado de la máquina</Text>
          <EstadoBadge entidad="maquina" estado={reporte.maquina.estado} />
        </Group>
        <Group justify="space-between" align="flex-start">
          <Text size="sm" c="dimmed">{esPreventivo ? 'Generada por' : 'Reportada por'}</Text>
          <Text size="sm">{textoAutor(reporte.creado_por)}</Text>
        </Group>
        <Group justify="space-between" align="flex-start">
          <Text size="sm" c="dimmed">{esPreventivo ? 'Generada' : 'Reportada'}</Text>
          <Text size="sm">{formatFechaHora(reporte.fecha_creacion)}</Text>
        </Group>
        {/* HF1, 4.2: una falla cargada después muestra las dos horas */}
        {fallaYCarga && (
          <Text size="sm" c="var(--sm-texto)" ta="right">{fallaYCarga}</Text>
        )}
        {onCorregirHoraFalla && (
          <Group justify="flex-end">
            <Anchor component="button" type="button" size="sm" onClick={onCorregirHoraFalla}>
              Corregir hora de la falla
            </Anchor>
          </Group>
        )}
        <Group justify="space-between" align="flex-start">
          <Text size="sm" c="dimmed">Responsable</Text>
          <Text size="sm">{reporte.responsable ? nombreCompleto(reporte.responsable) : 'Sin asignar'}</Text>
        </Group>
        <Group justify="space-between" align="flex-start">
          <Text size="sm" c="dimmed">Inicio del trabajo</Text>
          <Text size="sm">{reporte.fecha_inicio ? formatFechaHora(reporte.fecha_inicio) : '—'}</Text>
        </Group>
        {reporte.fecha_finalizacion && (
          <Group justify="space-between" align="flex-start">
            <Text size="sm" c="dimmed">Finalización</Text>
            <Text size="sm">{formatFechaHora(reporte.fecha_finalizacion)}</Text>
          </Group>
        )}
        {/* MQ1, 4.2: quién participó; los externos abren la ficha del proveedor */}
        {hayParticipantes(reporte.participantes) && (
          <Text size="sm" c="var(--sm-texto)" style={{ overflowWrap: 'anywhere' }}>
            <Text component="span" size="sm" c="dimmed">Participaron: </Text>
            {textoInternos(reporte.participantes)}
            {reporte.participantes.internos.length > 0 && reporte.participantes.externos.length > 0 && ' · '}
            {reporte.participantes.externos.map((p, i) => (
              <span key={p.id}>
                {i > 0 && ', '}
                <FichaProveedor proveedor={p} />
              </span>
            ))}
          </Text>
        )}
      </Stack>
    </Card>
  );
}
