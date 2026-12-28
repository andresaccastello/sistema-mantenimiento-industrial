-- database/migrations/035_costos_recibidos.sql
-- Etapa CO2: los costos que llegan del sistema contable (D-047). Reaplicable.
-- Solo guarda lo que llegó: no cambia ningún costo, stock ni reporte.
BEGIN;

-- 1. Cada archivo recibido, también el rechazado (4.2)
CREATE TABLE IF NOT EXISTS importaciones_costos (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    origen VARCHAR(7) NOT NULL,
    nombre_archivo VARCHAR(255) NOT NULL,
    remitente VARCHAR(254) NULL,
    huella CHAR(64) NOT NULL,
    contenido TEXT NULL,
    estado VARCHAR(11) NOT NULL,
    nuevos INTEGER NOT NULL DEFAULT 0,
    repetidos INTEGER NOT NULL DEFAULT 0,
    distintos INTEGER NOT NULL DEFAULT 0,
    con_error INTEGER NOT NULL DEFAULT 0,
    detalle JSONB NOT NULL DEFAULT '{}'::jsonb,
    creado_por_usuario_id BIGINT NULL REFERENCES usuarios(id),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE importaciones_costos IS
    'Archivos de costos recibidos del sistema contable, con su resultado (D-047). contenido es nulo si se rechazó por pasar de 1 MB.';

CREATE INDEX IF NOT EXISTS idx_importaciones_costos_creado
    ON importaciones_costos (creado_en DESC, id DESC);

ALTER TABLE importaciones_costos
    DROP CONSTRAINT IF EXISTS ck_importaciones_costos_origen;
ALTER TABLE importaciones_costos
    ADD CONSTRAINT ck_importaciones_costos_origen CHECK (origen IN ('ARCHIVO', 'MAIL'));

ALTER TABLE importaciones_costos
    DROP CONSTRAINT IF EXISTS ck_importaciones_costos_estado;
ALTER TABLE importaciones_costos
    ADD CONSTRAINT ck_importaciones_costos_estado CHECK (estado IN ('IMPORTADA', 'CON_ERRORES', 'RECHAZADA'));

ALTER TABLE importaciones_costos
    DROP CONSTRAINT IF EXISTS ck_importaciones_costos_cantidades;
ALTER TABLE importaciones_costos
    ADD CONSTRAINT ck_importaciones_costos_cantidades
    CHECK (nuevos >= 0 AND repetidos >= 0 AND distintos >= 0 AND con_error >= 0);

ALTER TABLE importaciones_costos
    DROP CONSTRAINT IF EXISTS ck_importaciones_costos_huella;
ALTER TABLE importaciones_costos
    ADD CONSTRAINT ck_importaciones_costos_huella CHECK (huella ~ '^[0-9a-f]{64}$');

-- 2. Los comprobantes: no se importan dos veces (1.5). letra y proveedor_cuit no son nulos, con ''
--    por omisión, para que la clave única los compare.
CREATE TABLE IF NOT EXISTS comprobantes_costo (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    importacion_id BIGINT NOT NULL REFERENCES importaciones_costos(id),
    tipo VARCHAR(2) NOT NULL,
    letra VARCHAR(1) NOT NULL DEFAULT '',
    punto_venta INTEGER NOT NULL,
    numero BIGINT NOT NULL,
    fecha DATE NOT NULL,
    proveedor_id BIGINT NULL REFERENCES proveedores(id),
    proveedor_codigo VARCHAR(40) NULL,
    proveedor_cuit VARCHAR(11) NOT NULL DEFAULT '',
    proveedor_nombre VARCHAR(150) NULL,
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE comprobantes_costo IS
    'Facturas, notas de débito y de crédito, y remitos internos que llegaron del sistema contable (D-047).';

CREATE UNIQUE INDEX IF NOT EXISTS uq_comprobantes_costo_clave
    ON comprobantes_costo (tipo, letra, punto_venta, numero, proveedor_cuit);

CREATE INDEX IF NOT EXISTS idx_comprobantes_costo_importacion
    ON comprobantes_costo (importacion_id);

CREATE INDEX IF NOT EXISTS idx_comprobantes_costo_fecha
    ON comprobantes_costo (fecha DESC, id DESC);

ALTER TABLE comprobantes_costo
    DROP CONSTRAINT IF EXISTS ck_comprobantes_costo_tipo;
ALTER TABLE comprobantes_costo
    ADD CONSTRAINT ck_comprobantes_costo_tipo CHECK (tipo IN ('FC', 'ND', 'NC', 'RI'));

ALTER TABLE comprobantes_costo
    DROP CONSTRAINT IF EXISTS ck_comprobantes_costo_numeros;
ALTER TABLE comprobantes_costo
    ADD CONSTRAINT ck_comprobantes_costo_numeros CHECK (punto_venta >= 0 AND numero >= 0);

ALTER TABLE comprobantes_costo
    DROP CONSTRAINT IF EXISTS ck_comprobantes_costo_cuit;
ALTER TABLE comprobantes_costo
    ADD CONSTRAINT ck_comprobantes_costo_cuit CHECK (proveedor_cuit = '' OR proveedor_cuit ~ '^[0-9]{11}$');

-- 3. Los renglones, con el número de intervención como vino (1.6)
CREATE TABLE IF NOT EXISTS comprobante_renglones (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    comprobante_id BIGINT NOT NULL REFERENCES comprobantes_costo(id),
    orden INTEGER NOT NULL,
    intervencion_numero BIGINT NULL,
    intervencion_id BIGINT NULL REFERENCES intervenciones(id),
    requerimiento BIGINT NULL,
    repuesto_id BIGINT NULL REFERENCES repuestos(id),
    articulo_codigo VARCHAR(40) NULL,
    descripcion VARCHAR(200) NOT NULL,
    cantidad NUMERIC(14,3) NOT NULL,
    costo_unitario NUMERIC(14,2) NOT NULL,
    costo_total NUMERIC(14,2) NOT NULL
);

COMMENT ON TABLE comprobante_renglones IS
    'Renglones de los comprobantes de costo. intervencion_id solo si el número vino y es de una intervención vigente (D-047).';

CREATE UNIQUE INDEX IF NOT EXISTS uq_comprobante_renglones_orden
    ON comprobante_renglones (comprobante_id, orden);

CREATE INDEX IF NOT EXISTS idx_comprobante_renglones_intervencion
    ON comprobante_renglones (intervencion_id);

ALTER TABLE comprobante_renglones
    DROP CONSTRAINT IF EXISTS ck_comprobante_renglones_orden;
ALTER TABLE comprobante_renglones
    ADD CONSTRAINT ck_comprobante_renglones_orden CHECK (orden >= 1);

ALTER TABLE comprobante_renglones
    DROP CONSTRAINT IF EXISTS ck_comprobante_renglones_cantidad;
ALTER TABLE comprobante_renglones
    ADD CONSTRAINT ck_comprobante_renglones_cantidad CHECK (cantidad <> 0);

COMMIT;
