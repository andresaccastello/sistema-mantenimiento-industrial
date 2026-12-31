# Modelo de datos inicial

Este modelo traduce los requerimientos de la tesis a una primera estructura relacional para PostgreSQL.

## Criterios

- Se mantiene una separación entre usuarios, perfiles y permisos.
- El legajo identifica al usuario que opera el sistema.
- Una máquina pertenece a un sector, y cada sector puede pertenecer a una planta.
- Cada máquina tiene criticidad y tipo de equipo provenientes de catálogos configurables con valor por omisión, además de marca y modelo (`modelo`).
- Toda intervención queda asociada a una máquina, a un plan preventivo (si corresponde), a un tipo y al usuario que la registró.
- Los estados de una intervención se conservan también en un historial para trazabilidad.
- Los repuestos utilizados quedan vinculados a la intervención con cantidad y costo aplicado.
- Se registran movimientos de stock para poder reconstruir ingresos, egresos y ajustes.
- Los planes preventivos se arman con tareas que vencen por calendario: cada N días, semanas, meses o años (D-021). Los disparadores por uso (horas, kilómetros, ciclos) quedan para la PV3.
- Los documentos almacenan metadatos y una clave de almacenamiento; la estrategia física de archivos se definirá por separado.
- Los reportes no requieren tablas propias en esta etapa: se obtendrán mediante consultas sobre el modelo operacional.

## Entidades principales

### perfiles
Define los perfiles funcionales del sistema.

Valores iniciales:
- ADMINISTRADOR
- RESPONSABLE_MANTENIMIENTO
- OPERARIO
- CONSULTA

### permisos
Catálogo de acciones autorizables. Incluye `usa_alcance` (`BOOLEAN NOT NULL DEFAULT FALSE`), que indica si el permiso admite alcance sectorial (`PROPIAS`, `SECTORES`, `TODAS`).

### perfil_permiso
Relación muchos-a-muchos entre perfiles y permisos.

### usuario_permiso
Excepciones individuales de permisos por usuario (`CONCEDER` o `DENEGAR`, `alcance`, `motivo`, `otorgado_por_usuario_id`). Prevalece sobre el perfil; `DENEGAR` tiene estricta prevalencia.

### auditoria_permisos
Registro inmutable de cambios sobre perfiles, roles y permisos de usuarios. Acciones admitidas: `USUARIO_CREADO`, `USUARIO_MODIFICADO`, `USUARIO_DESACTIVADO`, `USUARIO_REACTIVADO`, `PASSWORD_RESTABLECIDA`, `PASSWORD_CAMBIADA`, `PERFIL_CAMBIADO`, `SECTORES_CAMBIADOS`, `EXCEPCION_CREADA`, `EXCEPCION_MODIFICADA` y `EXCEPCION_ELIMINADA`.

### usuarios
Usuarios del sistema. El `legajo` es único. Incluye datos opcionales de contacto: `email` (validado por formato) y `telefono_whatsapp` (formato internacional E.164).

### notificacion_canales
Canales de salida configurables (`EMAIL`, `WHATSAPP`, `PUSH`). Registra si está activo y quién lo actualizó (`actualizado_por_usuario_id`).

### notificacion_envios
Bandeja de salida de avisos. Registra el canal, estado (`PENDIENTE`, `ENVIADO`, `DESCARTADO`, `ERROR`), `destino`, intentos, error, `proximo_intento_en` e índices parciales para procesamiento por lotes.

### notificacion_reglas
Matriz de reglas de aviso por canal y tipo de evento (`FALLA_REGISTRADA`, `INTERVENCION_ASIGNADA`, etc.). Define el modo de envío: `NUNCA`, `SOLO_ALTA` o `SIEMPRE`, junto con quién lo actualizó.

### plantas
Plantas o naves físicas de la empresa. Sin datos iniciales por omisión (una instalación con una sola planta no necesita cargar ninguna).

### sectores
Sectores físicos o funcionales donde se ubican las máquinas. Pueden asociarse opcionalmente a una planta (`planta_id`).

### criticidades
Catálogo configurable de niveles de criticidad de las máquinas (`codigo`, `nombre`, `orden`, `prioridad_alta`, `por_omision`, `activo`), con a lo sumo un nivel activo por omisión. Valores iniciales: `ALTA` (prioridad alta), `MEDIA` (por omisión) y `BAJA`. Siempre hay un valor por omisión activo; se cambia marcando otro (D-015).

