import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, Button, FileInput, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconAlertCircle, IconFileUpload } from '@tabler/icons-react';
import { clienteApi } from '../../api/cliente';
import type { ResultadoImportacionCostos as Resultado } from '../../api/tipos';
import { mensajeError } from '../../lib/errores';
import { puedeImportar, resumenImportacion } from '../../lib/costosRecibidos';
import { ResultadoImportacionCostos } from './ResultadoImportacionCostos';
import { CLAVES_COSTOS } from './clavesCostos';

type Props = {
  abierto: boolean;
  onCerrar: () => void;
};

const subir = (archivo: File, simular: boolean) => {
  const formulario = new FormData();
  formulario.append('archivo', archivo);
  return clienteApi.postFormulario<Resultado>('/api/costos-recibidos/importaciones', formulario, {
    params: simular ? { simular: true } : undefined,
  });
};

/**
 * CO2, 5.5: elegir el CSV del sistema contable, ver la vista previa (`simular`) y recién ahí importar.
 * Sin nada nuevo, "Importar" no se habilita.
 */
export function ModalSubirCostos({ abierto, onCerrar }: Props) {
  const queryClient = useQueryClient();
  const esCelular = useMediaQuery('(max-width: 48em)');
  const [archivo, setArchivo] = useState<File | null>(null);
  const [previa, setPrevia] = useState<Resultado | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [importando, setImportando] = useState(false);

  const cerrar = () => {
    setArchivo(null);
    setPrevia(null);
    setError(null);
    onCerrar();
  };

  const elegir = async (nuevo: File | null) => {
    setArchivo(nuevo);
    setPrevia(null);
    setError(null);
    if (!nuevo) return;
    setLeyendo(true);
    try {
      setPrevia(await subir(nuevo, true));
    } catch (err) {
      setError(mensajeError(err));
    } finally {
      setLeyendo(false);
    }
  };

  const importar = async () => {
    if (!archivo) return;
    setImportando(true);
    try {
      const r = await subir(archivo, false);
      notifications.show({
        message: `Archivo importado: ${resumenImportacion(r)}.`,
        color: r.estado === 'IMPORTADA' ? 'green' : 'yellow',
      });
      cerrar();
    } catch (err) {
      setError(mensajeError(err));
    } finally {
      setImportando(false);
      // CO3 (D-048): importar cambia los costos de las intervenciones y el último costo de los repuestos
      for (const clave of CLAVES_COSTOS) queryClient.invalidateQueries({ queryKey: [clave] });
    }
  };

  return (
    <Modal opened={abierto} onClose={cerrar} title="Subir archivo de costos" size="lg" fullScreen={esCelular}>
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          El CSV que exporta el sistema contable. Antes de importarlo vas a ver qué entra, qué ya estaba y qué tiene errores.
        </Text>
        <FileInput
          label="Archivo"
          placeholder="Elegí el CSV"
          accept=".csv,text/csv"
          leftSection={<IconFileUpload size={16} />}
          value={archivo}
          onChange={elegir}
          clearable
          disabled={importando}
        />
        {leyendo && (
          <Group gap="xs">
            <Loader size="sm" />
            <Text size="sm">Leyendo el archivo…</Text>
          </Group>
        )}
        {error && (
          <Alert color="red" icon={<IconAlertCircle size={16} />} style={{ overflowWrap: 'anywhere' }}>
            {error}
          </Alert>
        )}
        {previa && <ResultadoImportacionCostos resultado={previa} previa />}
        {previa && !puedeImportar(previa) && (
          <Text size="sm" c="dimmed">
            No hay nada nuevo para importar.
          </Text>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={cerrar} disabled={importando}>
            Cancelar
          </Button>
          <Button onClick={importar} loading={importando} disabled={!puedeImportar(previa) || leyendo}>
            Importar
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
