import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Anchor, Box, Button, Group, Image, Stack, Text } from '@mantine/core';
import { useIntersection } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconEdit, IconExternalLink, IconFileTypePdf, IconPhoto, IconTrash } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { DescargaDocumento, DocumentoMaquina } from '../../api/tipos';
import { esFoto, formatearTamano } from '../../lib/archivos';
import { mensajeError } from '../../lib/errores';

interface Props {
  documento: DocumentoMaquina;
  gestiona: boolean;
  onEditar: () => void;
  onBorrar: () => void;
}

const LADO_MINIATURA = 48;
/** La URL firmada dura 5 minutos: la de la miniatura se pide de nuevo antes. */
const VIGENCIA_DESCARGA_MS = 4 * 60 * 1000;

const descargaDe = (id: number) => clienteApi.get<DescargaDocumento>(`/api/documentos/${id}/descarga`);

/**
 * MQ2, 4: abre el archivo en otra pestaña. La pestaña se abre antes de pedir la URL, así el
 * navegador del celular no la bloquea por no venir directo del toque.
 */
async function abrirArchivo(id: number) {
  const ventana = window.open('', '_blank');
  try {
    const { url } = await descargaDe(id);
    if (ventana) {
      ventana.opener = null;
      ventana.location.href = url;
    } else {
      window.open(url, '_blank', 'noopener');
    }
  } catch (err) {
    ventana?.close();
    notifications.show({ message: mensajeError(err), color: 'red' });
  }
}

/** La miniatura de una foto: pide su URL de descarga recién cuando se muestra en pantalla. */
function Miniatura({ documento }: { documento: DocumentoMaquina }) {
  const { ref, entry } = useIntersection<HTMLDivElement>({ threshold: 0.1 });
  const [vista, setVista] = useState(false);
  useEffect(() => {
    if (entry?.isIntersecting) setVista(true);
  }, [entry?.isIntersecting]);

  const { data } = useQuery({
    queryKey: ['documento', documento.id, 'descarga'],
    queryFn: () => descargaDe(documento.id),
    enabled: vista,
    staleTime: VIGENCIA_DESCARGA_MS,
    gcTime: VIGENCIA_DESCARGA_MS,
    refetchOnWindowFocus: false,
    retry: false,
  });

  return (
    <Box
      ref={ref}
      w={LADO_MINIATURA}
      h={LADO_MINIATURA}
      style={{
        flexShrink: 0,
        borderRadius: 4,
        overflow: 'hidden',
        background: 'var(--sm-fondo-grupo)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {data ? (
        <Image src={data.url} alt="" w={LADO_MINIATURA} h={LADO_MINIATURA} fit="cover" />
      ) : (
        <IconPhoto size={20} color="var(--sm-tenue)" aria-hidden />
      )}
    </Box>
  );
}

/** MQ1, 4.1 y MQ2, 4: un documento de la lista, sea un enlace o un archivo subido. */
export function FilaDocumento({ documento: d, gestiona, onEditar, onBorrar }: Props) {
  const esArchivo = d.origen === 'ARCHIVO';
  const foto = esArchivo && esFoto(d.tipo_mime);

  return (
    <Group
      justify="space-between"
      align="flex-start"
      gap="xs"
      wrap="nowrap"
      py={4}
      style={{ borderTop: '1px solid var(--sm-separador)' }}
    >
      <Group gap="sm" align="flex-start" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
        {foto && <Miniatura documento={d} />}
        <Stack gap={0} style={{ minWidth: 0, flex: 1 }}>
          {esArchivo ? (
            <Anchor
              component="button"
              type="button"
              onClick={() => void abrirArchivo(d.id)}
              size="sm"
              fw={500}
              ta="left"
              style={{ overflowWrap: 'anywhere' }}
            >
              {!foto && <IconFileTypePdf size={14} style={{ verticalAlign: 'middle', marginRight: 4 }} aria-hidden />}
              {d.titulo}
            </Anchor>
          ) : (
            <Anchor
              href={d.url ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              size="sm"
              fw={500}
              style={{ overflowWrap: 'anywhere' }}
            >
              {d.titulo} <IconExternalLink size={12} style={{ verticalAlign: 'middle' }} aria-hidden />
            </Anchor>
          )}
          {esArchivo && d.tamano_bytes !== null && (
            <Text size="xs" c="var(--sm-tenue)">
              {foto ? 'Foto' : 'PDF'} · {formatearTamano(d.tamano_bytes)}
            </Text>
          )}
          {d.notas && (
            <Text size="xs" c="var(--sm-tenue)" style={{ overflowWrap: 'anywhere' }}>
              {d.notas}
            </Text>
          )}
        </Stack>
      </Group>
      {gestiona && (
        <Group gap={0} wrap="nowrap">
          <Button size="compact-xs" variant="subtle" aria-label={`Editar ${d.titulo}`} onClick={onEditar}>
            <IconEdit size={14} />
          </Button>
          <Button size="compact-xs" variant="subtle" color="red" aria-label={`Borrar ${d.titulo}`} onClick={onBorrar}>
            <IconTrash size={14} />
          </Button>
        </Group>
      )}
    </Group>
  );
}
