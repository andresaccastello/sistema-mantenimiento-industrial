import { validarEmail } from './contacto';

/** CO2b, 2.2 y 5.1 (D-049): los emails que pueden mandar los costos, además del de administración. */
export const MAXIMO_REMITENTES = 5;
const LARGO_MAXIMO = 150;

/** La lista con uno más, en minúscula, o por qué no se puede agregar. */
export function agregarRemitente(
  lista: readonly string[],
  nuevo: string,
  emailAdministracion: string | null
): { lista: string[] } | { error: string } {
  const email = nuevo.trim().toLowerCase();
  if (email === '') return { error: 'Ingresá un email.' };
  const formato = validarEmail(email);
  if (formato) return { error: formato };
  if (email.length > LARGO_MAXIMO) return { error: `El email no puede superar los ${LARGO_MAXIMO} caracteres.` };
  if (email === emailAdministracion?.toLowerCase()) return { error: 'Es el email de administración: ya está autorizado.' };
  if (lista.includes(email)) return { error: 'Ese email ya está en la lista.' };
  if (lista.length >= MAXIMO_REMITENTES) return { error: `Se pueden cargar hasta ${MAXIMO_REMITENTES}.` };
  return { lista: [...lista, email] };
}

export const sacarRemitente = (lista: readonly string[], email: string): string[] => lista.filter((e) => e !== email);
