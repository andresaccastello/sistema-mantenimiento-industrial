import type { MouseEvent } from 'react';
import { Link } from 'react-router';
import { Alert, Anchor, Badge, Button, Group, Paper, Stack, Table, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconSend } from '@tabler/icons-react';
import type { RequerimientoItem, SolicitudCompraItem } from '../../api/tipos';
import { formatFechaHora } from '../../lib/formato';
import { nombreCompleto } from '../../lib/personas';
import {
  estadoFactura,
  estadoMaterial,
  rutaRequerimiento,
  textoMaquina,
  textoMasRenglones,
  textoRenglon,
} from '../../lib/requerimientos';
import { textoEnvioSolicitud } from '../../lib/solicitudesCompra';
import { useReenviarSolicitud } from './useReenviarSolicitud';

const ajuste = { overflowWrap: 'anywhere' as const };

interface Props {
  requerimientos: RequerimientoItem[];
  onAbrir: (numero: number) => void;
}

function Numero({ r, onAbrir }: { r: RequerimientoItem; onAbrir: Props['onAbrir'] }) {
  if (r.numero === null) {
    return (
      <Text size="sm" fw={600} c="dimmed">
        Sin requerimiento
      </Text>
    );
  }
  const numero = r.numero;
  return (
    <Anchor
      component={Link}
      to={rutaRequerimiento(numero)}
      size="sm"
      fw={600}
      onClick={(e: MouseEvent) => {
        // Con Ctrl se abre en otra pestaña; si no, se conservan los filtros para el "Volver"
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        onAbrir(numero);
      }}
    >
      N.º {numero}
    </Anchor>
  );
}

function LoPedido({ r }: { r: RequerimientoItem }) {
  const mas = textoMasRenglones(r);
  return (
    <Stack gap={0} style={{ minWidth: 0 }}>
      {r.primeros.map((p, i) => (
        <Text key={i} size="sm" style={ajuste}>
          {textoRenglon(p)}
        </Text>
      ))}
      {mas && (
        <Text size="xs" c="dimmed">
          {mas}
        </Text>
      )}
    </Stack>
  );
}

function DeQue({ r }: { r: RequerimientoItem }) {
  // CO7 (D-054): sin intervención, es para reponer stock
  if (!r.intervencion) return <Text size="sm">Para stock</Text>;
  return (
    <Stack gap={0} style={{ minWidth: 0 }}>
      <Anchor component={Link} to={`/intervenciones/${r.intervencion.id}`} size="sm">
        Intervención N.º {r.intervencion.id}
      </Anchor>
      {r.maquina && (
        <Text size="xs" c="dimmed" style={ajuste}>
          {textoMaquina(r.maquina)}
        </Text>
      )}
    </Stack>
  );
}

function Material({ r }: { r: RequerimientoItem }) {
  const m = estadoMaterial(r.material);
  return (
    <Group gap={6}>
      <Badge color={m.color} variant="light" size="sm" tt="none">
        {m.texto}
      </Badge>
      {r.atrasado && (
        <Badge color="red" variant="light" size="sm" tt="none">
          Atrasado
        </Badge>
      )}
    </Group>
  );
}

function Factura({ r }: { r: RequerimientoItem }) {
  const f = estadoFactura(r);
  if (!f) {
    return (
      <Text size="sm" c="dimmed">
        —
      </Text>
    );
  }
  return (
    <Group gap={6}>
      <Badge color={f.color} variant="light" size="sm" tt="none">
        {f.texto}
      </Badge>
      {f.importe && <Text size="sm">{f.importe}</Text>}
      {f.porRevisar && (
        <Badge color="orange" variant="light" size="sm" tt="none">
          {f.porRevisar}
        </Badge>
      )}
    </Group>
  );
}

