import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Group, Modal, Paper, Skeleton, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconBook,
  IconFile,
  IconLink,
  IconListCheck,
  IconPhoto,
  IconRuler2,
  IconUpload,
  IconVideo,
} from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { ConfiguracionPublica, DocumentoMaquina } from '../../api/tipos';
import { useAuth } from '../../auth/AuthContext';
import { mensajeError } from '../../lib/errores';
import { agruparDocumentos, type IconoDocumento } from '../../lib/documentos';
import { FilaDocumento } from './FilaDocumento';
import { ModalDocumento } from './ModalDocumento';
import { ModalSubirArchivo } from './ModalSubirArchivo';

const ICONOS: Record<IconoDocumento, typeof IconBook> = {
  book: IconBook,
  photo: IconPhoto,
  video: IconVideo,
  list: IconListCheck,
  ruler: IconRuler2,
  file: IconFile,
};

interface Props {
  maquinaId: number;
  maquinaActiva: boolean;
}

/**
 * MQ1, 4.1: los documentos de la máquina, agrupados por tipo. Con DOCUMENTOS_GESTIONAR, alta,
 * edición y borrado.
 * MQ2, 4: también archivos subidos (PDF y fotos), si la subida está habilitada. Los enlaces siguen,
 * para videos o manuales en la web del fabricante.
 */
export function BloqueDocumentosMaquina({ maquinaId, maquinaActiva }: Props) {
  const { tienePermiso } = useAuth();
  const gestiona = tienePermiso('DOCUMENTOS_GESTIONAR');
  const queryClient = useQueryClient();
  const [enEdicion, setEnEdicion] = useState<null | 'nuevo' | DocumentoMaquina>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [borrando, setBorrando] = useState<DocumentoMaquina | null>(null);
  const [guardando, setGuardando] = useState(false);

  const { data, isPending } = useQuery<DocumentoMaquina[]>({
    queryKey: ['maquina', maquinaId, 'documentos'],
    queryFn: () => clienteApi.get<DocumentoMaquina[]>(`/api/maquinas/${maquinaId}/documentos`),
  });
  const { data: publica } = useQuery<ConfiguracionPublica>({
    queryKey: ['configuracion-publica'],
    queryFn: () => clienteApi.get<ConfiguracionPublica>('/api/configuracion/publica'),
    staleTime: 1000 * 60 * 10,
  });
  const refrescar = () => queryClient.invalidateQueries({ queryKey: ['maquina', maquinaId, 'documentos'] });

  const borrar = async () => {
    if (!borrando) return;
    setGuardando(true);
    try {
      await clienteApi.delete(`/api/documentos/${borrando.id}`);
      notifications.show({ message: 'Documento borrado', color: 'green', autoClose: 2000 });
      setBorrando(null);
      await refrescar();
    } catch (err) {
      notifications.show({ message: mensajeError(err), color: 'red' });
    } finally {
      setGuardando(false);
    }
  };

  const grupos = agruparDocumentos(data ?? []);
  const puedeAgregar = gestiona && maquinaActiva;

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Title order={4}>Documentos</Title>
          {puedeAgregar && (
            <Group gap="xs" wrap="wrap">
              {publica?.archivos_habilitados && (
                <Button size="xs" variant="light" leftSection={<IconUpload size={14} />} onClick={() => setSubiendo(true)}>
                  Subir archivo
                </Button>
              )}
              <Button size="xs" variant="light" leftSection={<IconLink size={14} />} onClick={() => setEnEdicion('nuevo')}>
                Agregar enlace
              </Button>
            </Group>
          )}
        </Group>

        {isPending ? (
          <Skeleton height={40} radius="sm" />
        ) : grupos.length === 0 ? (
          <Text size="sm" c="var(--sm-tenue)">
            La máquina no tiene documentos.
          </Text>
        ) : (
          grupos.map(({ tipo, documentos }) => {
            const Icono = ICONOS[tipo.icono];
            return (
              <Stack key={tipo.codigo} gap={4}>
                <Group gap={6}>
                  <Icono size={16} color="var(--sm-tenue)" aria-hidden />
                  <Text size="xs" fw={700} tt="uppercase" c="var(--sm-tenue)">
                    {tipo.grupo}
                  </Text>
                </Group>
                {documentos.map((d) => (
                  <FilaDocumento
                    key={d.id}
                    documento={d}
                    gestiona={gestiona}
                    onEditar={() => setEnEdicion(d)}
                    onBorrar={() => setBorrando(d)}
                  />
                ))}
              </Stack>
            );
          })
        )}
      </Stack>

      <ModalDocumento
        maquinaId={maquinaId}
        documento={enEdicion}
        onCerrar={() => setEnEdicion(null)}
        onGuardado={() => {
          setEnEdicion(null);
          void refrescar();
        }}
      />

      <ModalSubirArchivo
        maquinaId={maquinaId}
        abierto={subiendo}
        onCerrar={() => setSubiendo(false)}
        onSubido={() => {
          setSubiendo(false);
          void refrescar();
        }}
      />

      <Modal opened={borrando !== null} onClose={() => setBorrando(null)} title="Borrar el documento" centered>
        <Stack gap="md">
          <Text size="sm" c="var(--sm-texto)">
            {borrando?.origen === 'ARCHIVO'
              ? `Se borra el archivo "${borrando.titulo}" del sistema. No se puede deshacer.`
              : `Se borra el enlace a "${borrando?.titulo}". El archivo, donde esté guardado, no se toca.`}
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => setBorrando(null)}>
              Cancelar
            </Button>
            <Button color="red" onClick={borrar} loading={guardando}>
              Borrar
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}
