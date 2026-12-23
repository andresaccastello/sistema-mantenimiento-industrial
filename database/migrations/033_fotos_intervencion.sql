-- database/migrations/033_fotos_intervencion.sql
-- Etapa FT1: fotos en las intervenciones (D-044). Reaplicable.
-- La tabla vieja `documentos` (de la 001, sin uso) no se toca ni se usa.
BEGIN;

-- 1. La tabla (sección 2)
CREATE TABLE IF NOT EXISTS intervencion_fotos (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    intervencion_id BIGINT NOT NULL REFERENCES intervenciones(id),
    clave VARCHAR(300) NOT NULL,
    nombre_archivo VARCHAR(255) NOT NULL,
    tipo_mime VARCHAR(100) NOT NULL,
    tamano_bytes BIGINT NOT NULL,
    estado VARCHAR(9) NOT NULL DEFAULT 'PENDIENTE',
    creado_por_usuario_id BIGINT NOT NULL REFERENCES usuarios(id),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE intervencion_fotos IS
    'Fotos de una intervención, en el almacenamiento de objetos (D-044). PENDIENTE hasta que se confirma la subida.';

-- 2. Los CHECK de tipo, estado y tamaño
ALTER TABLE intervencion_fotos
    DROP CONSTRAINT IF EXISTS ck_intervencion_fotos_tipo;
ALTER TABLE intervencion_fotos
    ADD CONSTRAINT ck_intervencion_fotos_tipo CHECK (tipo_mime IN ('image/jpeg', 'image/png', 'image/webp'));

ALTER TABLE intervencion_fotos
    DROP CONSTRAINT IF EXISTS ck_intervencion_fotos_estado;
ALTER TABLE intervencion_fotos
    ADD CONSTRAINT ck_intervencion_fotos_estado CHECK (estado IN ('PENDIENTE', 'LISTO'));

ALTER TABLE intervencion_fotos
    DROP CONSTRAINT IF EXISTS ck_intervencion_fotos_tamano;
ALTER TABLE intervencion_fotos
    ADD CONSTRAINT ck_intervencion_fotos_tamano CHECK (tamano_bytes > 0);

-- 3. La clave es única; las fotos se buscan por intervención
CREATE UNIQUE INDEX IF NOT EXISTS uq_intervencion_fotos_clave
    ON intervencion_fotos (clave);
CREATE INDEX IF NOT EXISTS idx_intervencion_fotos_intervencion
    ON intervencion_fotos (intervencion_id);

COMMIT;
