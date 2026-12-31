-- database/migrations/040_reponer_stock.sql
-- Etapa CO7 (D-054): un requerimiento para reponer stock no tiene intervención. Reaplicable.
-- Los permisos no cambian: los seis perfiles quedan como estaban. Con REPUESTOS_GESTIONAR se pide,
-- se recibe y se cancela lo que es para stock.
BEGIN;

-- 1. Sin intervención: es para stock
ALTER TABLE solicitudes_compra
    ALTER COLUMN intervencion_id DROP NOT NULL;
ALTER TABLE pedidos_repuesto
    ALTER COLUMN intervencion_id DROP NOT NULL;

COMMENT ON COLUMN solicitudes_compra.intervencion_id IS
    'La intervención que lo necesita. Nula: es para reponer stock (D-054).';
COMMENT ON COLUMN pedidos_repuesto.intervencion_id IS
    'La intervención que lo necesita. Nula: es para reponer stock (D-054).';

-- Sin intervención, solo un material del catálogo, que nunca queda unido a un uso
ALTER TABLE pedidos_repuesto
    DROP CONSTRAINT IF EXISTS ck_pedidos_repuesto_para_stock;
ALTER TABLE pedidos_repuesto
    ADD CONSTRAINT ck_pedidos_repuesto_para_stock
    CHECK (intervencion_id IS NOT NULL OR (tipo = 'MATERIAL' AND repuesto_id IS NOT NULL AND consumo_id IS NULL));

-- Y que lleve stock: está en otra tabla, así que lo mira un disparador, con la fila tomada
CREATE OR REPLACE FUNCTION trg_fn_pedido_para_stock() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.intervencion_id IS NULL AND NEW.repuesto_id IS NOT NULL THEN
        PERFORM 1 FROM repuestos r WHERE r.id = NEW.repuesto_id AND r.lleva_stock FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Un pedido para stock lleva un repuesto con control de stock'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'ck_pedidos_repuesto_lleva_stock', TABLE = 'pedidos_repuesto';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pedidos_repuesto_para_stock ON pedidos_repuesto;
CREATE TRIGGER trg_pedidos_repuesto_para_stock
    BEFORE INSERT OR UPDATE OF intervencion_id, repuesto_id ON pedidos_repuesto
    FOR EACH ROW EXECUTE FUNCTION trg_fn_pedido_para_stock();

-- 2. Lo que va llegando de un pedido para stock. Puede llegar en partes: el renglón no se parte, porque
-- es el mismo que ya se mandó a administración
CREATE TABLE IF NOT EXISTS pedido_recepciones (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pedido_id BIGINT NOT NULL REFERENCES pedidos_repuesto(id) ON DELETE CASCADE,
    cantidad NUMERIC(14,3) NOT NULL,
    movimiento_id BIGINT NOT NULL REFERENCES movimientos_stock(id),
    recibido_en TIMESTAMPTZ NOT NULL,
    registrado_por_usuario_id BIGINT NOT NULL REFERENCES usuarios(id),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE pedido_recepciones IS
    'Cada vez que llegó algo de un pedido para stock, con su ingreso (D-054). Un pedido de una intervención se recibe entero y no usa esta tabla.';

ALTER TABLE pedido_recepciones
    DROP CONSTRAINT IF EXISTS ck_pedido_recepciones_cantidad;
ALTER TABLE pedido_recepciones
    ADD CONSTRAINT ck_pedido_recepciones_cantidad CHECK (cantidad > 0);

CREATE INDEX IF NOT EXISTS idx_pedido_recepciones_pedido
    ON pedido_recepciones (pedido_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pedido_recepciones_movimiento
    ON pedido_recepciones (movimiento_id);

-- "El resto no viene": quién lo cerró y cuándo
ALTER TABLE pedidos_repuesto
    ADD COLUMN IF NOT EXISTS resto_no_viene_en TIMESTAMPTZ NULL;
ALTER TABLE pedidos_repuesto
    ADD COLUMN IF NOT EXISTS resto_no_viene_por_usuario_id BIGINT NULL REFERENCES usuarios(id);

ALTER TABLE pedidos_repuesto
    DROP CONSTRAINT IF EXISTS ck_pedidos_repuesto_resto;
ALTER TABLE pedidos_repuesto
    ADD CONSTRAINT ck_pedidos_repuesto_resto
    CHECK (
        (resto_no_viene_en IS NULL) = (resto_no_viene_por_usuario_id IS NULL)
        AND (resto_no_viene_en IS NULL OR (intervencion_id IS NULL AND estado = 'RECIBIDO'))
    );

-- 3. Un renglón de una factura que fue al stock por su requerimiento puede no tener repuesto: con
-- tipo_gasto REPUESTOS, falta decir cuál es; un flete o un servicio no lleva. Las dos restricciones
-- están también en la 036, que se reaplica en cada corrida.

ALTER TABLE renglon_asignaciones
    DROP CONSTRAINT IF EXISTS ck_renglon_asignaciones_stock;
ALTER TABLE renglon_asignaciones
    ADD CONSTRAINT ck_renglon_asignaciones_stock
    CHECK (estado <> 'STOCK' OR repuesto_id IS NOT NULL OR intervencion_id IS NULL);

-- Una persona también puede decir que es para stock
ALTER TABLE renglon_asignaciones
    DROP CONSTRAINT IF EXISTS ck_renglon_asignaciones_manual;
ALTER TABLE renglon_asignaciones
    ADD CONSTRAINT ck_renglon_asignaciones_manual
    CHECK (
        (manual = (usuario_id IS NOT NULL))
        AND (NOT manual OR estado IN ('ASIGNADO', 'STOCK', 'DESCARTADO'))
        AND (estado <> 'DESCARTADO' OR manual)
    );

COMMIT;
