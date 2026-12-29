import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Divider, Group, Skeleton, Stack, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertCircle } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { ConfiguracionCompras } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import { RecibirCostos } from './RecibirCostos';

/** CO1, 4.1 y 8.1: el email al que llegan los requerimientos de materiales. CO2b: y cómo vuelven los costos. */
export function TarjetaCompras() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery<ConfiguracionCompras>({
    queryKey: ['configuracion', 'compras'],
    queryFn: () => clienteApi.get<ConfiguracionCompras>('/api/configuracion/compras'),
  });
  const [email, setEmail] = useState('');
  const [guardando, setGuardando] = useState(false);

  const guardado = data?.email;
  useEffect(() => {
    if (guardado !== undefined) setEmail(guardado ?? '');
  }, [guardado]);

  if (isLoading) return <Skeleton height={160} />;
  if (error || !data) {
    return (
      <Alert color="red" icon={<IconAlertCircle size={16} />}>
        {error ? mensajeError(error) : 'No se pudo cargar la configuración de los requerimientos de materiales.'}
      </Alert>
    );
  }

  const cambio = email.trim() !== (data.email ?? '');

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    try {
      const valor = email.trim();
      await clienteApi.put<ConfiguracionCompras>('/api/configuracion/compras', { email: valor ? valor : null });
      notifications.show({ message: 'Configuración guardada', color: 'green', autoClose: 2000 });
      queryClient.invalidateQueries({ queryKey: ['configuracion', 'compras'] });
      // Prende o apaga los pedidos a compras en las intervenciones
      queryClient.invalidateQueries({ queryKey: ['intervencion'] });
      // Y el costo y el comprobante al recibir en Repuestos → Pedidos (4.6)
      queryClient.invalidateQueries({ queryKey: ['configuracion-publica'] });
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setGuardando(false);
    }
  };

  const guardarRemitentes = async (remitentes: string[]) => {
    try {
      const nueva = await clienteApi.put<ConfiguracionCompras>('/api/configuracion/compras', { remitentes });
      // Solo la lista: el email que se esté escribiendo arriba no se pisa
      queryClient.setQueryData<ConfiguracionCompras>(['configuracion', 'compras'], (antes) =>
        antes ? { ...antes, remitentes: nueva.remitentes } : nueva
      );
      notifications.show({ message: 'Lista guardada', color: 'green', autoClose: 2000 });
      return true;
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
      return false;
    }
  };

  return (
    <Card withBorder radius="sm" padding="lg" bg="var(--sm-superficie)">
      <form onSubmit={guardar} noValidate>
        <Stack gap="sm">
          <Title order={4} c="var(--sm-titulo)">
            Requerimientos de materiales
          </Title>
          <Group align="flex-end" gap="sm" wrap="wrap">
            <TextInput
              label="Email de administración o compras"
              placeholder="administracion@ejemplo.com"
              type="email"
              maxLength={150}
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
              style={{ flex: '1 1 240px' }}
            />
            <Button type="submit" color="marca" loading={guardando} disabled={!cambio}>
              Guardar
            </Button>
          </Group>
          <Text size="sm" c="var(--sm-tenue)">
            Ahí llegan los requerimientos de materiales. Si lo dejás vacío, la función queda apagada.
          </Text>
          {!data.correo_configurado && (
            <Alert color="yellow" icon={<IconAlertCircle size={16} />}>
              El correo del sistema no está configurado: hasta que lo esté, la función queda apagada aunque cargues el email.
            </Alert>
          )}
        </Stack>
      </form>
      <Divider my="lg" />
      <RecibirCostos
        direccion={data.direccion_costos}
        remitentes={data.remitentes}
        emailAdministracion={data.email}
        onGuardar={guardarRemitentes}
      />
    </Card>
  );
}
