-- database/migrations/038_servicios_de_terceros.sql
-- Etapa CO5: los trabajos de terceros van por requerimiento (D-051). Reaplicable.
-- Los permisos no cambian: los seis perfiles quedan como estaban.
BEGIN;

-- 1. Quién hizo el servicio: del catálogo o un texto libre. El proveedor sugerido (proveedor_id)
-- no se pisa, y la fecha es recibido_en.
ALTER TABLE pedidos_repuesto
    ADD COLUMN IF NOT EXISTS realizado_por_id BIGINT NULL REFERENCES proveedores(id);

ALTER TABLE pedidos_repuesto
    ADD COLUMN IF NOT EXISTS realizado_por_texto VARCHAR(150) NULL;

ALTER TABLE pedidos_repuesto
    DROP CONSTRAINT IF EXISTS ck_pedidos_repuesto_realizado;
ALTER TABLE pedidos_repuesto
    ADD CONSTRAINT ck_pedidos_repuesto_realizado
    CHECK (
        num_nonnulls(realizado_por_id, realizado_por_texto) = 0
        OR (
            num_nonnulls(realizado_por_id, realizado_por_texto) = 1
            AND tipo = 'SERVICIO'
            AND estado = 'RECIBIDO'
        )
    );

-- 2. Las horas de ese servicio: un renglón de mano de obra unido a su pedido. Estas dos columnas y
-- ck_intervencion_costos_mo_persona están también en la 017, que se reaplica en cada corrida.
ALTER TABLE intervencion_costos
    ADD COLUMN IF NOT EXISTS pedido_id BIGINT NULL REFERENCES pedidos_repuesto(id);

ALTER TABLE intervencion_costos
    ADD COLUMN IF NOT EXISTS proveedor_texto VARCHAR(150) NULL;

ALTER TABLE intervencion_costos
    DROP CONSTRAINT IF EXISTS ck_intervencion_costos_mo_persona;
ALTER TABLE intervencion_costos
    ADD CONSTRAINT ck_intervencion_costos_mo_persona
    CHECK (
        tipo <> 'MANO_OBRA'
        OR (
            horas IS NOT NULL
            AND num_nonnulls(usuario_id, proveedor_id, proveedor_texto) = 1
            AND (proveedor_texto IS NULL OR pedido_id IS NOT NULL)
        )
    );

-- Lo unido a un pedido son horas de un tercero, sin importe: el costo llega con la factura (D-048).
ALTER TABLE intervencion_costos
    DROP CONSTRAINT IF EXISTS ck_intervencion_costos_pedido;
ALTER TABLE intervencion_costos
    ADD CONSTRAINT ck_intervencion_costos_pedido
    CHECK (
        (pedido_id IS NULL AND proveedor_texto IS NULL)
        OR (pedido_id IS NOT NULL AND tipo = 'MANO_OBRA' AND usuario_id IS NULL AND importe = 0)
    );

-- Un solo renglón de horas vigente por servicio: corregirlas anula uno y crea otro.
CREATE UNIQUE INDEX IF NOT EXISTS uq_intervencion_costos_pedido
    ON intervencion_costos (pedido_id)
    WHERE pedido_id IS NOT NULL AND anulado_en IS NULL;

COMMENT ON COLUMN pedidos_repuesto.realizado_por_id IS
    'Quién hizo el servicio, si está en el catálogo (D-051).';
COMMENT ON COLUMN pedidos_repuesto.realizado_por_texto IS
    'Quién hizo el servicio, si no está en el catálogo (D-051).';
COMMENT ON COLUMN intervencion_costos.pedido_id IS
    'El servicio de terceros al que corresponden las horas (D-051).';
COMMENT ON COLUMN intervencion_costos.proveedor_texto IS
    'Quién trabajó, si no está en el catálogo. Solo en las horas de un servicio (D-051).';

COMMIT;
