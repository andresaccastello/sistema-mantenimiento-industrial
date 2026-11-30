import { useEffect, useState } from 'react';
import { Alert, Button, FileButton, Group, Modal, Progress, Select, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertCircle, IconUpload } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import { subirConProgreso } from '../../api/subirArchivo';
import type { CuerpoSubidaDocumento, DocumentoMaquina, SubidaDocumento, TipoDocumento } from '../../api/tipos';
import {
  ACEPTA_ARCHIVOS,
  MENSAJE_SUBIDA_FALLIDA,
  errorTamanoArchivo,
  errorTipoArchivo,
  esFoto,
  formatearTamano,
  nombreParaSubir,
  tituloDesdeNombre,
} from '../../lib/archivos';
import { TIPOS_DOCUMENTO } from '../../lib/documentos';
import { ApiError, mensajeError } from '../../lib/errores';
import { achicarFoto } from '../../lib/imagenes';

interface Props {
  maquinaId: number;
  abierto: boolean;
  onCerrar: () => void;
  onSubido: () => void;
}

type Fase = 'eligiendo' | 'preparando' | 'subiendo' | 'confirmando';

const OPCIONES_TIPO = TIPOS_DOCUMENTO.map((t) => ({ value: t.codigo, label: t.etiqueta }));
/** Una URL de subida a la que le queda menos que esto se pide de nuevo. */
const MARGEN_EXPIRA_MS = 30 * 1000;

/**
 * MQ2, 4: subir un PDF o una foto a la máquina. La foto se achica en el navegador, el archivo va
 * directo al almacenamiento con la URL firmada por la API, con una barra de avance, y al terminar
 * se confirma.
 */
