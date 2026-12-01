-- database/migrations/031_aviso_rutinas.sql
-- Etapa AJ1: aviso de tareas de rutina no hechas (D-041)
-- Un resumen por la campanita, nunca por mail: el tipo no tiene filas en notificacion_reglas.
-- Se puede reaplicar. RUTINAS_NO_HECHAS también está en la lista de la 015, que borra y recrea
-- el mismo CHECK (regla de CLAUDE.md): reaplicar la 015 no lo saca.
BEGIN;

-- 1. El tipo nuevo en el CHECK de tipo_evento
ALTER TABLE notificacion_reglas
    DROP CONSTRAINT IF EXISTS ck_notificacion_reglas_tipo_evento;

ALTER TABLE notificacion_reglas
    ADD CONSTRAINT ck_notificacion_reglas_tipo_evento CHECK (tipo_evento IN (
        'FALLA_REGISTRADA',
        'INTERVENCION_ASIGNADA',
        'INTERVENCION_REASIGNADA',
        'INTERVENCION_DESASIGNADA',
        'INTERVENCION_FINALIZADA',
        'INTERVENCION_CANCELADA',
        'INTERVENCION_REABIERTA',
        'DETENCION_PENDIENTE_CONFIRMACION',
        'PREVENTIVO_VENCIMIENTO',
        'LECTURA_ATRASADA',
        'PARADA_CRITICA',
        'STOCK_BAJO',
        'RUTINAS_NO_HECHAS'
    ));

-- 2. El día de la última revisión, para avisar una sola vez por día
ALTER TABLE configuracion_sistema
    ADD COLUMN IF NOT EXISTS rutinas_revisadas_el DATE NULL;

COMMIT;
