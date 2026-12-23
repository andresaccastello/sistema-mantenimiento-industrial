import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, FileButton, Group, Image, Modal, Paper, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCamera, IconTrash } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { FotoIntervencion, FotosIntervencion } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import { formatFechaHora } from '../../lib/formato';
import { ACEPTA_FOTOS, agregarFotos } from '../../lib/fotos';
import { nombreCompleto } from '../../lib/personas';
import { AvanceColaFotos, useColaFotos } from './ColaFotos';

interface Props {
  intervencionId: number;
}

/**
 * FT1, 4.3: las fotos de la intervención, en el detalle y en el reporte del operario. Lo que se
 * puede hacer lo dice la API (puede_agregar, puede_borrar). Sin fotos y sin poder agregar, no se
 * muestra. Las miniaturas cargan con loading="lazy"; si una no carga (la URL vence a los 5
 * minutos), se vuelve a pedir la lista una vez (4.4).
 */
export function BloqueFotos({ intervencionId }: Props) {
  const queryClient = useQueryClient();
  const clave = ['intervencion', intervencionId, 'fotos'];
  const { data, dataUpdatedAt, refetch } = useQuery<FotosIntervencion>({
    queryKey: clave,
    queryFn: () => clienteApi.get<FotosIntervencion>(`/api/intervenciones/${intervencionId}/fotos`),
  });
  const refrescar = () => queryClient.invalidateQueries({ queryKey: clave });
  const { cola, corriendo, agregar, reintentar } = useColaFotos(intervencionId, () => void refrescar());
  const [errorEleccion, setErrorEleccion] = useState<string | null>(null);
  const [abierta, setAbierta] = useState<FotoIntervencion | null>(null);

  // Una vez por lista: si una imagen falla, la URL firmada pudo vencer
  const reintentoDe = useRef<number | null>(null);
  const alFallarImagen = () => {
    if (reintentoDe.current === dataUpdatedAt) return;
    reintentoDe.current = dataUpdatedAt;
    void refetch();
  };

  if (!data) return null;
  if (data.fotos.length === 0 && !data.puede_agregar && cola.length === 0) return null;

  const elegir = (archivos: File[]) => {
    if (archivos.length === 0) return;
    const r = agregarFotos([], archivos, data.restantes);
    setErrorEleccion(r.error);
    agregar(r.fotos);
  };

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs">
            <Title order={4}>Fotos</Title>
            <Text size="xs" c="var(--sm-tenue)">
              {data.fotos.length} de {data.maximo}
            </Text>
          </Group>
          {data.puede_agregar && (
            <FileButton onChange={elegir} accept={ACEPTA_FOTOS} multiple disabled={corriendo}>
              {(props) => (
                <Button {...props} size="xs" variant="light" leftSection={<IconCamera size={14} />} disabled={corriendo}>
                  Agregar foto
                </Button>
              )}
            </FileButton>
          )}
        </Group>

        {data.fotos.length === 0 ? (
          <Text size="sm" c="var(--sm-tenue)">
            Todavía no tiene fotos.
          </Text>
        ) : (
          <Group gap="sm" wrap="wrap">
            {data.fotos.map((f) => (
              <UnstyledButton key={f.id} onClick={() => setAbierta(f)} aria-label={`Ver ${f.nombre_archivo}`}>
                <Image
                  src={f.url}
                  alt={f.nombre_archivo}
                  w={88}
                  h={88}
                  radius="sm"
                  fit="cover"
                  loading="lazy"
                  onError={alFallarImagen}
                  style={{ border: '1px solid var(--sm-borde)' }}
                />
              </UnstyledButton>
            ))}
          </Group>
        )}

        <AvanceColaFotos cola={cola} corriendo={corriendo} onReintentar={reintentar} />
        {errorEleccion && (
          <Text size="sm" c="var(--sm-peligro)">
            {errorEleccion}
          </Text>
        )}
      </Stack>

      <ModalFoto
        foto={abierta}
        intervencionId={intervencionId}
        onCerrar={() => setAbierta(null)}
        onBorrada={() => {
          setAbierta(null);
          void refrescar();
        }}
        onErrorImagen={alFallarImagen}
      />
    </Paper>
  );
}

interface PropsModal {
  foto: FotoIntervencion | null;
  intervencionId: number;
  onCerrar: () => void;
  onBorrada: () => void;
  onErrorImagen: () => void;
}

/** La foto grande, con quién la subió y cuándo, y el borrado con confirmación. */
function ModalFoto({ foto, intervencionId, onCerrar, onBorrada, onErrorImagen }: PropsModal) {
  const [confirmando, setConfirmando] = useState(false);
  const [borrando, setBorrando] = useState(false);

  const cerrar = () => {
    if (borrando) return;
    setConfirmando(false);
    onCerrar();
  };

  const borrar = async () => {
    if (!foto) return;
    setBorrando(true);
    try {
      await clienteApi.delete(`/api/intervenciones/${intervencionId}/fotos/${foto.id}`);
      notifications.show({ message: 'Foto borrada', color: 'green', autoClose: 2000 });
      setConfirmando(false);
      onBorrada();
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setBorrando(false);
    }
  };

  return (
    <Modal opened={foto !== null} onClose={cerrar} title="Foto" size="xl" centered>
      {foto && (
        <Stack gap="sm">
          <Image src={foto.url} alt={foto.nombre_archivo} fit="contain" mah="70vh" radius="sm" onError={onErrorImagen} />
          <Text size="sm" c="var(--sm-tenue)" style={{ overflowWrap: 'anywhere' }}>
            Subida por {nombreCompleto(foto.creado_por)} el {formatFechaHora(foto.creado_en)}
          </Text>
          {foto.puede_borrar &&
            (confirmando ? (
              <Group justify="flex-end" gap="sm" wrap="wrap">
                <Text size="sm" c="var(--sm-texto)">
                  ¿Borrar esta foto? No se puede deshacer.
                </Text>
                <Button variant="default" onClick={() => setConfirmando(false)} disabled={borrando}>
                  Volver
                </Button>
                <Button color="red" onClick={borrar} loading={borrando}>
                  Borrar
                </Button>
              </Group>
            ) : (
              <Group justify="flex-end">
                <Button variant="subtle" color="red" leftSection={<IconTrash size={16} />} onClick={() => setConfirmando(true)}>
                  Borrar foto
                </Button>
              </Group>
            ))}
        </Stack>
      )}
    </Modal>
  );
}