### tipos_equipo
Catálogo configurable de tipos de equipo (`codigo`, `nombre`, `orden`, `por_omision`, `activo`), con a lo sumo un tipo activo por omisión. Valores iniciales: `MAQUINA` (por omisión), `VEHICULO`, `INSTALACION` y `HERRAMIENTA`. Siempre hay un valor por omisión activo; se cambia marcando otro (D-015).

### maquinas
Equipos industriales administrados por el sistema. Incluye sector (`sector_id`), criticidad (`criticidad_id`), tipo de equipo (`tipo_equipo_id`), código único opcional (`codigo`) y marca/modelo en texto libre (`modelo`).

### tipos_intervencion
Clasificación configurable de las intervenciones. Se cargan inicialmente CORRECTIVO y PREVENTIVO.

### intervenciones
Núcleo del sistema. Registra falla/necesidad, máquina, sector, responsable, estado, fechas, tiempos, costos y observaciones.

`fecha_falla` (`TIMESTAMPTZ NULL`, migración 032, D-043): la hora en que ocurrió la falla según quien la reportó. Solo las correctivas; las preventivas la dejan en NULL. Restricciones: `ck_intervenciones_fecha_falla` (`fecha_falla <= fecha_creacion`) y `ck_intervenciones_inicio_falla` (`fecha_inicio >= fecha_falla`). `fecha_creacion` sigue siendo la hora de registro. La espera y el tiempo total de `v_intervencion_tiempos` se cuentan desde `COALESCE(fecha_falla, fecha_creacion)`.

### historial_estados_intervencion
Registra los cambios de estado de una intervención.

### proveedores
Catálogo unificado de proveedores para compra de repuestos y servicios externos.

### repuestos
Catálogo y disponibilidad de repuestos, con control de stock opcional y proveedor habitual. `codigo_externo` (`VARCHAR(40)`, nulo, migración 034) es el código del artículo en el sistema contable: único sin distinguir mayúsculas ni espacios de los costados, como el de `proveedores`.

### repuesto_costos
Historial de costos unitarios de cada repuesto según alta, edición, ingreso, consumo o comprobante del sistema contable (`COMPROBANTE`, migración 036).

### intervencion_repuestos
Detalle de repuestos consumidos en una intervención, con soporte para anulación y devolución.

- `motivo_sin_pedido` (`VARCHAR(14)` nula, migración 034, D-046): por qué se cargó a mano, sin requerimiento: `YA_DISPONIBLE`, `COMPRA_URGENTE` u `OTRO` (con `CHECK`). Nulo en los usos que vienen de recibir un pedido o de marcar una tarea, y opcional en los repuestos que llevan stock (D-054).
- `costo_por_recibir` (booleano, `false` por omisión, migración 036, D-048): el costo del uso llega del sistema contable, en un renglón asignado a la intervención. Con la marca, `costo_unitario_aplicado` es 0 (con `CHECK`).

### intervencion_costos
Renglones de costo de una intervención que no son repuestos: mano de obra, servicio externo, transporte, otro y ajuste (D-019). No se editan: se anulan con motivo.

- `usuario_id`: la persona interna de un renglón `MANO_OBRA` (FK a `usuarios`, nulo).
- `proveedor_id`: el externo (FK a `proveedores`, nulo).
- `horas` (`numeric(8,2)`, nulo): solo en `MANO_OBRA`, mayores que 0.
- `valor_hora` (`numeric(14,2)`, nulo): solo con horas, desde 0; entonces `importe = round(horas * valor_hora, 2)`.

Un `MANO_OBRA` tiene horas y exactamente uno de `usuario_id` o `proveedor_id`. Un `AJUSTE` tiene importe distinto de 0 y motivo.

### pedidos_repuesto
Seguimiento de pedidos de repuestos asociados a una intervención, con estados de compra y recepción. Desde la migración 034 (D-046):

- `tipo`: `MATERIAL` o `SERVICIO`, no nulo, por omisión `MATERIAL`. Un `SERVICIO` es texto libre: `repuesto_id`, `movimiento_id` y `consumo_id` van en nulo.
- `solicitud_id`: la solicitud de compra en que se mandó (FK nula a `solicitudes_compra`, con índice). Un pedido va en una sola solicitud.

Desde la migración 040 (D-054):

- `intervencion_id` puede ser nula: es para reponer stock. Entonces es un `MATERIAL` con un repuesto que lleva stock y sin `consumo_id` (un `CHECK` y un disparador).
- `resto_no_viene_en` y `resto_no_viene_por_usuario_id` (FK), nulas las dos o ninguna: se cerró con menos de lo pedido.

### pedido_recepciones
Cada vez que llegó algo de un pedido para stock (D-054, migración 040). Un pedido de una intervención se recibe entero y no la usa.

