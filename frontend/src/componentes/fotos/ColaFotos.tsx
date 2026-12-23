import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Button, Group, Progress, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconCircleCheck, IconRefresh } from '@tabler/icons-react';
import { armarCola, resumenCola, subirCola, type FotoEnCola } from '../../lib/fotos';
import { dependenciasFotos, useAvisoAlSalir } from './dependenciasFotos';

/**
 * FT1, 4.2: la cola de subida de una intervención. `agregar` suma fotos y sube las que faltan;
 * `reintentar`, solo las que fallaron. Mientras sube, el navegador avisa antes de cerrar.
 */
export function useColaFotos(intervencionId: number, alTerminar?: () => void) {
  const [cola, setCola] = useState<FotoEnCola<File>[]>([]);
  const [corriendo, setCorriendo] = useState(false);
  const siguiente = useRef(0);
  const deps = useMemo(() => dependenciasFotos(intervencionId), [intervencionId]);
  useAvisoAlSalir(corriendo);

  const correr = useCallback(
    async (inicial: FotoEnCola<File>[]) => {
      setCorriendo(true);
      try {
        await subirCola(inicial, deps, setCola);
      } finally {
        setCorriendo(false);
        alTerminar?.();
      }
    },
    [deps, alTerminar]
  );

  const agregar = (archivos: File[]) => {
    if (archivos.length === 0 || corriendo) return;
    const nuevas = armarCola(archivos).map((f) => ({ ...f, local: ++siguiente.current }));
    const proxima = [...cola.filter((f) => f.estado !== 'lista'), ...nuevas];
    setCola(proxima);
    void correr(proxima);
  };

  const reintentar = () => {
    if (!corriendo) void correr(cola);
  };

  return { cola, resumen: resumenCola(cola), corriendo, agregar, reintentar };
}

interface Props {
  cola: FotoEnCola<File>[];
  corriendo: boolean;
  onReintentar: () => void;
}

/** El avance: "Subiendo 1 de 3", las que fallaron con su motivo y Reintentar. */
export function AvanceColaFotos({ cola, corriendo, onReintentar }: Props) {
  if (cola.length === 0) return null;
  const resumen = resumenCola(cola);
  const fallidas = cola.filter((f) => f.estado === 'fallida');

  if (resumen.enCurso) {
    return (
      <Stack gap={4} w="100%">
        <Text size="sm" c="var(--sm-texto)">
          {resumen.texto}
        </Text>
        <Progress
          value={((resumen.listas + resumen.fallidas) / resumen.total) * 100}
          color="var(--sm-info)"
          animated
          aria-label="Avance de las fotos"
        />
      </Stack>
    );
  }

  if (fallidas.length === 0) {
    return (
      <Group gap={6} c="var(--sm-exito)" wrap="nowrap">
        <IconCircleCheck size={18} aria-hidden />
        <Text size="sm" c="var(--sm-texto)">
          {resumen.texto}
        </Text>
      </Group>
    );
  }

  return (
    <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />} p="sm" w="100%">
      <Stack gap="xs">
        <Text size="sm">{resumen.texto}.</Text>
        {fallidas.map((f) => (
          <Text key={f.local} size="xs" c="var(--sm-tenue)" style={{ overflowWrap: 'anywhere' }}>
            {f.archivo.name}: {f.error}
          </Text>
        ))}
        <Group>
          <Button size="xs" variant="light" color="red" leftSection={<IconRefresh size={14} />} onClick={onReintentar} disabled={corriendo}>
            Reintentar
          </Button>
        </Group>
      </Stack>
    </Alert>
  );
}