/** 1.1: el mail que falló o no salió. */
function AvisoEnvio({ s, reenviando, onReenviar }: { s: SolicitudCompraItem | null; reenviando: boolean; onReenviar: (s: SolicitudCompraItem) => void }) {
  if (!s || s.estado_envio === 'ENVIADO' || s.cancelada) return null;
  const envio = textoEnvioSolicitud(s);
  return (
    <Alert color={s.estado_envio === 'ERROR' ? 'red' : 'yellow'} variant="light" p="xs">
      <Group gap="xs" justify="space-between">
        <Text size="sm">El mail a administración: {envio.texto.charAt(0).toLowerCase() + envio.texto.slice(1)}</Text>
        {s.puede_reenviar && (
          <Button size="xs" variant="default" leftSection={<IconSend size={14} />} loading={reenviando} onClick={() => onReenviar(s)}>
            Reenviar
          </Button>
        )}
      </Group>
    </Alert>
  );
}

/** CO6, 1.1 (D-052): una fila por requerimiento; en el celular, una tarjeta. */
export function ListaRequerimientos({ requerimientos, onAbrir }: Props) {
  // Con el menú al costado, la tabla entra recién desde 62em
  const enTarjetas = useMediaQuery('(max-width: 62em)');
  const { reenviando, mandar } = useReenviarSolicitud();
  const clave = (r: RequerimientoItem) => (r.numero !== null ? `r${r.numero}` : `p${r.pedido_id}`);
  const aviso = (r: RequerimientoItem) => (
    <AvisoEnvio s={r.solicitud} reenviando={reenviando === r.numero} onReenviar={(s) => mandar(s, false)} />
  );
  const quien = (r: RequerimientoItem) => (r.creado_por ? nombreCompleto(r.creado_por) : '—');

  if (enTarjetas) {
    return (
      <Stack gap="sm">
        {requerimientos.map((r) => (
          <Paper key={clave(r)} withBorder p="sm" radius="md">
            <Stack gap={8}>
              <Group justify="space-between" gap="xs" wrap="nowrap" align="flex-start">
                <Numero r={r} onAbrir={onAbrir} />
                <Text size="xs" c="dimmed" ta="right">
                  {formatFechaHora(r.creado_en)}
                </Text>
              </Group>
              <LoPedido r={r} />
              <DeQue r={r} />
              <Text size="xs" c="dimmed">
                Lo pidió {quien(r)}
              </Text>
              <Group gap="xs" wrap="nowrap" align="flex-start">
                <Text size="xs" c="dimmed" w={110} style={{ flexShrink: 0 }}>
                  Material o servicio
                </Text>
                <Material r={r} />
              </Group>
              <Group gap="xs" wrap="nowrap" align="flex-start">
                <Text size="xs" c="dimmed" w={110} style={{ flexShrink: 0 }}>
                  Factura
                </Text>
                <Factura r={r} />
              </Group>
              {aviso(r)}
              {r.numero !== null && (
                <Button variant="default" onClick={() => onAbrir(r.numero!)}>
                  Abrir
                </Button>
              )}
            </Stack>
          </Paper>
        ))}
      </Stack>
    );
  }

  return (
    <Paper withBorder>
      <Table verticalSpacing="sm" layout="fixed">
        <Table.Thead>
          <Table.Tr>
            <Table.Th w={150}>Requerimiento</Table.Th>
            <Table.Th>Para qué</Table.Th>
            <Table.Th>Qué se pidió</Table.Th>
            <Table.Th w={140}>Lo pidió</Table.Th>
            <Table.Th w={190}>Material o servicio</Table.Th>
            <Table.Th w={190}>Factura</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {requerimientos.map((r) => (
            <Table.Tr key={clave(r)}>
              <Table.Td valign="top">
                <Numero r={r} onAbrir={onAbrir} />
                <Text size="xs" c="dimmed">
                  {formatFechaHora(r.creado_en)}
                </Text>
              </Table.Td>
              <Table.Td valign="top">
                <DeQue r={r} />
              </Table.Td>
              <Table.Td valign="top">
                <Stack gap={6}>
                  <LoPedido r={r} />
                  {aviso(r)}
                </Stack>
              </Table.Td>
              <Table.Td valign="top">
                <Text size="sm" style={ajuste}>
                  {quien(r)}
                </Text>
              </Table.Td>
              <Table.Td valign="top">
                <Material r={r} />
              </Table.Td>
              <Table.Td valign="top">
                <Factura r={r} />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Paper>
  );
}
