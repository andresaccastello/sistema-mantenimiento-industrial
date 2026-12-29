import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from './errores';
import { esUsuario, sesionTrasError, usuarioTrasError, vistaSesion, type EstadoSesion } from './sesion';

describe('FE-235: un corte de red no cierra la sesión', () => {
  it('sin red o con un 5xx, se conserva', () => {
    for (const error of [
      new ApiError(0, 'SIN_CONEXION'),
      new ApiError(500, 'ERROR_INTERNO'),
      new ApiError(502, 'API_NO_DISPONIBLE'),
      new ApiError(503, 'ERROR_INTERNO'),
      new ApiError(504, 'ERROR_INTERNO'),
    ]) {
      assert.equal(sesionTrasError(error), 'conservar', `${error.status} ${error.codigo}`);
    }
  });

  it('solo un 401 la cierra', () => {
    assert.equal(sesionTrasError(new ApiError(401, 'NO_AUTENTICADO')), 'cerrar');
    assert.equal(sesionTrasError(new ApiError(401, 'SESION_INVALIDADA')), 'cerrar');
    for (const status of [400, 403, 404, 408, 429]) assert.equal(sesionTrasError(new ApiError(status, 'OTRO')), 'conservar', String(status));
  });

  it('un error que no es de la API tampoco la cierra', () => {
    assert.equal(sesionTrasError(new TypeError('Failed to fetch')), 'conservar');
    assert.equal(sesionTrasError(undefined), 'conservar');
  });

  it('un 200 que no es un usuario (la página de un portal de wifi) no cuenta como respuesta', () => {
    assert.equal(esUsuario('<html>Ingresá a la red</html>'), false);
    assert.equal(esUsuario(null), false);
    assert.equal(esUsuario({}), false);
    assert.equal(esUsuario({ id: 1, permisos: {} }), true);
  });
});

describe('FE-236: qué se ve cuando /me no contesta', () => {
  const base: EstadoSesion = { cargando: false, token: 't', usuario: null, sinRespuesta: true };
  const usuario = { debe_cambiar_password: false };

  it('al abrir, el aviso para reintentar, no el ingreso', () => {
    assert.equal(vistaSesion({ ...base, cargando: true }), 'cargando');
    assert.equal(vistaSesion(base), 'sin_respuesta');
  });

  it('con el usuario ya cargado, la pantalla queda', () => {
    assert.equal(vistaSesion({ ...base, usuario }), 'pantalla');
    assert.equal(vistaSesion({ ...base, usuario, sinRespuesta: false }), 'pantalla');
  });

  it('sin token, el ingreso: también tras un 401', () => {
    assert.equal(vistaSesion({ ...base, token: null }), 'ingreso');
    assert.equal(vistaSesion({ ...base, token: null, sinRespuesta: false }), 'ingreso');
    assert.equal(vistaSesion({ ...base, sinRespuesta: false }), 'ingreso');
  });

  it('el que tenía que cambiar la contraseña no se sigue usando: puede haberla cambiado recién', () => {
    assert.equal(usuarioTrasError(usuario), usuario);
    assert.equal(usuarioTrasError({ debe_cambiar_password: true }), null);
    assert.equal(usuarioTrasError(null), null);
    assert.equal(vistaSesion({ ...base, usuario: usuarioTrasError({ debe_cambiar_password: true }) }), 'sin_respuesta');
  });
});
