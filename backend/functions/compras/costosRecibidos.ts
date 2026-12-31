import { Hono, type MiddlewareHandler } from 'hono';
import { pool } from '../db.ts';
import { jwtVerify, dbVerify, requirePermission } from '../middleware.ts';
import { ErrorNegocio, responderError } from '../intervenciones/errores.ts';
import { getUsuarioContext } from '../preventivos/comun.ts';
import { parseEnteroTexto } from '../validations.ts';
import { estadoCompras } from './comun.ts';
import { importarCostos } from './importarCostos.ts';
import { TIPOS_COMPROBANTE } from './leerCostos.ts';
import { ESTADOS_ASIGNACION } from './asignarCostos.ts';
import {
  SQL_ASIGNACION_COLUMNAS,
  SQL_ASIGNACION_JOINS,
  armarAsignacion,
  costosPorRevisar,
  decidirRenglon,
  opcionesRenglon,
  volverAAutomatico,
} from './revisarCostos.ts';

/**
 * Etapa CO2, 4 (D-047): los costos recibidos del sistema contable, en /api/costos-recibidos.
 * - POST /importaciones (CONFIGURACION_GESTIONAR): sube un archivo; con ?simular=true no guarda nada.
 * - GET  /importaciones, GET /importaciones/:id y GET /comprobantes (REPUESTOS_GESTIONAR).
 * Etapa CO3, 3 y 5.4 (D-048), en revisarCostos.ts:
 * - GET /por-revisar y GET /renglones/:id/opciones (REPUESTOS_GESTIONAR);
 * - PUT y DELETE /renglones/:id/asignacion (COSTOS_REGISTRAR y REPUESTOS_GESTIONAR).
 * Con la función apagada (como la CO1), todo da 409 COMPRAS_NO_CONFIGURADO.
 */
const costosRecibidosApp = new Hono();

costosRecibidosApp.use('*', jwtVerify, dbVerify);

const noConfigurado = () =>
  new ErrorNegocio(409, 'COMPRAS_NO_CONFIGURADO', 'Los requerimientos de materiales no están configurados');
const invalido = (mensaje: string, campo?: string) =>
  new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje, campo ? { campo } : undefined);

async function exigirHabilitada() {
  if (!(await estadoCompras()).habilitado) throw noConfigurado();
}

/** limit (1 a 100, por omisión 20) y offset (0 o más). */
function paginacion(c: any): { limit: number; offset: number } {
  const rawLimit = c.req.query('limit');
  const rawOffset = c.req.query('offset');
  const limit = rawLimit === undefined ? 20 : parseEnteroTexto(rawLimit, 1);
  const offset = rawOffset === undefined ? 0 : parseEnteroTexto(rawOffset, 0);
  if (limit === null || limit > 100) throw invalido('limit tiene que ser un entero entre 1 y 100', 'limit');
  if (offset === null) throw invalido('offset tiene que ser un entero mayor o igual a 0', 'offset');
  return { limit, offset };
}

/** "true" o "false", como texto de la consulta; ausente, el valor por omisión. */
function booleanoConsulta(valor: string | undefined, campo: string): boolean {
  if (valor === undefined) return false;
  if (valor === 'true') return true;
  if (valor === 'false') return false;
  throw invalido(`${campo} tiene que ser true o false`, campo);
}

function fechaConsulta(valor: string | undefined, campo: string): string | null {
  if (valor === undefined || valor === '') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!m || !d || d.getUTCDate() !== Number(m[3]) || d.getUTCMonth() !== Number(m[2]) - 1) {
    throw invalido(`${campo} tiene que ser una fecha AAAA-MM-DD`, campo);
  }
  return valor;
}

/** Con la función apagada, 409. */
const siHabilitada: MiddlewareHandler = async (c, next) => {
  try {
    await exigirHabilitada();
  } catch (err) {
    return responderError(c, err);
  }
  await next();
};

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

const SQL_IMPORTACION = `
  SELECT ic.id, ic.origen, ic.nombre_archivo, ic.remitente, ic.huella, ic.estado,
         ic.nuevos, ic.repetidos, ic.distintos, ic.con_error, ic.detalle, ic.creado_en,
         u.id AS u_id, u.nombre AS u_nombre, u.apellido AS u_apellido
  FROM importaciones_costos ic
  LEFT JOIN usuarios u ON u.id = ic.creado_por_usuario_id
`;

