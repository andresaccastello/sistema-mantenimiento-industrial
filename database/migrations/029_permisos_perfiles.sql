-- database/migrations/029_permisos_perfiles.sql
-- Etapa PF1: permisos de I+D y Dirección para rutinas y avisos (D-039)
-- I_D tiene lo mismo que RESPONSABLE_MANTENIMIENTO, y DIRECCION lo de CONSULTA más los avisos de
-- falla. RT1 (024) y AV1 (025) no les dieron sus permisos nuevos: van acá, en una lista explícita.
-- Nunca se copian los permisos de otro perfil. Si una fila ya existe (aunque sea con otro alcance),
-- no se toca: reaplicar la 029 no deshace un cambio posterior.
BEGIN;

INSERT INTO perfil_permiso (perfil_id, permiso_id, alcance)
SELECT p.id, pe.id, x.alcance
FROM (VALUES
    ('I_D', 'RUTINAS_REALIZAR', 'TODAS'),
    ('I_D', 'NOTIFICACIONES_CRITICAS_RECIBIR', 'TODAS'),
    ('I_D', 'NOTIFICACIONES_STOCK_RECIBIR', 'TODAS'),
    ('DIRECCION', 'NOTIFICACIONES_CRITICAS_RECIBIR', 'TODAS')
) AS x(perfil, permiso, alcance)
JOIN perfiles p ON p.nombre = x.perfil
JOIN permisos pe ON pe.codigo = x.permiso
ON CONFLICT (perfil_id, permiso_id) DO NOTHING;

COMMIT;
