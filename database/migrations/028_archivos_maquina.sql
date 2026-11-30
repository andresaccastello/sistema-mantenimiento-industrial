-- database/migrations/028_archivos_maquina.sql
-- Etapa MQ2: archivos de la máquina en un almacenamiento de objetos (D-038)
BEGIN;

-- 1. Las columnas nuevas (sección 2). Los documentos que ya existen quedan como ENLACE y LISTO.
ALTER TABLE maquina_documentos
    ADD COLUMN IF NOT EXISTS origen VARCHAR(7) NOT NULL DEFAULT 'ENLACE',
    ADD COLUMN IF NOT EXISTS clave VARCHAR(300) NULL,
    ADD COLUMN IF NOT EXISTS nombre_archivo VARCHAR(255) NULL,
    ADD COLUMN IF NOT EXISTS tipo_mime VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS tamano_bytes BIGINT NULL,
    ADD COLUMN IF NOT EXISTS estado VARCHAR(9) NOT NULL DEFAULT 'LISTO';

-- 2. La url pasa a ser opcional. El CHECK de http o https de la 026 (ck_maquina_documentos_url) no
-- se toca: un CHECK con url NULL ya da por bueno, así que solo controla las que no son nulas.
ALTER TABLE maquina_documentos
    ALTER COLUMN url DROP NOT NULL;

-- 3. Los CHECK de los valores
ALTER TABLE maquina_documentos
    DROP CONSTRAINT IF EXISTS ck_maquina_documentos_origen;
ALTER TABLE maquina_documentos
    ADD CONSTRAINT ck_maquina_documentos_origen CHECK (origen IN ('ENLACE', 'ARCHIVO'));

ALTER TABLE maquina_documentos
    DROP CONSTRAINT IF EXISTS ck_maquina_documentos_estado;
ALTER TABLE maquina_documentos
    ADD CONSTRAINT ck_maquina_documentos_estado CHECK (estado IN ('PENDIENTE', 'LISTO'));

ALTER TABLE maquina_documentos
    DROP CONSTRAINT IF EXISTS ck_maquina_documentos_tamano;
ALTER TABLE maquina_documentos
    ADD CONSTRAINT ck_maquina_documentos_tamano CHECK (tamano_bytes > 0);

-- 4. Los CHECK de coherencia: un ENLACE tiene url y no clave; un ARCHIVO tiene sus datos y no url
ALTER TABLE maquina_documentos
    DROP CONSTRAINT IF EXISTS ck_maquina_documentos_enlace;
ALTER TABLE maquina_documentos
    ADD CONSTRAINT ck_maquina_documentos_enlace
    CHECK (origen <> 'ENLACE' OR (url IS NOT NULL AND clave IS NULL));

ALTER TABLE maquina_documentos
    DROP CONSTRAINT IF EXISTS ck_maquina_documentos_archivo;
ALTER TABLE maquina_documentos
    ADD CONSTRAINT ck_maquina_documentos_archivo
    CHECK (origen <> 'ARCHIVO' OR (
        clave IS NOT NULL
        AND nombre_archivo IS NOT NULL
        AND tipo_mime IS NOT NULL
        AND tamano_bytes IS NOT NULL
        AND url IS NULL
    ));

-- 5. La clave es única
CREATE UNIQUE INDEX IF NOT EXISTS uq_maquina_documentos_clave
    ON maquina_documentos (clave);

COMMIT;
