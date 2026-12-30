import { Autocomplete, Group, Stack, TextInput } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import type { ProveedorOpcion } from '../../api/tipos';
import { proveedorEscrito, type BorradorTrabajo, type ErroresTrabajo } from '../../lib/servicios';
import { useEsCelular } from '../../lib/useEsCelular';
import { CampoNumero } from '../CampoNumero';

interface QuienVinoProps {
  valor: string;
  onCambio: (v: string) => void;
  proveedores: ProveedorOpcion[];
  error?: string | null;
  disabled?: boolean;
}

/** CO5, 1.1: quién hizo el trabajo, un proveedor de la lista o un nombre que se escribe. */
export function CampoQuienVino({ valor, onCambio, proveedores, error, disabled }: QuienVinoProps) {
  const libre = valor.trim() !== '' && proveedores.length > 0 && proveedorEscrito(valor, proveedores) === null;
  return (
    <Autocomplete
      label="Quién vino"
      placeholder="Elegí de la lista o escribí el nombre"
      description={libre ? 'No está en la lista de proveedores: queda con el nombre que escribiste.' : undefined}
      required
      maxLength={150}
      data={proveedores.map((p) => p.nombre)}
      limit={20}
      value={valor}
      onChange={onCambio}
      error={error}
      disabled={disabled}
    />
  );
}

interface HorasProps {
  valor: number | string;
  onCambio: (v: number | string) => void;
  error?: string | null;
  disabled?: boolean;
}

/** CO5, 1.2: las horas de un tercero, opcionales. */
export function CampoHorasServicio({ valor, onCambio, error, disabled }: HorasProps) {
  return (
    <CampoNumero label="Horas" placeholder="Opcional" decimalScale={2} value={valor} onChange={onCambio} error={error} disabled={disabled} />
  );
}

interface Props {
  borrador: BorradorTrabajo;
  errores: ErroresTrabajo;
  onCambio: (cambios: Partial<BorradorTrabajo>) => void;
  proveedores: ProveedorOpcion[];
  /** Sin el permiso de registrar costos, las horas no se piden. */
  conHoras: boolean;
  disabled?: boolean;
}

/** CO5, 1.1 y 3: qué se hizo, quién vino, cuándo y cuántas horas. Sin estado propio. */
export function CamposTrabajoRealizado({ borrador: b, errores, onCambio, proveedores, conHoras, disabled }: Props) {
  const esCelular = useEsCelular();
  return (
    <Stack gap="md">
      <TextInput
        label="Qué trabajo se hizo"
        placeholder="Ej. Cambio de contactor"
        required
        maxLength={200}
        value={b.descripcion}
        onChange={(e) => onCambio({ descripcion: e.currentTarget.value })}
        error={errores.descripcion}
        disabled={disabled}
      />
      <CampoQuienVino valor={b.quien} onCambio={(quien) => onCambio({ quien })} proveedores={proveedores} error={errores.quien} disabled={disabled} />
      <Group grow={!esCelular} align="flex-start" style={esCelular ? { flexDirection: 'column', alignItems: 'stretch' } : undefined}>
        <DatePickerInput
          label="Cuándo se hizo"
          valueFormat="DD/MM/YYYY"
          required
          maxDate={new Date()}
          value={b.fecha}
          onChange={(fecha) => onCambio({ fecha })}
          error={errores.fecha}
          disabled={disabled}
        />
        {conHoras && <CampoHorasServicio valor={b.horas} onCambio={(horas) => onCambio({ horas })} error={errores.horas} disabled={disabled} />}
      </Group>
    </Stack>
  );
}
