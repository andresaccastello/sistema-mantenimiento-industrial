-- database/migrations/037_remitentes_de_costos.sql
-- Etapa CO2b: quiénes pueden mandar los costos por mail (D-049). Reaplicable.
-- Son los que se suman al email de administración (compras_email), que ya está autorizado.
BEGIN;

ALTER TABLE configuracion_sistema
    ADD COLUMN IF NOT EXISTS costos_remitentes TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE configuracion_sistema
    DROP CONSTRAINT IF EXISTS ck_configuracion_costos_remitentes;
ALTER TABLE configuracion_sistema
    ADD CONSTRAINT ck_configuracion_costos_remitentes CHECK (cardinality(costos_remitentes) <= 5);

COMMENT ON COLUMN configuracion_sistema.costos_remitentes IS
    'Emails que también pueden mandar los costos por mail, en minúscula; hasta 5 (D-049).';

COMMIT;
