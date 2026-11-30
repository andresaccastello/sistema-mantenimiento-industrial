-- database/migrations/009_usuarios.sql
-- Etapa U: Usuarios, perfiles y contraseñas
BEGIN;

-- 1. Columna debe_cambiar_password en usuarios
ALTER TABLE usuarios
    ADD COLUMN IF NOT EXISTS debe_cambiar_password BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Columna password_actualizado_en en usuarios
ALTER TABLE usuarios
    ADD COLUMN IF NOT EXISTS password_actualizado_en TIMESTAMPTZ;

-- 3. Perfiles nuevos y 4. sus permisos por defecto (D-40)
-- Los permisos se copian solo cuando esta misma migración crea el perfil. Si I_D o DIRECCION
-- ya existían (al reaplicarla), no se copia nada, aunque no tengan permisos: si no, se llevarían
-- lo que migraciones posteriores les dieron a RESPONSABLE_MANTENIMIENTO o a CONSULTA.
DO $$
DECLARE
    id_i_d BIGINT;
    id_direccion BIGINT;
BEGIN
    INSERT INTO perfiles (nombre, descripcion, activo)
    VALUES ('I_D', 'I+D: coordina y gestiona intervenciones', TRUE)
    ON CONFLICT (nombre) DO NOTHING
    RETURNING id INTO id_i_d;

    INSERT INTO perfiles (nombre, descripcion, activo)
    VALUES ('DIRECCION', 'Dirección: consulta, reportes y avisos de fallas', TRUE)
    ON CONFLICT (nombre) DO NOTHING
    RETURNING id INTO id_direccion;

    -- 4.1 I_D: copiar todas las filas de perfil_permiso de RESPONSABLE_MANTENIMIENTO con su alcance
    IF id_i_d IS NOT NULL THEN
        INSERT INTO perfil_permiso (perfil_id, permiso_id, alcance)
        SELECT id_i_d, pp.permiso_id, pp.alcance
        FROM perfiles p_resp
        JOIN perfil_permiso pp ON pp.perfil_id = p_resp.id
        WHERE p_resp.nombre = 'RESPONSABLE_MANTENIMIENTO'
        ON CONFLICT (perfil_id, permiso_id) DO NOTHING;
    END IF;

    -- 4.2 DIRECCION: copiar las de CONSULTA y agregar NOTIFICACIONES_FALLAS_RECIBIR con alcance TODAS
    IF id_direccion IS NOT NULL THEN
        INSERT INTO perfil_permiso (perfil_id, permiso_id, alcance)
        SELECT id_direccion, pp.permiso_id, pp.alcance
        FROM perfiles p_cons
        JOIN perfil_permiso pp ON pp.perfil_id = p_cons.id
        WHERE p_cons.nombre = 'CONSULTA'
        ON CONFLICT (perfil_id, permiso_id) DO NOTHING;

        INSERT INTO perfil_permiso (perfil_id, permiso_id, alcance)
        SELECT id_direccion, pe.id, 'TODAS'
        FROM permisos pe
        WHERE pe.codigo = 'NOTIFICACIONES_FALLAS_RECIBIR'
        ON CONFLICT (perfil_id, permiso_id) DO NOTHING;
    END IF;
END $$;

-- 5. CHECK en auditoria_permisos.accion
-- Se crea solo si no existe. Si ya existe (por ejemplo, la que amplió la 014), no se toca:
-- reaplicar la 009 no deshace lo que agregaron migraciones posteriores. El control de filas
-- solo corre cuando se va a crear.
DO $$
DECLARE
    invalid_count INTEGER;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ck_auditoria_permisos_accion'
    ) THEN
        SELECT COUNT(*) INTO invalid_count
        FROM auditoria_permisos
        WHERE accion NOT IN (
            'USUARIO_CREADO',
            'USUARIO_MODIFICADO',
            'PERFIL_CAMBIADO',
            'SECTORES_CAMBIADOS',
            'USUARIO_DESACTIVADO',
            'USUARIO_REACTIVADO',
            'PASSWORD_RESTABLECIDA',
            'PASSWORD_CAMBIADA'
        );

        IF invalid_count > 0 THEN
            RAISE EXCEPTION 'Hay % filas en auditoria_permisos con acciones no reconocidas para la migración 009', invalid_count;
        END IF;

        ALTER TABLE auditoria_permisos
            ADD CONSTRAINT ck_auditoria_permisos_accion
            CHECK (accion IN (
                'USUARIO_CREADO',
                'USUARIO_MODIFICADO',
                'PERFIL_CAMBIADO',
                'SECTORES_CAMBIADOS',
                'USUARIO_DESACTIVADO',
                'USUARIO_REACTIVADO',
                'PASSWORD_RESTABLECIDA',
                'PASSWORD_CAMBIADA'
            ));
    END IF;
END $$;

COMMIT;