- `pedido_id` (FK, con índice; se borra con él), `cantidad` (mayor que 0) y `movimiento_id` (FK única a `movimientos_stock`): su ingreso.
- `recibido_en`, `registrado_por_usuario_id` (FK) y `creado_en`.

### solicitudes_compra
Las solicitudes de compra que salen por mail a compras (D-046, migración 034). El `id` es el número de solicitud.

- `intervencion_id` (FK, con índice; nula si es para reponer stock, migración 040) y `creado_por_usuario_id` (FK), `creado_en`.
- `destino`: el email de compras (o de administración) del último envío; `responder_a` (nulo): el email de quien la pidió.
- `asunto`, `texto`, `html` y `csv` (no nulos): lo que se mandó, guardado al crearla; todo reenvío manda lo mismo, con la marca de reenvío arriba si ya había salido (8.2).
- `observacion` (nula, hasta 500).
- `estado_envio`: `PENDIENTE`, `ENVIADO` o `ERROR`, por omisión `PENDIENTE`; `intentos` (0 o más, cuenta los intentos fallidos), `ultimo_error`, `proximo_intento_en` y `enviado_en` (no nulo si es `ENVIADO`). Un índice parcial sobre las pendientes sirve al disparador.

### importaciones_costos
Cada archivo de costos que llega del sistema contable (D-047, migración 035), también el rechazado.

- `origen`: `ARCHIVO` (subido desde la pantalla) o `MAIL`; `nombre_archivo` (hasta 255) y `remitente` (nulo, hasta 254).
- `huella`: SHA-256 del archivo, 64 caracteres hexadecimales; `contenido`: el archivo como texto (nulo si pasa de 1 MB).
- `estado`: `IMPORTADA`, `CON_ERRORES` o `RECHAZADA`; las cantidades `nuevos`, `repetidos`, `distintos` y `con_error` (0 o más).
- `detalle` (`jsonb`): `renglones`, `sin_intervencion` y `total` de los nuevos, `errores` y `advertencias`.
- `creado_por_usuario_id` (FK nula: nulo si vino por mail) y `creado_en`, con índice.

### comprobantes_costo
Las facturas, notas de crédito y de débito y los remitos internos recibidos (D-047). No se editan ni se borran.

- `importacion_id` (FK, con índice): el archivo con que entró.
- `tipo` (`FC`, `ND`, `NC` o `RI`), `letra` (no nula, `''` por omisión), `punto_venta` y `numero` (0 o más), `fecha` (con índice).
- `proveedor_id` (FK nula): el proveedor con ese `codigo_externo`, si hay; `proveedor_codigo`, `proveedor_cuit` (no nulo, `''` o 11 dígitos) y `proveedor_nombre`, como vinieron.
- Clave única: `tipo` + `letra` + `punto_venta` + `numero` + `proveedor_cuit`.

### comprobante_renglones
Los renglones de un comprobante recibido (D-047).

- `comprobante_id` (FK) y `orden` (1 o más, único en el comprobante).
- `intervencion_numero` (nulo): el número como vino; `intervencion_id` (FK nula, con índice): solo si existe y no está eliminada.
- `requerimiento` (nulo), `repuesto_id` (FK nula: el repuesto con ese `codigo_externo`, si hay), `articulo_codigo` (como vino) y `descripcion`.
- `cantidad` (`numeric(14,3)`, distinta de 0), `costo_unitario` y `costo_total` (`numeric(14,2)`), en pesos y sin IVA.

### renglon_asignaciones
A dónde fue cada renglón recibido (D-048, migración 036). Una fila por renglón; se borra con él.

- `renglon_id` (clave primaria, FK a `comprobante_renglones`).
- `estado`: `ASIGNADO`, `PENDIENTE`, `STOCK` o `DESCARTADO`. Solo suma lo `ASIGNADO`.
- `motivo_pendiente`: solo en lo `PENDIENTE`: `SIN_PROCESAR`, `SIN_INTERVENCION`, `NO_COINCIDE`, `FACTURA_Y_REMITO`, `POSIBLE_REPETIDO` o `ESPERA_FACTURA`.
- `intervencion_id` (FK nula, con índice; no nula en lo `ASIGNADO`, nula en `SIN_INTERVENCION` y `NO_COINCIDE`) y `repuesto_id` (FK nula). Lo `STOCK` tiene su repuesto, salvo lo de un requerimiento para stock, que no tiene intervención: con `REPUESTOS`, falta decir cuál es (D-054).
- `tipo_gasto`: `REPUESTOS`, `SERVICIO_EXTERNO`, `TRANSPORTE` u `OTRO`.
- `manual` y `usuario_id` (FK nula): si lo decidió una persona, y quién. `motivo` (hasta 500): el del descarte, que es siempre de una persona.
- `actualizado_en`. Un índice parcial sirve a lo que está por revisar.

