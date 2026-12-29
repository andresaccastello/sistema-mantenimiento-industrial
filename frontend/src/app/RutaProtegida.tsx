import React from 'react';
import { Navigate, useLocation, Outlet } from 'react-router';
import { Center, Loader } from '@mantine/core';
import { useAuth } from '../auth/AuthContext';
import { SinPermiso } from '../componentes/SinPermiso';
import { SinRespuesta } from '../componentes/SinRespuesta';
import { vistaSesion } from '../lib/sesion';

interface RutaProtegidaProps {
  permiso?: string;
  children?: React.ReactNode;
}

export function RutaProtegida({ permiso, children }: RutaProtegidaProps) {
  const { token, usuario, cargando, sinRespuesta, tienePermiso } = useAuth();
  const location = useLocation();
  const vista = vistaSesion({ cargando, token, usuario, sinRespuesta });

  if (vista === 'cargando') {
    return (
      <Center style={{ minHeight: '50vh' }}>
        <Loader color="marca" />
      </Center>
    );
  }

  // Sin red o con el servidor caído, la sesión sigue: se reintenta desde acá
  if (vista === 'sin_respuesta') return <SinRespuesta />;

  // 1. Exige sesión
  if (vista === 'ingreso' || !usuario) {
    return <Navigate to="/ingreso" state={{ from: location }} replace />;
  }

  // 2. Si debe cambiar contraseña, obliga a ir a /cambiar-password
  if (usuario.debe_cambiar_password && location.pathname !== '/cambiar-password') {
    return <Navigate to="/cambiar-password" replace />;
  }

  // 3. Exige permiso específico si la ruta lo define
  if (permiso && !tienePermiso(permiso)) {
    return <SinPermiso permisoRequerido={permiso} />;
  }

  return <>{children || <Outlet />}</>;
}
