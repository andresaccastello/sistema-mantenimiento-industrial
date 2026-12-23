import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ActionIcon, Box, Button, FileButton, Group, Image, Stack, Text } from '@mantine/core';
import { IconCamera, IconX } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { ConfiguracionPublica } from '../../api/tipos';
import { ACEPTA_FOTOS, MAXIMO_FOTOS, agregarFotos } from '../../lib/fotos';

/** Si se pueden subir archivos: la misma consulta que los documentos de la máquina. */
export function useArchivosHabilitados(): boolean {
  const { data } = useQuery<ConfiguracionPublica>({
    queryKey: ['configuracion-publica'],
    queryFn: () => clienteApi.get<ConfiguracionPublica>('/api/configuracion/publica'),
    staleTime: 1000 * 60 * 10,
  });
  return data?.archivos_habilitados === true;
}

/**
 * La miniatura de un archivo todavía no subido. La URL local se crea y se libera en el mismo
 * efecto: si se liberara en otro, el desmontaje de prueba de StrictMode la dejaría revocada.
 * Se libera al sacar la foto y al salir de la pantalla.
 */
export function MiniaturaLocal({ archivo, onSacar }: { archivo: File; onSacar?: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const local = URL.createObjectURL(archivo);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [archivo]);
  return (
    <Box pos="relative" w={72} h={72} style={{ flex: '0 0 auto' }}>
      {url ? (
        <Image src={url} alt={archivo.name} w={72} h={72} radius="sm" fit="cover" style={{ border: '1px solid var(--sm-borde)' }} />
      ) : (
        <Box w={72} h={72} style={{ borderRadius: 'var(--mantine-radius-sm)', border: '1px solid var(--sm-borde)' }} />
      )}
      {onSacar && (
        <ActionIcon
          size="sm"
          radius="xl"
          variant="filled"
          color="dark"
          pos="absolute"
          top={-6}
          right={-6}
          onClick={onSacar}
          aria-label={`Sacar ${archivo.name}`}
        >
          <IconX size={12} />
        </ActionIcon>
      )}
    </Box>
  );
}

interface Props {
  fotos: File[];
  onCambiar: (fotos: File[]) => void;
  deshabilitado?: boolean;
}

/**
 * FT1, 4.1: "Agregar foto" debajo de la descripción, con miniaturas y una cruz para sacarlas antes
 * de enviar. Sin `capture`: en el celular se elige entre la cámara y la galería. Si la subida no
 * está habilitada, no aparece.
 */
export function SelectorFotos({ fotos, onCambiar, deshabilitado = false }: Props) {
  const habilitados = useArchivosHabilitados();
  const [error, setError] = useState<string | null>(null);
  if (!habilitados) return null;

  const elegir = (nuevas: File[]) => {
    if (nuevas.length === 0) return;
    const r = agregarFotos(fotos, nuevas);
    setError(r.error);
    onCambiar(r.fotos);
  };

  return (
    <Stack gap={6}>
      <Group gap="sm" wrap="wrap">
        <FileButton onChange={elegir} accept={ACEPTA_FOTOS} multiple disabled={deshabilitado || fotos.length >= MAXIMO_FOTOS}>
          {(props) => (
            <Button
              {...props}
              variant="light"
              color="marca"
              leftSection={<IconCamera size={18} />}
              disabled={deshabilitado || fotos.length >= MAXIMO_FOTOS}
            >
              Agregar foto
            </Button>
          )}
        </FileButton>
        <Text size="xs" c="var(--sm-tenue)">
          Opcional, hasta {MAXIMO_FOTOS}
        </Text>
      </Group>
      {fotos.length > 0 && (
        <Group gap="sm" wrap="wrap" pt={6}>
          {fotos.map((f, i) => (
            <MiniaturaLocal
              key={`${f.name}-${f.size}-${f.lastModified}-${i}`}
              archivo={f}
              onSacar={
                deshabilitado
                  ? undefined
                  : () => {
                      setError(null);
                      onCambiar(fotos.filter((_, j) => j !== i));
                    }
              }
            />
          ))}
        </Group>
      )}
      {error && (
        <Text size="sm" c="var(--sm-peligro)">
          {error}
        </Text>
      )}
    </Stack>
  );
}
