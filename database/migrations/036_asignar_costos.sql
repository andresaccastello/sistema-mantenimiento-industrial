-- database/migrations/036_asignar_costos.sql
-- Etapa CO3 (D-048): cada costo recibido del sistema contable, a su intervención. Reaplicable.
BEGIN;

-- 1. Los gastos de cada intervención, en una sola vista: es el único lugar donde se suman.
--    La usan recalcularCostosIntervencion y los reportes de costos, repuestos y evolución.
--    Una fila por cada cosa que suma: los usos de repuestos y los renglones de costo no anulados.
DROP VIEW IF EXISTS v_gastos_intervencion;

CREATE VIEW v_gastos_intervencion AS
SELECT ir.intervencion_id,
       'USO'::text AS origen,
       ir.id AS origen_id,
       'REPUESTOS'::text AS tipo,
       ROUND(ir.cantidad * ir.costo_unitario_aplicado, 2) AS importe,
       ir.creado_en AS fecha,
       ir.repuesto_id,
       NULL::bigint AS proveedor_id,
       NULL::bigint AS usuario_id,
       NULL::numeric AS horas,
       ir.cantidad::numeric AS cantidad
FROM intervencion_repuestos ir
WHERE ir.anulado_en IS NULL
UNION ALL
SELECT ic.intervencion_id,
       'COSTO'::text,
       ic.id,
       ic.tipo::text,
       ic.importe,
       ic.registrado_en,
       NULL::bigint,
       ic.proveedor_id,
       ic.usuario_id,
       ic.horas::numeric,
       NULL::numeric
FROM intervencion_costos ic
WHERE ic.anulado_en IS NULL;

COMMENT ON VIEW v_gastos_intervencion IS
    'Cada cosa que suma en el costo de una intervención (D-048): origen USO (intervencion_repuestos) o COSTO (intervencion_costos), no anulados. fecha es creado_en o registrado_en.';

COMMIT;