### v_gastos_intervencion (vista)
Cada cosa que suma en el costo de una intervención (D-048, migración 036), y el único lugar donde se suma. Una fila por cada uso y cada renglón de costo no anulados, y por cada renglón recibido `ASIGNADO`.

- `intervencion_id`; `origen` (`USO`, `COSTO` o `RECIBIDO`) y `origen_id`.
- `tipo`: `REPUESTOS`, `MANO_OBRA`, `SERVICIO_EXTERNO`, `TRANSPORTE`, `OTRO` o `AJUSTE`.
- `importe` y `fecha`: la del registro; en lo recibido, la del comprobante.
- `repuesto_id`, `proveedor_id`, `usuario_id`, `horas` y `cantidad`, cuando corresponden.

### movimientos_stock
Trazabilidad de ingresos, egresos, ajustes y devoluciones de stock, historizando el delta y el stock resultante.

### planes_mantenimiento
Planes preventivos de una máquina, armados con tareas (D-021). Una máquina puede tener varios.

- `maquina_id`: no cambia una vez creado el plan; la FK compuesta de las intervenciones (`fk_intervenciones_plan_maquina`) obliga a que el plan sea de la misma máquina.
- `responsable_usuario_id` (nulo): quien queda asignado a las intervenciones que se generan desde el plan.
- `nombre`, único en la máquina sin importar mayúsculas; `descripcion`, `activo`.
- `anticipacion_dias` (`integer`, de 0 a 90, por omisión 7): cuántos días antes una tarea pasa a "próxima".
- `creado_por_usuario_id`, `creado_en` y `actualizado_en`.

### plan_tareas
Las tareas de un plan, en su `orden` (único en el plan). Cada una tiene su `accion` y su `detalle`, un proveedor sugerido (`proveedor_id`, nulo) y al menos un criterio de vencimiento (D-023). No se borran: se desactivan.

- **Por fecha:** `frecuencia_valor` y `frecuencia_unidad` (`DIAS`, `SEMANAS`, `MESES` o `ANIOS`), hasta 10 años, y `primera_fecha`, cuándo vence por primera vez. Van los tres o ninguno.
- **Por uso:** `medidor_id`, un medidor de la misma máquina; `uso_cada` (mayor que 0), cada cuántas unidades; `uso_primera` (mayor o igual que 0), en qué valor vence la primera vez; y `uso_anticipacion` (de 0 a `uso_cada`), cuántas unidades antes pasa a "próxima". Van los cuatro o ninguno. `anticipacion_dias`, del plan, es solo para la fecha.

El estado de cada tarea no se guarda: lo calcula la vista `v_plan_tareas_estado`, con el "hoy" de la zona horaria de la instalación (`configuracion_sistema.zona_horaria`). Por fecha: última ejecución, próxima fecha, días que faltan y `estado_fecha`. Por uso: `lectura_actual` y `lectura_actual_en`, `ultimo_uso`, `proximo_uso`, `faltan_uso` y `estado_uso`, que también puede ser `SIN_LECTURA`. El `estado` es el más urgente de los dos: `INACTIVA`, `EN_CURSO`, `VENCIDA`, `PROXIMA`, `SIN_LECTURA` o `AL_DIA`, en ese orden.

### plan_tarea_repuestos
Los repuestos previstos de una tarea del plan, hasta 10 (D-022): `plan_tarea_id`, `repuesto_id` (único en la tarea), `cantidad` (`numeric(14,3)`, mayor que 0) y `orden`. No mueven stock.

### intervencion_tareas
Las tareas de una intervención preventiva, copiadas del plan al generarla (`orden`, `accion`, `detalle`, `fecha_programada`, `medidor_id` y `uso_programado`, la próxima fecha y la próxima por uso en ese momento), para que cambiar el plan después no cambie lo que se hizo. Tiene `fecha_programada`, `medidor_id` o los dos, y `uso_programado` va si y solo si va `medidor_id`. Una tarea del plan va una sola vez por intervención. `hecha` lleva quién (`hecha_por_usuario_id`) y cuándo (`hecha_en`); sin `hecha`, ninguno de los dos. `valor_medidor` es el valor del medidor al hacer la tarea: va si y solo si la tarea está hecha y tiene medidor. `observacion`, hasta 500 caracteres.

