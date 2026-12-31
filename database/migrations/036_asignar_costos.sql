-- database/migrations/036_asignar_costos.sql
-- Etapa CO3 (D-048): cada costo recibido del sistema contable, a su intervención. Reaplicable.
BEGIN;

-- 1. A qué intervención va cada renglón recibido, uno por renglón. Lo recibido no se edita (D-047, 10).
CREATE TABLE IF NOT EXISTS renglon_asignaciones (
    renglon_id BIGINT PRIMARY KEY REFERENCES comprobante_renglones(id) ON DELETE CASCADE,
    estado VARCHAR(10) NOT NULL,
    motivo_pendiente VARCHAR(16) NULL,
    intervencion_id BIGINT NULL REFERENCES intervenciones(id),
    repuesto_id BIGINT NULL REFERENCES repuestos(id),
    tipo_gasto VARCHAR(16) NOT NULL,
    manual BOOLEAN NOT NULL DEFAULT FALSE,
    motivo VARCHAR(500) NULL,
    usuario_id BIGINT NULL REFERENCES usuarios(id),
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE renglon_asignaciones IS
    'Cada renglón recibido del sistema contable, con su intervención, su repuesto y su tipo de gasto (D-048). Solo suma lo ASIGNADO. manual: lo decidió una persona (usuario_id).';

ALTER TABLE renglon_asignaciones
    DROP CONSTRAINT IF EXISTS ck_renglon_asignaciones_estado;
ALTER TABLE renglon_asignaciones
    ADD CONSTRAINT ck_renglon_asignaciones_estado
    CHECK (estado IN ('ASIGNADO', 'PENDIENTE', 'STOCK', 'DESCARTADO'));

ALTER TABLE renglon_asignaciones
    DROP CONSTRAINT IF EXISTS ck_renglon_asignaciones_tipo_gasto;
ALTER TABLE renglon_asignaciones
    ADD CONSTRAINT ck_renglon_asignaciones_tipo_gasto
    CHECK (tipo_gasto IN ('REPUESTOS', 'SERVICIO_EXTERNO', 'TRANSPORTE', 'OTRO'));

-- Lo pendiente dice por qué, y solo lo pendiente
ALTER TABLE renglon_asignaciones
    DROP CONSTRAINT IF EXISTS ck_renglon_asignaciones_pendiente;
ALTER TABLE renglon_asignaciones
    ADD CONSTRAINT ck_renglon_asignaciones_pendiente
    CHECK (
        CASE WHEN estado = 'PENDIENTE'
             THEN motivo_pendiente IS NOT NULL
                  AND motivo_pendiente IN ('SIN_PROCESAR', 'SIN_INTERVENCION', 'NO_COINCIDE', 'FACTURA_Y_REMITO', 'POSIBLE_REPETIDO', 'ESPERA_FACTURA')
             ELSE motivo_pendiente IS NULL
        END
    );

-- Lo asignado tiene intervención; lo que está sin intervención, o entre dos que no coinciden, no
ALTER TABLE renglon_asignaciones
    DROP CONSTRAINT IF EXISTS ck_renglon_asignaciones_intervencion;
ALTER TABLE renglon_asignaciones
    ADD CONSTRAINT ck_renglon_asignaciones_intervencion
    CHECK (
        (estado <> 'ASIGNADO' OR intervencion_id IS NOT NULL)
        AND (motivo_pendiente IS NULL OR motivo_pendiente NOT IN ('SIN_INTERVENCION', 'NO_COINCIDE') OR intervencion_id IS NULL)
    );

-- Lo que va al stock tiene su repuesto. Sin él, solo lo de un requerimiento para stock, que no tiene intervención (040)
ALTER TABLE renglon_asignaciones
    DROP CONSTRAINT IF EXISTS ck_renglon_asignaciones_stock;
ALTER TABLE renglon_asignaciones
    ADD CONSTRAINT ck_renglon_asignaciones_stock
    CHECK (estado <> 'STOCK' OR repuesto_id IS NOT NULL OR intervencion_id IS NULL);

-- Una persona asigna, manda al stock (040) o descarta, y queda quién; el descarte es siempre de una persona, con motivo
ALTER TABLE renglon_asignaciones
    DROP CONSTRAINT IF EXISTS ck_renglon_asignaciones_manual;
ALTER TABLE renglon_asignaciones
    ADD CONSTRAINT ck_renglon_asignaciones_manual
    CHECK (
        (manual = (usuario_id IS NOT NULL))
        AND (NOT manual OR estado IN ('ASIGNADO', 'STOCK', 'DESCARTADO'))
        AND (estado <> 'DESCARTADO' OR manual)
    );

ALTER TABLE renglon_asignaciones
    DROP CONSTRAINT IF EXISTS ck_renglon_asignaciones_motivo;
ALTER TABLE renglon_asignaciones
    ADD CONSTRAINT ck_renglon_asignaciones_motivo
    CHECK (
        CASE WHEN estado = 'DESCARTADO'
             THEN motivo IS NOT NULL AND char_length(btrim(motivo)) >= 5
             ELSE motivo IS NULL
        END
    );

CREATE INDEX IF NOT EXISTS idx_renglon_asignaciones_por_revisar
    ON renglon_asignaciones (renglon_id) WHERE estado = 'PENDIENTE';
CREATE INDEX IF NOT EXISTS idx_renglon_asignaciones_intervencion
    ON renglon_asignaciones (intervencion_id);

-- 2. Los renglones que ya estaban: por revisar, sin procesar. Salen con "Volver a automático"
INSERT INTO renglon_asignaciones (renglon_id, estado, motivo_pendiente, repuesto_id, tipo_gasto)
SELECT r.id, 'PENDIENTE', 'SIN_PROCESAR', r.repuesto_id,
       CASE WHEN r.repuesto_id IS NOT NULL OR r.articulo_codigo IS NOT NULL OR c.tipo = 'RI'
            THEN 'REPUESTOS' ELSE 'SERVICIO_EXTERNO' END
FROM comprobante_renglones r
JOIN comprobantes_costo c ON c.id = r.comprobante_id
WHERE NOT EXISTS (SELECT 1 FROM renglon_asignaciones a WHERE a.renglon_id = r.id)
ON CONFLICT (renglon_id) DO NOTHING;

-- 3. Un uso que espera su costo del sistema contable: hasta que llegue, vale 0
ALTER TABLE intervencion_repuestos
    ADD COLUMN IF NOT EXISTS costo_por_recibir BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN intervencion_repuestos.costo_por_recibir IS
    'El costo de este uso llega del sistema contable, en un renglón asignado a la intervención (D-048).';

ALTER TABLE intervencion_repuestos
    DROP CONSTRAINT IF EXISTS ck_intervencion_repuestos_costo_por_recibir;
ALTER TABLE intervencion_repuestos
    ADD CONSTRAINT ck_intervencion_repuestos_costo_por_recibir
    CHECK (NOT costo_por_recibir OR costo_unitario_aplicado = 0);

-- 4. El último costo de un repuesto también sale de un comprobante (2.5)
ALTER TABLE repuesto_costos
    DROP CONSTRAINT IF EXISTS ck_repuesto_costos_origen;
ALTER TABLE repuesto_costos
    ADD CONSTRAINT ck_repuesto_costos_origen
    CHECK (origen IN ('MIGRACION', 'ALTA', 'EDICION', 'INGRESO', 'CONSUMO', 'COMPROBANTE'));

-- 5. Los gastos de cada intervención, en una sola vista: es el único lugar donde se suman.
--    La usan recalcularCostosIntervencion y los reportes de costos, repuestos y evolución.
--    Una fila por cada cosa que suma: los usos de repuestos y los renglones de costo no anulados, y
--    los renglones recibidos asignados. Lo recibido, con la fecha del comprobante, a las 00:00 de la
--    zona de la instalación.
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
WHERE ic.anulado_en IS NULL
UNION ALL
SELECT a.intervencion_id,
       'RECIBIDO'::text,
       a.renglon_id,
       a.tipo_gasto::text,
       r.costo_total,
       (c.fecha::timestamp AT TIME ZONE COALESCE(
           (SELECT zona_horaria FROM configuracion_sistema WHERE id = 1),
           'America/Argentina/Buenos_Aires'
       )),
       a.repuesto_id,
       c.proveedor_id,
       NULL::bigint,
       NULL::numeric,
       r.cantidad::numeric
FROM renglon_asignaciones a
JOIN comprobante_renglones r ON r.id = a.renglon_id
JOIN comprobantes_costo c ON c.id = r.comprobante_id
WHERE a.estado = 'ASIGNADO';

COMMENT ON VIEW v_gastos_intervencion IS
    'Cada cosa que suma en el costo de una intervención (D-048). origen: USO (intervencion_repuestos) o COSTO (intervencion_costos), no anulados, por creado_en y registrado_en; o RECIBIDO (renglon_asignaciones ASIGNADO), por la fecha del comprobante.';

COMMIT;
