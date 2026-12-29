import { useState } from 'react';
import { Button } from '@mantine/core';

/** El botón para volver a pedir los datos de la sesión. */
export function BotonReintentar({ onReintentar, size }: { onReintentar: () => Promise<void>; size?: string }) {
  const [enviando, setEnviando] = useState(false);
  const reintentar = async () => {
    setEnviando(true);
    try {
      await onReintentar();
    } catch {
      // Con un 401, la sesión ya se cerró y lo avisó
    } finally {
      setEnviando(false);
    }
  };
  return (
    <Button size={size} onClick={reintentar} loading={enviando}>
      Reintentar
    </Button>
  );
}
