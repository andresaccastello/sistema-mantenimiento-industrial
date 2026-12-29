/**
 * Qué hacer con la sesión cuando /api/auth/me no contesta bien, sin React.
 *
 * Solo un 401 dice que la sesión terminó. Un corte de red o un error del servidor no dicen nada de
 * ella: se conserva y se ofrece reintentar.
 */
import { ApiError } from './errores';

/** Tras un error de /api/auth/me: 'cerrar' solo con un 401; con cualquier otro, 'conservar'. */
export function sesionTrasError(error: unknown): 'cerrar' | 'conservar' {
  return error instanceof ApiError && error.status === 401 ? 'cerrar' : 'conservar';
}

/**
 * Un usuario de verdad, y no la página de un portal de wifi o de un proxy, que contestan 200 con
 * otra cosa.
 */
export function esUsuario(respuesta: unknown): boolean {
  return typeof respuesta === 'object' && respuesta !== null && 'id' in respuesta && 'permisos' in respuesta;
}

export interface EstadoSesion {
  cargando: boolean;
  token: string | null;
  /** El que contestó /api/auth/me. */
  usuario: { debe_cambiar_password?: boolean } | null;
  /** La última vez, /api/auth/me no contestó. */
  sinRespuesta: boolean;
}

/**
 * Si el usuario que ya estaba en pantalla se puede seguir usando cuando /me no contesta. El que tenía
 * que cambiar la contraseña, no: puede haberla cambiado recién, y volvería a pedírsela.
 */
export function usuarioTrasError<T extends { debe_cambiar_password?: boolean }>(usuario: T | null): T | null {
  return usuario && !usuario.debe_cambiar_password ? usuario : null;
}

/**
 * Qué se ve en una ruta con sesión: la espera, el ingreso, el aviso para reintentar a pantalla
 * completa, o la pantalla. Con el usuario ya cargado, la pantalla queda aunque /me no conteste.
 */
export function vistaSesion(s: EstadoSesion): 'cargando' | 'ingreso' | 'sin_respuesta' | 'pantalla' {
  if (s.cargando) return 'cargando';
  if (!s.token) return 'ingreso';
  if (s.usuario) return 'pantalla';
  return s.sinRespuesta ? 'sin_respuesta' : 'ingreso';
}
