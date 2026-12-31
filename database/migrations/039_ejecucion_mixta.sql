-- database/migrations/039_ejecucion_mixta.sql
-- Etapa CO6, 4.2 (D-053): quién hizo el trabajo suma MIXTA, personal propio y externo. Reaplicable.
-- La 003 crea esta restricción solo si no existe: reaplicarla no la vuelve atrás.
-- Las intervenciones ya finalizadas no cambian, y los permisos tampoco: los seis perfiles quedan igual.
BEGIN;

ALTER TABLE intervenciones
    DROP CONSTRAINT IF EXISTS ck_intervenciones_ejecucion;
ALTER TABLE intervenciones
    ADD CONSTRAINT ck_intervenciones_ejecucion
    CHECK (ejecucion IS NULL OR ejecucion IN ('INTERNA', 'EXTERNA', 'MIXTA'));

COMMENT ON COLUMN intervenciones.ejecucion IS
    'Quién hizo el trabajo: INTERNA, EXTERNA o MIXTA. Con el circuito de compras, sale de lo cargado (D-053).';

COMMIT;
