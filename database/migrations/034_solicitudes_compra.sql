-- database/migrations/034_solicitudes_compra.sql
-- Etapa CO1: la solicitud de compra por mail (D-046). Reaplicable.
BEGIN;

-- 1. La solicitud (sección 2). El id es el número de solicitud.
--    Asunto, texto, HTML y CSV se guardan al crearla: todo reenvío manda exactamente lo mismo (1.9).
CREATE TABLE IF NOT EXISTS solicitudes_compra (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    intervencion_id BIGINT NOT NULL REFERENCES intervenciones(id),
    destino VARCHAR(150) NOT NULL,
    responder_a VARCHAR(254) NULL,
    asunto TEXT NOT NULL,
    texto TEXT NOT NULL,
    html TEXT NOT NULL,
    csv TEXT NOT NULL,
    observacion VARCHAR(500) NULL,
    estado_envio VARCHAR(9) NOT NULL DEFAULT 'PENDIENTE',
    intentos INTEGER NOT NULL DEFAULT 0,
    ultimo_error TEXT NULL,
    proximo_intento_en TIMESTAMPTZ NULL,
    enviado_en TIMESTAMPTZ NULL,
    creado_por_usuario_id BIGINT NOT NULL REFERENCES usuarios(id),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE solicitudes_compra IS
    'Solicitudes de compra que salen por mail a compras, con el texto y el CSV como se mandaron (D-046).';

CREATE INDEX IF NOT EXISTS idx_solicitudes_compra_intervencion
    ON solicitudes_compra (intervencion_id);

-- Las pendientes, para el disparador
CREATE INDEX IF NOT EXISTS idx_solicitudes_compra_pendientes
    ON solicitudes_compra (creado_en)
    WHERE estado_envio = 'PENDIENTE';

ALTER TABLE solicitudes_compra
    DROP CONSTRAINT IF EXISTS ck_solicitudes_compra_estado_envio;
ALTER TABLE solicitudes_compra
    ADD CONSTRAINT ck_solicitudes_compra_estado_envio CHECK (estado_envio IN ('PENDIENTE', 'ENVIADO', 'ERROR'));

ALTER TABLE solicitudes_compra
    DROP CONSTRAINT IF EXISTS ck_solicitudes_compra_intentos;
ALTER TABLE solicitudes_compra
    ADD CONSTRAINT ck_solicitudes_compra_intentos CHECK (intentos >= 0);

ALTER TABLE solicitudes_compra
    DROP CONSTRAINT IF EXISTS ck_solicitudes_compra_enviado;
ALTER TABLE solicitudes_compra
    ADD CONSTRAINT ck_solicitudes_compra_enviado CHECK (estado_envio <> 'ENVIADO' OR enviado_en IS NOT NULL);

-- 2. Los pedidos: a qué solicitud fueron, y si son un material o un servicio de un tercero
ALTER TABLE pedidos_repuesto
    ADD COLUMN IF NOT EXISTS solicitud_id BIGINT NULL REFERENCES solicitudes_compra(id);

CREATE INDEX IF NOT EXISTS idx_pedidos_repuesto_solicitud
    ON pedidos_repuesto (solicitud_id);

ALTER TABLE pedidos_repuesto
    ADD COLUMN IF NOT EXISTS tipo VARCHAR(8) NOT NULL DEFAULT 'MATERIAL';

ALTER TABLE pedidos_repuesto
    DROP CONSTRAINT IF EXISTS ck_pedidos_repuesto_tipo;
ALTER TABLE pedidos_repuesto
    ADD CONSTRAINT ck_pedidos_repuesto_tipo CHECK (tipo IN ('MATERIAL', 'SERVICIO'));

-- Un servicio nunca entra al stock ni se carga como repuesto usado (1.4)
ALTER TABLE pedidos_repuesto
    DROP CONSTRAINT IF EXISTS ck_pedidos_repuesto_servicio;
ALTER TABLE pedidos_repuesto
    ADD CONSTRAINT ck_pedidos_repuesto_servicio CHECK (
        tipo <> 'SERVICIO' OR (repuesto_id IS NULL AND movimiento_id IS NULL AND consumo_id IS NULL)
    );

-- 3. El código del repuesto en el sistema contable, único igual que el del proveedor (026)
ALTER TABLE repuestos
    ADD COLUMN IF NOT EXISTS codigo_externo VARCHAR(40) NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_repuestos_codigo_externo
    ON repuestos (upper(trim(codigo_externo)))
    WHERE codigo_externo IS NOT NULL;

-- 4. El email de compras. Vacío: la función queda apagada (1.2)
ALTER TABLE configuracion_sistema
    ADD COLUMN IF NOT EXISTS compras_email VARCHAR(150) NULL;

ALTER TABLE configuracion_sistema
    DROP CONSTRAINT IF EXISTS ck_configuracion_compras_email;
ALTER TABLE configuracion_sistema
    ADD CONSTRAINT ck_configuracion_compras_email
    CHECK (compras_email IS NULL OR compras_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');

-- 5. Por qué un uso se cargó a mano, sin requerimiento (8.3). Nulo en los que vienen de recibir
--    un pedido o de marcar una tarea, y en los de antes.
ALTER TABLE intervencion_repuestos
    ADD COLUMN IF NOT EXISTS motivo_sin_pedido VARCHAR(14) NULL;

ALTER TABLE intervencion_repuestos
    DROP CONSTRAINT IF EXISTS ck_intervencion_repuestos_motivo_sin_pedido;
ALTER TABLE intervencion_repuestos
    ADD CONSTRAINT ck_intervencion_repuestos_motivo_sin_pedido
    CHECK (motivo_sin_pedido IS NULL OR motivo_sin_pedido IN ('YA_DISPONIBLE', 'COMPRA_URGENTE', 'OTRO'));

COMMIT;
