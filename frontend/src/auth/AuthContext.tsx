import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router';
import { Group, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { clienteApi, registrarReaccionAuth } from '../api/cliente';
import { BotonReintentar } from '../componentes/BotonReintentar';
import { ApiError } from '../lib/errores';
import { esUsuario, sesionTrasError, usuarioTrasError } from '../lib/sesion';
import { obtenerToken, guardarToken, eliminarToken } from './sesion';
import type { Usuario, AlcancePermiso, PreferenciasUsuario } from '../api/tipos';

export interface AuthContextValue {
  token: string | null;
  usuario: Usuario | null;
  cargando: boolean;
  /** /api/auth/me no contestó: la sesión sigue, y se ofrece reintentar. */
  sinRespuesta: boolean;
  tienePermiso: (codigo: string) => boolean;
  alcance: (codigo: string) => AlcancePermiso | string | null;
  ingresar: (token: string, debeCambiarPassword?: boolean) => Promise<void>;
  salir: () => void;
  /** Vuelve a pedir /api/auth/me. Solo falla si la sesión terminó: sin red, avisa y la conserva. */
  recargarUsuario: () => Promise<void>;
  /** D1, 4: guarda las preferencias que devolvió la API, sin volver a pedir /me. */
  actualizarPreferencias: (preferencias: PreferenciasUsuario) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const AVISO_SIN_RESPUESTA = 'sin-respuesta';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(obtenerToken());
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [cargando, setCargando] = useState<boolean>(true);
  const [sinRespuesta, setSinRespuesta] = useState<boolean>(false);

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const cerrandoSesionRef = useRef(false);
  /** El último usuario, para decidir cuando /me no contesta. */
  const usuarioRef = useRef<Usuario | null>(null);

  const ponerUsuario = useCallback((u: Usuario | null) => {
    usuarioRef.current = u;
    setUsuario(u);
  }, []);

  /** Sin sesión, y sin el aviso para reintentar. */
  const olvidarSesion = useCallback(() => {
    eliminarToken();
    setToken(null);
    ponerUsuario(null);
    setSinRespuesta(false);
    notifications.hide(AVISO_SIN_RESPUESTA);
  }, [ponerUsuario]);

  const salir = useCallback(() => {
    olvidarSesion();
    queryClient.clear();
    navigate('/ingreso');
  }, [navigate, olvidarSesion, queryClient]);

  const recargarUsuario = useCallback(async (): Promise<void> => {
    const t = obtenerToken();
    if (!t) {
      olvidarSesion();
      return;
    }

    try {
      const u = await clienteApi.get<Usuario>('/api/auth/me');
      if (!esUsuario(u)) throw new ApiError(0, 'SIN_CONEXION');
      if (obtenerToken() !== t) return; // Salió, o entró otra persona, mientras contestaba
      ponerUsuario(u);
      setToken(t);
      setSinRespuesta(false);
      notifications.hide(AVISO_SIN_RESPUESTA);
      cerrandoSesionRef.current = false;
    } catch (err) {
      console.error('Error al obtener usuario actual:', err);
      if (sesionTrasError(err) === 'cerrar') {
        olvidarSesion();
        throw err;
      }
      if (obtenerToken() !== t) return;
      // Un corte de red o un error del servidor no cierran la sesión
      const queda = usuarioTrasError(usuarioRef.current);
      ponerUsuario(queda);
      setToken(t);
      setSinRespuesta(true);
      // Con la pantalla a la vista, el aviso va arriba; sin ella, ocupa la pantalla (RutaProtegida)
      if (queda) {
        notifications.hide(AVISO_SIN_RESPUESTA);
        notifications.show({
          id: AVISO_SIN_RESPUESTA,
          color: 'orange',
          title: 'No se pudo conectar',
          autoClose: false,
          message: (
            <Group justify="space-between" gap="xs">
              <Text size="sm">Tu sesión sigue abierta. Los datos de tu usuario pueden no estar al día.</Text>
              <BotonReintentar size="xs" onReintentar={() => recargarRef.current()} />
            </Group>
          ),
        });
      }
    }
  }, [olvidarSesion, ponerUsuario]);
  const recargarRef = useRef(recargarUsuario);
  recargarRef.current = recargarUsuario;

  const ingresar = useCallback(
    async (nuevoToken: string, debeCambiarPassword?: boolean): Promise<void> => {
      guardarToken(nuevoToken);
      setToken(nuevoToken);
      ponerUsuario(null);
      cerrandoSesionRef.current = false;
      try {
        await recargarUsuario();
      } catch (_err) {
        if (debeCambiarPassword) {
          navigate('/cambiar-password');
        }
      }
    },
    [navigate, ponerUsuario, recargarUsuario]
  );

  useEffect(() => {
    const handleReaccion = (reaccion: 'cerrar_sesion' | 'cambiar_password') => {
      if (reaccion === 'cerrar_sesion') {
        if (cerrandoSesionRef.current) return;
        cerrandoSesionRef.current = true;

        olvidarSesion();
        queryClient.clear();
        notifications.show({
          id: 'sesion-finalizada',
          color: 'yellow',
          title: 'Sesión finalizada',
          message: 'Tu sesión terminó. Volvé a ingresar.',
        });
        navigate('/ingreso');
      } else if (reaccion === 'cambiar_password') {
        navigate('/cambiar-password');
      }
    };

    registrarReaccionAuth(handleReaccion);

    const onCustomCerrar = () => handleReaccion('cerrar_sesion');
    const onCustomCambiar = () => handleReaccion('cambiar_password');
    window.addEventListener('auth:cerrar_sesion', onCustomCerrar);
    window.addEventListener('auth:cambiar_password', onCustomCambiar);

    return () => {
      registrarReaccionAuth(null);
      window.removeEventListener('auth:cerrar_sesion', onCustomCerrar);
      window.removeEventListener('auth:cambiar_password', onCustomCambiar);
    };
  }, [navigate, olvidarSesion, queryClient]);

  // Carga inicial
  useEffect(() => {
    const t = obtenerToken();
    if (t) {
      recargarUsuario()
        .catch(() => {
          // Un 401: la sesión ya se cerró
        })
        .finally(() => {
          setCargando(false);
        });
    } else {
      setCargando(false);
    }
  }, [recargarUsuario]);

  const actualizarPreferencias = useCallback((preferencias: PreferenciasUsuario) => {
    if (usuarioRef.current) ponerUsuario({ ...usuarioRef.current, preferencias });
  }, [ponerUsuario]);

  const tienePermiso = useCallback(
    (codigo: string): boolean => {
      if (!usuario || !usuario.permisos) return false;
      return Boolean(usuario.permisos[codigo]);
    },
    [usuario]
  );

  const alcance = useCallback(
    (codigo: string): AlcancePermiso | string | null => {
      if (!usuario || !usuario.permisos) return null;
      return usuario.permisos[codigo] || null;
    },
    [usuario]
  );

  return (
    <AuthContext.Provider
      value={{
        token,
        usuario,
        cargando,
        sinRespuesta,
        tienePermiso,
        alcance,
        ingresar,
        salir,
        recargarUsuario,
        actualizarPreferencias,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth debe usarse dentro de un AuthProvider');
  }
  return context;
}
