-- database/migrations/032_hora_falla.sql
-- Etapa HF1: la hora real de la falla (D-043)
-- La hora de la falla (fecha_falla) es el límite inferior de los tiempos de una correctiva.
-- fecha_creacion sigue siendo la hora en que se cargó. Las preventivas la dejan en NULL.
-- Se puede reaplicar. La 011 recrea v_intervencion_tiempos solo si esta columna todavía no existe,
-- así que reaplicarla no vuelve a la vista vieja.
BEGIN;

-- 1. La columna
ALTER TABLE intervenciones
    ADD COLUMN IF NOT EXISTS fecha_falla TIMESTAMPTZ NULL;

COMMENT ON COLUMN intervenciones.fecha_falla IS
    'Hora en que ocurrió la falla según quien la reportó (D-043). Solo las correctivas; las preventivas quedan en NULL. Nunca posterior a fecha_creacion.';

-- 2. Las correctivas existentes toman la hora de carga
UPDATE intervenciones i
SET fecha_falla = i.fecha_creacion
FROM tipos_intervencion ti
WHERE ti.id = i.tipo_intervencion_id
  AND ti.codigo = 'CORRECTIVO'
  AND i.fecha_falla IS NULL;

-- 3. Restricciones
ALTER TABLE intervenciones
    DROP CONSTRAINT IF EXISTS ck_intervenciones_fecha_falla;
ALTER TABLE intervenciones
    ADD CONSTRAINT ck_intervenciones_fecha_falla
    CHECK (fecha_falla IS NULL OR fecha_falla <= fecha_creacion);

ALTER TABLE intervenciones
    DROP CONSTRAINT IF EXISTS ck_intervenciones_inicio_falla;
ALTER TABLE intervenciones
    ADD CONSTRAINT ck_intervenciones_inicio_falla
    CHECK (fecha_falla IS NULL OR fecha_inicio IS NULL OR fecha_inicio >= fecha_falla);

-- 4. v_intervencion_tiempos: la espera y el tiempo total se cuentan desde la falla
-- Igual a la de la 011, salvo COALESCE(i.fecha_falla, i.fecha_creacion) en espera_minutos y tiempo_total_minutos.
CREATE OR REPLACE VIEW v_intervencion_tiempos AS
WITH hist_seq AS (
  SELECT
    h.intervencion_id,
    h.estado_nuevo,
    COALESCE(h.fecha_efectiva, h.cambiado_en) AS punto_actual,
    LEAD(COALESCE(h.fecha_efectiva, h.cambiado_en)) OVER (
      PARTITION BY h.intervencion_id
      ORDER BY h.cambiado_en ASC, h.id ASC
    ) AS punto_siguiente
  FROM historial_estados_intervencion h
),
tramos_netos AS (
  SELECT
    s.intervencion_id,
    ROUND(SUM(
      GREATEST(
        0,
        EXTRACT(EPOCH FROM (COALESCE(s.punto_siguiente, NOW()) - s.punto_actual))
      )
    ) / 60)::INTEGER AS neta_minutos
  FROM hist_seq s
  WHERE s.estado_nuevo = 'EN_PROCESO'
  GROUP BY s.intervencion_id
),
detenciones_agg AS (
  SELECT
    p.intervencion_id,
    COALESCE(ROUND(SUM(GREATEST(0, EXTRACT(EPOCH FROM (COALESCE(p.hasta, NOW()) - p.desde)))) / 60), 0)::INTEGER AS inactividad_minutos,
    COALESCE(BOOL_OR(p.hasta IS NULL), FALSE) AS inactividad_en_curso
  FROM intervencion_periodos_detencion p
  GROUP BY p.intervencion_id
),
tiempos_base AS (
  SELECT
    i.id AS intervencion_id,
    CASE
      WHEN i.fecha_inicio IS NOT NULL THEN
        ROUND(EXTRACT(EPOCH FROM (i.fecha_inicio - COALESCE(i.fecha_falla, i.fecha_creacion))) / 60)::INTEGER
      WHEN i.estado != 'CANCELADA' THEN
        ROUND(EXTRACT(EPOCH FROM (NOW() - COALESCE(i.fecha_falla, i.fecha_creacion))) / 60)::INTEGER
      ELSE NULL
    END AS espera_minutos,
    (i.fecha_inicio IS NULL AND i.estado != 'CANCELADA') AS espera_en_curso,
    CASE
      WHEN i.fecha_inicio IS NOT NULL AND i.fecha_finalizacion IS NOT NULL AND i.estado = 'FINALIZADA' THEN
        ROUND(EXTRACT(EPOCH FROM (i.fecha_finalizacion - i.fecha_inicio)) / 60)::INTEGER
      WHEN i.fecha_inicio IS NOT NULL AND i.estado IN ('EN_PROCESO', 'EN_ESPERA_REPUESTOS') THEN
        ROUND(EXTRACT(EPOCH FROM (NOW() - i.fecha_inicio)) / 60)::INTEGER
      ELSE NULL
    END AS duracion_bruta_minutos,
    CASE
      WHEN i.fecha_finalizacion IS NOT NULL AND i.estado = 'FINALIZADA' THEN
        ROUND(EXTRACT(EPOCH FROM (i.fecha_finalizacion - COALESCE(i.fecha_falla, i.fecha_creacion))) / 60)::INTEGER
      ELSE NULL
    END AS tiempo_total_minutos,
    (i.estado IN ('EN_PROCESO', 'EN_ESPERA_REPUESTOS')) AS trabajo_en_curso,
    COALESCE(d.inactividad_minutos, 0) AS inactividad_minutos,
    COALESCE(d.inactividad_en_curso, FALSE) AS inactividad_en_curso,
    tn.neta_minutos AS neta_raw
  FROM intervenciones i
  LEFT JOIN detenciones_agg d ON d.intervencion_id = i.id
  LEFT JOIN tramos_netos tn ON tn.intervencion_id = i.id
)
SELECT
  tb.intervencion_id,
  tb.espera_minutos,
  tb.espera_en_curso,
  tb.duracion_bruta_minutos,
  CASE
    WHEN i.fecha_inicio IS NULL AND i.estado != 'CANCELADA' THEN NULL
    WHEN i.fecha_inicio IS NULL AND i.estado = 'CANCELADA' THEN 0
    WHEN tb.neta_raw IS NULL THEN 0
    WHEN tb.duracion_bruta_minutos IS NOT NULL THEN
      LEAST(tb.neta_raw, tb.duracion_bruta_minutos)
    ELSE tb.neta_raw
  END AS duracion_neta_minutos,
  tb.tiempo_total_minutos,
  tb.trabajo_en_curso,
  tb.inactividad_minutos,
  tb.inactividad_en_curso
FROM tiempos_base tb
JOIN intervenciones i ON i.id = tb.intervencion_id;

COMMIT;
