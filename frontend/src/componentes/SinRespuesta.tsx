import { Button, Center, Group, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconPlugConnectedX } from '@tabler/icons-react';
import { useAuth } from '../auth/AuthContext';
import { BotonReintentar } from './BotonReintentar';

/** Al abrir el sistema sin poder conectarse: la sesión sigue abierta. */
export function SinRespuesta() {
  const { recargarUsuario, salir } = useAuth();
  return (
    <Center style={{ minHeight: '100vh' }} p="md">
      <Stack align="center" gap="md" maw={420} role="alert">
        <ThemeIcon size={56} radius="xl" color="orange" variant="light">
          <IconPlugConnectedX size={28} />
        </ThemeIcon>
        <Title order={3} ta="center">
          No se pudo conectar
        </Title>
        <Text size="sm" c="var(--sm-tenue)" ta="center">
          El sistema no responde o no hay conexión. Tu sesión sigue abierta: reintentá en un momento.
        </Text>
        <Group justify="center">
          <Button variant="default" onClick={salir}>
            Salir
          </Button>
          <BotonReintentar onReintentar={recargarUsuario} />
        </Group>
      </Stack>
    </Center>
  );
}
