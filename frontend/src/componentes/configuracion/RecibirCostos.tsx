import { useState } from 'react';
import { ActionIcon, Button, Code, CopyButton, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconCheck, IconCopy, IconTrash } from '@tabler/icons-react';
import { MAXIMO_REMITENTES, agregarRemitente, sacarRemitente } from '../../lib/remitentesCostos';

interface Props {
  /** De ENTRADA_COSTOS_DIRECCION; sin la variable, nulo. */
  direccion: string | null;
  remitentes: string[];
  emailAdministracion: string | null;
  /** Guarda la lista entera. Devuelve si se pudo. */
  onGuardar: (remitentes: string[]) => Promise<boolean>;
}

/** CO2b, 5.1 (D-049): a qué dirección se mandan los costos y quiénes pueden, además de administración. */
export function RecibirCostos({ direccion, remitentes, emailAdministracion, onGuardar }: Props) {
  const [nuevo, setNuevo] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** Lo que se está guardando: 'agregar' o el email que se saca. */
  const [guardando, setGuardando] = useState<string | null>(null);

  const guardar = async (que: string, lista: string[]) => {
    setGuardando(que);
    try {
      return await onGuardar(lista);
    } finally {
      setGuardando(null);
    }
  };

  const agregar = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = agregarRemitente(remitentes, nuevo, emailAdministracion);
    if ('error' in r) {
      setError(r.error);
      return;
    }
    if (await guardar('agregar', r.lista)) setNuevo('');
  };

  return (
    <Stack gap="sm">
      <Title order={5} c="var(--sm-titulo)">
        Recibir los costos
      </Title>
      {direccion ? (
        <Group gap="xs" wrap="wrap">
          <Text size="sm">Los costos se mandan a:</Text>
          <Code style={{ overflowWrap: 'anywhere', fontSize: 'var(--mantine-font-size-sm)' }}>{direccion}</Code>
          <CopyButton value={direccion} timeout={2000}>
            {({ copied, copy }) => (
              <Button
                size="compact-sm"
                variant="default"
                onClick={copy}
                leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
              >
                {copied ? 'Copiada' : 'Copiar'}
              </Button>
            )}
          </CopyButton>
        </Group>
      ) : (
        <Text size="sm" c="var(--sm-tenue)">
          Falta configurar la dirección de recepción.
        </Text>
      )}

      <Stack gap={4}>
        <Text size="sm">También pueden mandarlos:</Text>
        {remitentes.map((email) => (
          <Group key={email} gap="xs" wrap="nowrap" justify="space-between" maw={480}>
            <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
              {email}
            </Text>
            <ActionIcon
              variant="subtle"
              color="red"
              size="lg"
              aria-label={`Sacar ${email}`}
              loading={guardando === email}
              disabled={guardando !== null}
              onClick={() => guardar(email, sacarRemitente(remitentes, email))}
            >
              <IconTrash size={16} />
            </ActionIcon>
          </Group>
        ))}
        <Text size="sm" c="var(--sm-tenue)">
          El email de administración ya está autorizado. Además, se pueden cargar hasta {MAXIMO_REMITENTES}.
        </Text>
      </Stack>

      {remitentes.length < MAXIMO_REMITENTES && (
        <form onSubmit={agregar} noValidate>
          <Group align="flex-start" gap="sm" wrap="wrap">
            <TextInput
              aria-label="Email para agregar"
              placeholder="otro@ejemplo.com"
              type="email"
              maxLength={150}
              value={nuevo}
              error={error}
              onChange={(e) => {
                setNuevo(e.currentTarget.value);
                setError(null);
              }}
              style={{ flex: '1 1 240px' }}
            />
            <Button
              type="submit"
              variant="default"
              loading={guardando === 'agregar'}
              disabled={guardando !== null || nuevo.trim() === ''}
            >
              Agregar
            </Button>
          </Group>
        </form>
      )}
    </Stack>
  );
}