export function ModalSubirArchivo({ maquinaId, abierto, onCerrar, onSubido }: Props) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [titulo, setTitulo] = useState('');
  const [tipo, setTipo] = useState<TipoDocumento>('MANUAL');
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [errorTitulo, setErrorTitulo] = useState<string | null>(null);
  const [fase, setFase] = useState<Fase>('eligiendo');
  const [progreso, setProgreso] = useState(0);
  const [errorSubida, setErrorSubida] = useState<string | null>(null);
  // Lo ya hecho, para que "Reintentar" no repita lo que salió bien
  const [preparado, setPreparado] = useState<File | null>(null);
  const [pedido, setPedido] = useState<SubidaDocumento | null>(null);

  useEffect(() => {
    if (!abierto) return;
    setArchivo(null);
    setTitulo('');
    setTipo('MANUAL');
    setErrorArchivo(null);
    setErrorTitulo(null);
    setFase('eligiendo');
    setProgreso(0);
    setErrorSubida(null);
    setPreparado(null);
    setPedido(null);
  }, [abierto]);

  const ocupado = fase !== 'eligiendo';

  const elegir = (elegido: File | null) => {
    if (!elegido) return;
    setErrorSubida(null);
    setPreparado(null);
    setPedido(null);
    setProgreso(0);
    const errTipo = errorTipoArchivo(elegido.type);
    setErrorArchivo(errTipo);
    setArchivo(errTipo ? null : elegido);
    if (errTipo) return;
    // Las fotos se controlan después de achicarlas; un PDF, ya
    setErrorArchivo(esFoto(elegido.type) ? null : errorTamanoArchivo(elegido.size));
    setTitulo(tituloDesdeNombre(elegido.name));
    setTipo(esFoto(elegido.type) ? 'FOTO' : 'MANUAL');
    setErrorTitulo(null);
  };

  const subir = async () => {
    if (!archivo) {
      setErrorArchivo('Elegí un archivo');
      return;
    }
    const t = titulo.trim();
    if (t === '') {
      setErrorTitulo('Cargá el título');
      return;
    }
    setErrorSubida(null);

    // 1. La foto, achicada (una sola vez, aunque se reintente)
    let listo = preparado;
    if (!listo) {
      setFase('preparando');
      try {
        listo = await achicarFoto(archivo);
      } catch {
        listo = archivo; // si el navegador no la puede leer, va como está
      }
      setPreparado(listo);
    }
    const errTam = errorTamanoArchivo(listo.size);
    if (errTam) {
      setErrorArchivo(errTam);
      setFase('eligiendo');
      return;
    }

    // 2. El pedido de subida: se reusa si la URL sigue vigente
    let vigente = pedido && new Date(pedido.expira_en).getTime() - MARGEN_EXPIRA_MS > Date.now() ? pedido : null;
    if (!vigente) {
      try {
        const cuerpo: CuerpoSubidaDocumento = {
          titulo: t,
          tipo,
          nombre_archivo: nombreParaSubir(listo.name),
          tipo_mime: listo.type,
          tamano_bytes: listo.size,
        };
        vigente = await clienteApi.post<SubidaDocumento>(`/api/maquinas/${maquinaId}/documentos/subida`, cuerpo);
        setPedido(vigente);
      } catch (err) {
        setErrorSubida(mensajeError(err));
        setFase('eligiendo');
        return;
      }
    }

    // 3. El PUT, con su avance
    setFase('subiendo');
    setProgreso(0);
    try {
      await subirConProgreso(vigente.url_subida, listo, listo.type, setProgreso);
    } catch {
      setErrorSubida(MENSAJE_SUBIDA_FALLIDA);
      setFase('eligiendo');
      return;
    }

    // 4. La confirmación
    setFase('confirmando');
    try {
      await clienteApi.post<DocumentoMaquina>(`/api/documentos/${vigente.id}/confirmar`);
    } catch (err) {
      // Si no coincide, la API ya borró la fila y el objeto: el reintento empieza de nuevo
      if (err instanceof ApiError && err.codigo === 'ARCHIVO_NO_COINCIDE') setPedido(null);
      setErrorSubida(mensajeError(err));
      setFase('eligiendo');
      return;
    }
    notifications.show({ message: 'Archivo subido', color: 'green', autoClose: 2000 });
    onSubido();
  };

  const textoFase =
    fase === 'preparando' ? 'Preparando la foto…' : fase === 'confirmando' ? 'Terminando…' : `Subiendo… ${progreso} %`;

  return (
    <Modal
      opened={abierto}
      onClose={() => !ocupado && onCerrar()}
      closeOnClickOutside={!ocupado}
      closeOnEscape={!ocupado}
      withCloseButton={!ocupado}
      title="Subir archivo"
      centered
    >
      <Stack gap="md">
        <Stack gap={4}>
          <Group gap="sm" wrap="wrap">
            <FileButton onChange={elegir} accept={ACEPTA_ARCHIVOS} disabled={ocupado}>
              {(props) => (
                <Button {...props} variant="light" leftSection={<IconUpload size={16} />} disabled={ocupado}>
                  {archivo ? 'Cambiar archivo' : 'Elegir archivo'}
                </Button>
              )}
            </FileButton>
            <Text size="xs" c="var(--sm-tenue)">
              PDF o foto, hasta 25 MB
            </Text>
          </Group>
          {archivo && (
            <Text size="sm" c="var(--sm-texto)" style={{ overflowWrap: 'anywhere' }}>
              {archivo.name} · {formatearTamano(archivo.size)}
            </Text>
          )}
          {errorArchivo && (
            <Text size="sm" c="var(--sm-peligro)">
              {errorArchivo}
            </Text>
          )}
        </Stack>

        <TextInput
          label="Título"
          placeholder="Por ejemplo, manual del fabricante"
          maxLength={150}
          required
          value={titulo}
          onChange={(e) => {
            setTitulo(e.currentTarget.value);
            setErrorTitulo(null);
          }}
          error={errorTitulo}
          disabled={ocupado}
        />
        <Select
          label="Tipo"
          data={OPCIONES_TIPO}
          value={tipo}
          onChange={(v) => v && setTipo(v as TipoDocumento)}
          allowDeselect={false}
          required
          disabled={ocupado}
        />

        {ocupado && (
          <Stack gap={4}>
            <Text size="sm" c="var(--sm-texto)">
              {textoFase}
            </Text>
            <Progress
              value={fase === 'subiendo' ? progreso : 100}
              animated={fase !== 'subiendo'}
              color="var(--sm-info)"
              aria-label="Avance de la subida"
            />
          </Stack>
        )}

        {errorSubida && (
          <Alert color="red" icon={<IconAlertCircle size={16} />} p="sm">
            <Text size="sm">{errorSubida}</Text>
          </Alert>
        )}

        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onCerrar} disabled={ocupado}>
            Cancelar
          </Button>
          <Button onClick={subir} loading={ocupado} disabled={!archivo}>
            {errorSubida ? 'Reintentar' : 'Subir'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