function armarImportacion(row: any, conDetalle: boolean) {
  const detalle = row.detalle ?? {};
  return {
    id: Number(row.id),
    origen: row.origen,
    nombre_archivo: row.nombre_archivo,
    remitente: row.remitente ?? null,
    estado: row.estado,
    nuevos: Number(row.nuevos),
    repetidos: Number(row.repetidos),
    distintos: Number(row.distintos),
    con_error: Number(row.con_error),
    renglones: Number(detalle.renglones ?? 0),
    sin_intervencion: Number(detalle.sin_intervencion ?? 0),
    asignados: Number(detalle.asignados ?? 0),
    por_revisar: Number(detalle.por_revisar ?? 0),
    al_stock: Number(detalle.al_stock ?? 0),
    total: Number(detalle.total ?? 0),
    creado_en: iso(row.creado_en),
    creado_por: row.u_id ? { id: Number(row.u_id), nombre: row.u_nombre, apellido: row.u_apellido } : null,
    ...(conDetalle
      ? {
          huella: String(row.huella).trim(),
          errores: Array.isArray(detalle.errores) ? detalle.errores : [],
          advertencias: Array.isArray(detalle.advertencias) ? detalle.advertencias : [],
        }
      : {}),
  };
}

// POST /importaciones
costosRecibidosApp.post('/importaciones', requirePermission('CONFIGURACION_GESTIONAR'), async (c) => {
  try {
    await exigirHabilitada();
    const simular = booleanoConsulta(c.req.query('simular'), 'simular');
    let archivo: unknown;
    try {
      archivo = (await c.req.parseBody())['archivo'];
    } catch {
      throw invalido('Mandá el archivo como multipart/form-data, en el campo archivo', 'archivo');
    }
    if (!(archivo instanceof File)) throw invalido('Mandá el archivo como multipart/form-data, en el campo archivo', 'archivo');
    const bytes = new Uint8Array(await archivo.arrayBuffer());
    const usuario = getUsuarioContext(c);
    const resultado = await importarCostos(pool, {
      bytes,
      nombreArchivo: archivo.name || 'costos.csv',
      origen: 'ARCHIVO',
      usuarioId: usuario.id,
      simular,
    });
    return c.json(resultado, simular ? 200 : 201);
  } catch (err) {
    return responderError(c, err);
  }
});

// GET /importaciones
costosRecibidosApp.get('/importaciones', requirePermission('REPUESTOS_GESTIONAR'), async (c) => {
  try {
    await exigirHabilitada();
    const { limit, offset } = paginacion(c);
    const total = await pool.query('SELECT count(*)::int AS n FROM importaciones_costos');
    const res = await pool.query(`${SQL_IMPORTACION} ORDER BY ic.creado_en DESC, ic.id DESC LIMIT $1 OFFSET $2`, [limit, offset]);
    return c.json({ total: Number(total.rows[0].n), importaciones: res.rows.map((r) => armarImportacion(r, false)) });
  } catch (err) {
    return responderError(c, err);
  }
});

// GET /importaciones/:id
costosRecibidosApp.get('/importaciones/:id', requirePermission('REPUESTOS_GESTIONAR'), async (c) => {
  try {
    await exigirHabilitada();
    const id = parseEnteroTexto(c.req.param('id'), 1);
    const noExiste = () => new ErrorNegocio(404, 'IMPORTACION_NO_ENCONTRADA', 'El archivo no existe');
    if (id === null) throw noExiste();
    const res = await pool.query(`${SQL_IMPORTACION} WHERE ic.id = $1`, [id]);
    if (res.rows.length === 0) throw noExiste();
    return c.json(armarImportacion(res.rows[0], true));
  } catch (err) {
    return responderError(c, err);
  }
});

/** Un renglón sin intervención válida: sin número, con uno que no existe o de una eliminada. Lo que es para stock no la lleva (D-054). */
const SQL_SIN_INTERVENCION = `
  EXISTS (
    SELECT 1 FROM comprobante_renglones rs
    LEFT JOIN intervenciones iv ON iv.id = rs.intervencion_id
    WHERE rs.comprobante_id = cc.id AND (rs.intervencion_id IS NULL OR iv.eliminado_en IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM solicitudes_compra ss WHERE ss.id = rs.requerimiento AND ss.intervencion_id IS NULL)
  )`;

