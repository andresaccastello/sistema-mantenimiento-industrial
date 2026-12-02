import { COLOR_CORRECTIVO, COLOR_PREVENTIVO } from './graficos';

/**
 * P2, 2: el color del distintivo de tipo de intervención, el mismo de los gráficos e Inactividad
 * (tema.ts): preventivo en --sm-preventivo y correctivo en --sm-correctivo.
 */
export function colorTipoIntervencion(tipo: string): string {
  return tipo === 'PREVENTIVO' ? COLOR_PREVENTIVO : COLOR_CORRECTIVO;
}
