import { Badge, Group, List, Paper, ScrollArea, Stack, Text } from '@mantine/core';
import type { ResultadoImportacionCostos as Resultado } from '../../api/tipos';
import { formatMoneda } from '../../lib/formato';
import { infoEstadoImportacion, resumenImportacion, textoReparto } from '../../lib/costosRecibidos';

type Props = {
  resultado: Pick<
    Resultado,
    'estado' | 'nuevos' | 'repetidos' | 'distintos' | 'con_error' | 'renglones' | 'sin_intervencion' | 'asignados' | 'por_revisar' | 'al_stock' | 'total' | 'errores' | 'advertencias'
  >;
  /** En la vista previa se dice lo que "va a entrar"; en un archivo ya importado, lo que entró. */
  previa?: boolean;
};

const ajuste = { overflowWrap: 'anywhere' as const };

function Mensajes({ titulo, color, mensajes }: { titulo: string; color: string; mensajes: string[] }) {
  if (mensajes.length === 0) return null;
  return (
    <Paper withBorder p="sm" style={{ borderColor: `var(--mantine-color-${color}-outline)` }}>
      <Text size="sm" fw={600} mb={4} style={{ color: `var(--mantine-color-${color}-light-color)` }}>
        {titulo} ({mensajes.length})
      </Text>
      <ScrollArea.Autosize mah={220} type="auto">
        <List size="sm" spacing={2}>
          {mensajes.map((m, i) => (
            <List.Item key={i} style={ajuste}>
              {m}
            </List.Item>
          ))}
        </List>
      </ScrollArea.Autosize>
    </Paper>
  );
}

/** CO2, 4.3, 5.5 y 5.6: lo que entra (o entró), lo repetido, los errores y las advertencias. */
export function ResultadoImportacionCostos({ resultado: r, previa = false }: Props) {
  const estado = infoEstadoImportacion(r.estado, previa);
  const reparto = textoReparto(r);
  return (
    <Stack gap="sm">
      <Group gap="xs" wrap="wrap">
        <Badge color={estado.color} variant="light">
          {estado.etiqueta}
        </Badge>
        <Text size="sm" style={ajuste}>
          {resumenImportacion(r)}
        </Text>
      </Group>
      {r.nuevos > 0 && (
        <Text size="sm" style={ajuste}>
          {previa ? 'Van a entrar' : 'Entraron'} {r.renglones} {r.renglones === 1 ? 'renglón' : 'renglones'}, por{' '}
          <b>{formatMoneda(r.total)}</b> sin IVA.
          {r.sin_intervencion > 0 && ` ${r.sin_intervencion} sin intervención.`}
          {/* CO3 (D-048): a dónde va cada renglón */}
          {reparto && ` Van ${reparto}.`}
        </Text>
      )}
      <Mensajes titulo="Errores" color="red" mensajes={r.errores} />
      <Mensajes titulo="Advertencias" color="yellow" mensajes={r.advertencias} />
    </Stack>
  );
}