// GET /comprobantes
costosRecibidosApp.get('/comprobantes', requirePermission('REPUESTOS_GESTIONAR'), async (c) => {
  try {
    await exigirHabilitada();
    const { limit, offset } = paginacion(c);
    const desde = fechaConsulta(c.req.query('desde'), 'desde');
    const hasta = fechaConsulta(c.req.query('hasta'), 'hasta');
    if (desde && hasta && desde > hasta) throw invalido('desde no puede ser posterior a hasta', 'desde');
    const rawTipo = c.req.query('tipo');
    if (rawTipo !== undefined && rawTipo !== '' && !(TIPOS_COMPROBANTE as readonly string[]).includes(rawTipo)) {
      throw invalido('tipo tiene que ser FC, ND, NC o RI', 'tipo');
    }
    const tipo = rawTipo || null;
    const rawIntervencion = c.req.query('intervencion');
    let intervencion: number | null = null;
    if (rawIntervencion !== undefined && rawIntervencion !== '') {
      intervencion = parseEnteroTexto(rawIntervencion, 1);
      if (intervencion === null) throw invalido('intervencion tiene que ser un número de intervención', 'intervencion');
    }
    // CO6, 1.6: los de un requerimiento
    const rawRequerimiento = c.req.query('requerimiento');
    let requerimiento: number | null = null;
    if (rawRequerimiento !== undefined && rawRequerimiento !== '') {
      requerimiento = parseEnteroTexto(rawRequerimiento, 1);
      if (requerimiento === null) throw invalido('requerimiento tiene que ser un número de requerimiento', 'requerimiento');
    }
    const rawEstado = c.req.query('estado');
    if (rawEstado !== undefined && rawEstado !== '' && !(ESTADOS_ASIGNACION as readonly string[]).includes(rawEstado)) {
      throw invalido(`estado tiene que ser ${ESTADOS_ASIGNACION.join(', ')}`, 'estado');
    }
    const estado = rawEstado || null;
    const sinIntervencion = booleanoConsulta(c.req.query('sin_intervencion'), 'sin_intervencion');

    const condiciones: string[] = [];
    const params: unknown[] = [];
    if (desde) {
      params.push(desde);
      condiciones.push(`cc.fecha >= $${params.length}::date`);
    }
    if (hasta) {
      params.push(hasta);
      condiciones.push(`cc.fecha <= $${params.length}::date`);
    }
    if (tipo) {
      params.push(tipo);
      condiciones.push(`cc.tipo = $${params.length}`);
    }
    if (intervencion !== null) {
      params.push(intervencion);
      condiciones.push(
        `EXISTS (
           SELECT 1 FROM comprobante_renglones ri LEFT JOIN renglon_asignaciones ra ON ra.renglon_id = ri.id
           WHERE ri.comprobante_id = cc.id AND (ri.intervencion_numero = $${params.length} OR ra.intervencion_id = $${params.length}
             -- CO4: también lo de sus requerimientos, aunque diga otro número
             OR ri.requerimiento IN (SELECT s.id FROM solicitudes_compra s WHERE s.intervencion_id = $${params.length}))
         )`
      );
    }
    if (requerimiento !== null) {
      params.push(requerimiento);
      condiciones.push(
        `EXISTS (SELECT 1 FROM comprobante_renglones rq WHERE rq.comprobante_id = cc.id AND rq.requerimiento = $${params.length})`
      );
    }
    if (estado) {
      params.push(estado);
      condiciones.push(
        `EXISTS (
           SELECT 1 FROM comprobante_renglones re JOIN renglon_asignaciones ra ON ra.renglon_id = re.id
           WHERE re.comprobante_id = cc.id AND (ra.estado = $${params.length}
             -- D-054: "falta decir qué repuesto es" no frena nada, pero se resuelve en el mismo lugar
             ${estado === 'PENDIENTE' ? `OR (ra.estado = 'STOCK' AND ra.repuesto_id IS NULL AND ra.tipo_gasto = 'REPUESTOS')` : ''})
         )`
      );
    }
    if (sinIntervencion) condiciones.push(SQL_SIN_INTERVENCION);
    const where = condiciones.length > 0 ? `WHERE ${condiciones.join(' AND ')}` : '';

    const total = await pool.query(`SELECT count(*)::int AS n FROM comprobantes_costo cc ${where}`, params);
    const res = await pool.query(
      `SELECT cc.id, cc.importacion_id, cc.tipo, cc.letra, cc.punto_venta, cc.numero, to_char(cc.fecha, 'YYYY-MM-DD') AS fecha,
              cc.proveedor_id, p.nombre AS proveedor_sistema_nombre, cc.proveedor_codigo, cc.proveedor_cuit, cc.proveedor_nombre,
              cc.creado_en
       FROM comprobantes_costo cc
       LEFT JOIN proveedores p ON p.id = cc.proveedor_id
       ${where}
       ORDER BY cc.fecha DESC, cc.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    const ids = res.rows.map((r) => Number(r.id));
    const renglones =
      ids.length === 0
        ? []
        : (
            await pool.query(
              `SELECT r.id, r.comprobante_id, r.orden, r.intervencion_numero, r.intervencion_id, r.requerimiento,
                      r.repuesto_id, rep.codigo AS repuesto_codigo, rep.nombre AS repuesto_nombre,
                      r.articulo_codigo, r.descripcion, r.cantidad, r.costo_unitario, r.costo_total,
                      iv.eliminado_en AS iv_eliminado_en,
                      (r.intervencion_id IS NULL AND r.intervencion_numero IS NOT NULL
                        AND EXISTS (SELECT 1 FROM intervenciones ix WHERE ix.id = r.intervencion_numero AND ix.eliminado_en IS NOT NULL)) AS numero_eliminada,
                      ${SQL_ASIGNACION_COLUMNAS}
               FROM comprobante_renglones r
               ${SQL_ASIGNACION_JOINS}
               LEFT JOIN intervenciones iv ON iv.id = r.intervencion_id
               LEFT JOIN repuestos rep ON rep.id = r.repuesto_id
               WHERE r.comprobante_id = ANY($1::bigint[])
               ORDER BY r.comprobante_id, r.orden`,
              [ids]
            )
          ).rows;

    // D-054: los comprobantes con un renglón que tendría que tener intervención y no la tiene
    const conSinIntervencion = new Set<number>();
    const porComprobante = new Map<number, any[]>();
    for (const r of renglones) {
      const cid = Number(r.comprobante_id);
      let estado: 'VALIDA' | 'SIN_NUMERO' | 'NO_EXISTE' | 'ELIMINADA';
      if (r.intervencion_numero === null) estado = 'SIN_NUMERO';
      else if (r.intervencion_id !== null) estado = r.iv_eliminado_en === null ? 'VALIDA' : 'ELIMINADA';
      else estado = r.numero_eliminada ? 'ELIMINADA' : 'NO_EXISTE';
      if (estado !== 'VALIDA' && !r.a_req_stock) conSinIntervencion.add(cid);
      const item = {
        id: Number(r.id),
        orden: Number(r.orden),
        intervencion_numero: r.intervencion_numero === null ? null : Number(r.intervencion_numero),
        intervencion_id: estado === 'VALIDA' ? Number(r.intervencion_id) : null,
        intervencion_estado: estado,
        requerimiento: r.requerimiento === null ? null : Number(r.requerimiento),
        repuesto: r.repuesto_id === null ? null : { id: Number(r.repuesto_id), codigo: r.repuesto_codigo, nombre: r.repuesto_nombre },
        articulo_codigo: r.articulo_codigo ?? null,
        descripcion: r.descripcion,
        cantidad: Number(r.cantidad),
        costo_unitario: Number(r.costo_unitario),
        costo_total: Number(r.costo_total),
        asignacion: armarAsignacion(r),
      };
      const lista = porComprobante.get(cid);
      if (lista) lista.push(item);
      else porComprobante.set(cid, [item]);
    }

    const comprobantes = res.rows.map((row) => {
      const items = porComprobante.get(Number(row.id)) ?? [];
      const centavos = items.reduce((suma, r) => suma + Math.round(r.costo_total * 100), 0);
      const intervenciones = [...new Set(items.filter((r) => r.intervencion_id !== null).map((r) => r.intervencion_id as number))].sort(
        (a, b) => a - b
      );
      return {
        id: Number(row.id),
        importacion_id: Number(row.importacion_id),
        tipo: row.tipo,
        letra: row.letra || null,
        punto_venta: Number(row.punto_venta),
        numero: Number(row.numero),
        fecha: row.fecha,
        proveedor: row.proveedor_id === null ? null : { id: Number(row.proveedor_id), nombre: row.proveedor_sistema_nombre },
        proveedor_codigo: row.proveedor_codigo ?? null,
        proveedor_cuit: row.proveedor_cuit || null,
        proveedor_nombre: row.proveedor_nombre ?? null,
        total: centavos / 100,
        intervenciones,
        sin_intervencion: conSinIntervencion.has(Number(row.id)),
        renglones: items,
        creado_en: iso(row.creado_en),
      };
    });
    return c.json({ total: Number(total.rows[0].n), comprobantes });
  } catch (err) {
    return responderError(c, err);
  }
});

// CO3: revisar lo recibido
costosRecibidosApp.get('/por-revisar', requirePermission('REPUESTOS_GESTIONAR'), siHabilitada, costosPorRevisar);
costosRecibidosApp.get('/renglones/:id/opciones', requirePermission('REPUESTOS_GESTIONAR'), siHabilitada, opcionesRenglon);
const revisar = [requirePermission('REPUESTOS_GESTIONAR'), requirePermission('COSTOS_REGISTRAR'), siHabilitada] as const;
costosRecibidosApp.put('/renglones/:id/asignacion', ...revisar, decidirRenglon);
costosRecibidosApp.delete('/renglones/:id/asignacion', ...revisar, volverAAutomatico);

export default costosRecibidosApp;
