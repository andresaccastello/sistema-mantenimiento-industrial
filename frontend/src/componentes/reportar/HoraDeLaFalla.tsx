import { Anchor, Group, Stack } from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { fechaLocalTexto } from '../../lib/fechas';
import { minimoHoraFalla } from '../../lib/horaFalla';

export interface HoraDeLaFallaProps {
  /** null: cerrado, se usa la hora de carga. Texto local YYYY-MM-DD HH:mm:ss: la hora elegida. */
  valor: string | null;
  onChange: (valor: string | null) => void;
  error?: string;
  disabled?: boolean;
}

/**
 * HF1, 4.1: "¿Se rompió antes? Cambiar hora", cerrado por defecto. Abierto, la fecha y hora de la falla,
 * con la hora actual precargada y el rango de los últimos 7 días.
 */
export function HoraDeLaFalla({ valor, onChange, error, disabled = false }: HoraDeLaFallaProps) {
  if (valor === null) {
    return (
      <Group>
        <Anchor
          component="button"
          type="button"
          size="sm"
          onClick={() => onChange(fechaLocalTexto(new Date()))}
          disabled={disabled}
        >
          ¿Se rompió antes? Cambiar hora
        </Anchor>
      </Group>
    );
  }

  const ahora = new Date();
  return (
    <Stack gap={4}>
      <DateTimePicker
        label="¿Cuándo se rompió?"
        valueFormat="DD/MM/YYYY HH:mm"
        placeholder="DD/MM/YYYY HH:mm"
        value={valor}
        onChange={(val: unknown) => {
          const texto = typeof val === 'string' ? val : val instanceof Date ? fechaLocalTexto(val) : '';
          onChange(texto);
        }}
        minDate={fechaLocalTexto(minimoHoraFalla(null, ahora))}
        maxDate={fechaLocalTexto(ahora)}
        error={error}
        disabled={disabled}
      />
      <Group>
        <Anchor component="button" type="button" size="sm" onClick={() => onChange(null)} disabled={disabled}>
          Usar la hora de ahora
        </Anchor>
      </Group>
    </Stack>
  );
}
