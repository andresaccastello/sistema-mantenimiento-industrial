-- database/migrations/030_mano_obra_interna.sql
-- Etapa AJ1: la mano de obra interna registra solo horas y no suma al costo (D-040)
-- Un renglón de mano de obra con persona interna (usuario_id) lleva importe 0 y no lleva valor hora.
-- Se puede reaplicar: la corrección solo toca lo que no cumple, y el CHECK se borra y se recrea.
BEGIN;

-- 1. Los renglones internos que ya existan: importe 0 y sin valor hora (en la base principal no hay).
--    Antes se anotan sus intervenciones, para recalcular sus costos en el paso 2.
--    IF NOT EXISTS y TRUNCATE: se puede reaplicar también dentro de una misma transacción.
CREATE TEMP TABLE IF NOT EXISTS aj1_intervenciones_corregidas (intervencion_id BIGINT PRIMARY KEY) ON COMMIT DROP;
TRUNCATE aj1_intervenciones_corregidas;

INSERT INTO aj1_intervenciones_corregidas (intervencion_id)
SELECT DISTINCT intervencion_id
FROM intervencion_costos
WHERE usuario_id IS NOT NULL
  AND (importe <> 0 OR valor_hora IS NOT NULL);

UPDATE intervencion_costos
SET importe = 0, valor_hora = NULL
WHERE usuario_id IS NOT NULL
  AND (importe <> 0 OR valor_hora IS NOT NULL);

-- 2. Los costos guardados de esas intervenciones, con las mismas cuentas que la API
--    (recalcularCostosIntervencion): los consumos y los renglones no anulados
UPDATE intervenciones i
SET costo_repuestos = x.repuestos,
    costo_mano_obra = x.mano_obra,
    costo_total_estimado = x.repuestos + x.renglones,
    actualizado_en = NOW()
FROM (
    SELECT a.intervencion_id,
           (SELECT COALESCE(SUM(ROUND(r.cantidad * r.costo_unitario_aplicado, 2)), 0)
              FROM intervencion_repuestos r
             WHERE r.intervencion_id = a.intervencion_id AND r.anulado_en IS NULL) AS repuestos,
           (SELECT COALESCE(SUM(c.importe) FILTER (WHERE c.tipo = 'MANO_OBRA'), 0)
              FROM intervencion_costos c
             WHERE c.intervencion_id = a.intervencion_id AND c.anulado_en IS NULL) AS mano_obra,
           (SELECT COALESCE(SUM(c.importe), 0)
              FROM intervencion_costos c
             WHERE c.intervencion_id = a.intervencion_id AND c.anulado_en IS NULL) AS renglones
    FROM aj1_intervenciones_corregidas a
) x
WHERE i.id = x.intervencion_id;

-- 3. El CHECK. El nombre empieza con "zz" para quedar último en orden alfabético, que es el
--    orden en que PostgreSQL controla los CHECK (ver la 017): un renglón que no cumple también
--    otra regla sigue dando el error de esa regla, como antes.
ALTER TABLE intervencion_costos
    DROP CONSTRAINT IF EXISTS ck_intervencion_costos_zz_mo_interna;

ALTER TABLE intervencion_costos
    ADD CONSTRAINT ck_intervencion_costos_zz_mo_interna
    CHECK (usuario_id IS NULL OR (importe = 0 AND valor_hora IS NULL));

COMMIT;
