import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Group, Stack } from '@mantine/core';
import { AvanceColaFotos, useColaFotos } from './ColaFotos';
import { MiniaturaLocal } from './SelectorFotos';

interface Props {
  intervencionId: number;
  fotos: File[];
  /** Si todavía hay fotos subiendo, para avisar antes de irse. */
  onEnCurso: (enCurso: boolean) => void;
}

/**
 * FT1, 4.2: en la confirmación del reporte ya guardado, las fotos suben una por una. Si una falla,
 * "No se pudo subir 1 foto. El reporte quedó guardado", con Reintentar.
 */
export function SubidaFotosReporte({ intervencionId, fotos, onEnCurso }: Props) {
  const queryClient = useQueryClient();
  const { cola, corriendo, agregar, reintentar } = useColaFotos(intervencionId, () => {
    void queryClient.invalidateQueries({ queryKey: ['intervencion', intervencionId, 'fotos'] });
  });

  // Una sola vez, al llegar a la confirmación
  const empezada = useRef(false);
  useEffect(() => {
    if (empezada.current) return;
    empezada.current = true;
    agregar(fotos);
  }, []);

  const enCurso = corriendo || cola.some((f) => f.estado === 'esperando');
  useEffect(() => onEnCurso(enCurso), [enCurso, onEnCurso]);

  return (
    <Stack gap="sm" w="100%" align="center">
      <Group gap="sm" justify="center" wrap="wrap">
        {fotos.map((f, i) => (
          <MiniaturaLocal key={`${f.name}-${i}`} archivo={f} />
        ))}
      </Group>
      <AvanceColaFotos cola={cola} corriendo={corriendo} onReintentar={reintentar} />
    </Stack>
  );
}