### intervencion_tarea_repuestos
Los repuestos previstos de una tarea en la intervención, copiados del plan al generarla (D-022): `intervencion_tarea_id`, `repuesto_id` (único en la tarea), `cantidad_prevista` (mayor que 0), `orden` y `consumo_id` (nulo, único), el consumo que se registró al confirmar.

### medidores
Los medidores de una máquina (D-023): `maquina_id`, `nombre` (hasta 60, único en la máquina sin importar mayúsculas), `unidad` (hasta 20, se escribe libre), `activo`, `creado_por_usuario_id`, `creado_en` y `actualizado_en`. No se borran: se desactivan.

### lecturas_medidor
Las lecturas acumuladas de un medidor: `medidor_id`, `valor` (`numeric(14,2)`, mayor o igual que 0), `registrada_en`, `registrada_por_usuario_id`, `origen` (`MANUAL` o `TAREA`), `intervencion_tarea_id` (va si y solo si el origen es `TAREA`) y `observacion` (hasta 200). Una lectura mal cargada se anula: `anulada_en`, `anulada_por_usuario_id` y `motivo_anulacion` van los tres o ninguno. La última vigente es la de mayor valor; a igual valor, la de mayor id.

### intervencion_fotos
Las fotos de una intervención (D-044, migración 033), en el almacenamiento de objetos: `intervencion_id` (con índice), `clave` (única, `intervenciones/<intervencion_id>/<uuid>.<ext>`), `nombre_archivo`, `tipo_mime` (`image/jpeg`, `image/png` o `image/webp`), `tamano_bytes` (mayor que 0), `estado` (`PENDIENTE` hasta que se confirma la subida, después `LISTO`), `creado_por_usuario_id` y `creado_en`. Hasta 5 por intervención, contando las pendientes. No van en la auditoría.

### configuracion_sistema
La configuración de la instalación, en una sola fila (`id` = 1). `compras_email` (`VARCHAR(150)`, nulo, migración 034) es el buzón al que llegan las solicitudes de compra, con el mismo formato que `proveedores.email`; vacío, la función queda apagada (D-046). `costos_remitentes` (`TEXT[]`, vacío por omisión, hasta 5, migración 037) son los emails que también pueden mandar los costos por mail, en minúscula (D-049).

### documentos
Metadatos de documentación asociada a máquinas o intervenciones.

## Relaciones principales

```text
PERFILES ──< USUARIOS
   │
   └──< PERFIL_PERMISO >── PERMISOS

PROVEEDORES ──< REPUESTOS ──< REPUESTO_COSTOS
     │              │
     │              ├──< MOVIMIENTOS_STOCK
     │              └──< INTERVENCION_REPUESTOS >── INTERVENCIONES
     │                                                    │
     └──< PEDIDOS_REPUESTO >──────────────────────────────┘

PLANTAS ──< SECTORES ──< MAQUINAS >── CRITICIDADES
                            │     └── TIPOS_EQUIPO
                            └──< INTERVENCIONES >── USUARIOS
                                        │
                                        ├──< HISTORIAL_ESTADOS_INTERVENCION
                                        ├──< INTERVENCION_REPUESTOS
                                        ├──< INTERVENCION_COSTOS
                                        ├──< PEDIDOS_REPUESTO >── SOLICITUDES_COMPRA
                                        ├──< SOLICITUDES_COMPRA
                                        ├──< INTERVENCION_TAREAS
                                        └──< DOCUMENTOS

MAQUINAS ──< PLANES_MANTENIMIENTO ──< INTERVENCIONES
                    │
                    └──< PLAN_TAREAS ──< INTERVENCION_TAREAS
                              │                  │
                              │                  └──< INTERVENCION_TAREA_REPUESTOS >── REPUESTOS
                              └──< PLAN_TAREA_REPUESTOS >── REPUESTOS
MAQUINAS ──< MEDIDORES ──< LECTURAS_MEDIDOR
                 ├──< PLAN_TAREAS
                 └──< INTERVENCION_TAREAS
MAQUINAS ──< DOCUMENTOS

IMPORTACIONES_COSTOS ──< COMPROBANTES_COSTO >── PROVEEDORES
                                │
                                └──< COMPROBANTE_RENGLONES >── INTERVENCIONES
                                                ├──────────── REPUESTOS
                                                └── RENGLON_ASIGNACIONES >── INTERVENCIONES, REPUESTOS
```

## Decisiones que quedan abiertas

- Estrategia definitiva de autenticación.
- Almacenamiento físico de archivos.
