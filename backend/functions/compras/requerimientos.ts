import { Hono } from 'hono';
import { pool } from '../db.ts';
import { dbVerify, jwtVerify, requirePermission } from '../middleware.ts';
import { ErrorNegocio, responderError } from '../intervenciones/errores.ts';
import { puedeVerIntervencion, type UsuarioVisibilidad } from '../intervenciones/visibilidad.ts';
import { getUsuarioContext } from '../preventivos/comun.ts';
import { parseIdRuta } from '../repuestos/validaciones.ts';
import { parseEnteroTexto } from '../validations.ts';
import { SQL_PEDIDO, armarPedidoRespuesta, permisosPedidos } from '../intervencionRepuestos.ts';
import { ESTADOS_PARA_REENVIAR, estadoCompras, noConfigurado } from './comun.ts';
import { SQL_SIN_FACTURA, costosDeSolicitudes } from './recibidos.ts';
import requerimientosStockApp from './requerimientosStock.ts';
import { SQL_SOLICITUD, armarSolicitud } from './solicitudes.ts';

/**
 * Etapa CO6 (D-052): la pantalla de Requerimientos. Un pedido es un renglón de un requerimiento.
 * - GET /api/requerimientos: el listado paginado, con `filtro` y `q`, y lo que todavía no se mandó.
 * - GET /api/requerimientos/:id: uno, con todos sus renglones.
 * Con REPUESTOS_GESTIONAR, como "Pedidos", y solo de las intervenciones que la persona puede ver. Uno
 * para stock no tiene intervención (CO7, D-054): lo ve quien gestiona repuestos, aunque no vea ninguna.
 */
const requerimientosApp = new Hono();
requerimientosApp.use('*', jwtVerify, dbVerify, requirePermission('REPUESTOS_GESTIONAR'));

/** Los importes, solo con COSTOS_VER: el permiso de esta pantalla no alcanza. */
const veImportes = (usuario: UsuarioVisibilidad) => 'COSTOS_VER' in usuario.permisos;

const invalido = (mensaje: string, campo: string) => new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje, { campo });

const FILTROS = ['FALTA_LLEGAR', 'FALTA_FACTURA', 'ATRASADOS', 'TODOS'] as const;
type Filtro = (typeof FILTROS)[number];

/** Los pedidos que muestra una fila `f`: los de su requerimiento o, sin requerimiento, el pedido suelto. */
const SQL_DE_LA_FILA = '(pr.solicitud_id = f.solicitud_id OR (f.solicitud_id IS NULL AND pr.id = f.pedido_id))';
/** Con la intervención cancelada, lo que estaba abierto ya no se espera. */
const SQL_ABIERTO = `(pr.estado IN ('PENDIENTE', 'PEDIDO') AND i.estado IS DISTINCT FROM 'CANCELADA')`;

/**
 * Una fila por requerimiento, y una por cada pedido sin requerimiento, de antes de activar el circuito.
 * Lo que está "Por pedir" no va acá: es lo que falta enviar.
 */
const SQL_FILAS = `
  FROM (
    SELECT s.id AS solicitud_id, NULL::bigint AS pedido_id, s.intervencion_id, s.creado_en, s.creado_por_usuario_id
    FROM solicitudes_compra s
    UNION ALL
    SELECT NULL, p.id, p.intervencion_id, p.creado_en, p.creado_por_usuario_id
    FROM pedidos_repuesto p JOIN intervenciones ip ON ip.id = p.intervencion_id
    WHERE p.solicitud_id IS NULL AND (p.estado <> 'PENDIENTE' OR ip.estado = 'CANCELADA')
  ) f
  LEFT JOIN intervenciones i ON i.id = f.intervencion_id
  LEFT JOIN maquinas m ON m.id = i.maquina_id
  LEFT JOIN solicitudes_compra s ON s.id = f.solicitud_id
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE ${SQL_ABIERTO})::int AS abiertos,
           count(*) FILTER (WHERE pr.estado = 'RECIBIDO')::int AS recibidos,
           count(*)::int AS renglones,
           -- D-054: los que siguen abiertos y ya recibieron una parte
           count(*) FILTER (WHERE ${SQL_ABIERTO} AND EXISTS (SELECT 1 FROM pedido_recepciones rec WHERE rec.pedido_id = pr.id))::int AS en_parte,
           COALESCE(bool_or(${SQL_ABIERTO} AND pr.esperado_para < hoy_instalacion()), FALSE) AS atrasado
    FROM pedidos_repuesto pr WHERE ${SQL_DE_LA_FILA}
  ) t
`;

/** Las intervenciones que la persona puede ver: lo mismo que `puedeVerIntervencion`, en SQL. */
function condicionVisible(usuario: UsuarioVisibilidad, params: unknown[]): string {
  const alcance = usuario.permisos['INTERVENCIONES_VER'];
  if (alcance === undefined) return 'FALSE';
  if (alcance === 'TODAS') return 'i.eliminado_en IS NULL';
  if (alcance === 'SECTORES') {
    params.push(usuario.sectores);
    return `i.eliminado_en IS NULL AND m.sector_id = ANY($${params.length}::bigint[])`;
  }
  params.push(usuario.id);
  return `i.eliminado_en IS NULL AND (i.creado_por_usuario_id = $${params.length} OR i.responsable_usuario_id = $${params.length})`;
}

/** El número de requerimiento o de intervención, la máquina, o lo que se pidió. */
function condicionBusqueda(q: string, params: unknown[]): string {
  params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
  const texto = `$${params.length}`;
  const partes = [
    `m.nombre ILIKE ${texto}`,
    `m.codigo ILIKE ${texto}`,
    `EXISTS (SELECT 1 FROM pedidos_repuesto pr LEFT JOIN repuestos r ON r.id = pr.repuesto_id
             WHERE ${SQL_DE_LA_FILA} AND (pr.descripcion ILIKE ${texto} OR r.nombre ILIKE ${texto} OR r.codigo ILIKE ${texto}))`,
  ];
  if (/^\d{1,18}$/.test(q)) {
    params.push(q);
    partes.push(`f.solicitud_id = $${params.length}::bigint`, `f.intervencion_id = $${params.length}::bigint`);
  }
  return `(${partes.join(' OR ')})`;
}

const CONDICION_FILTRO: Record<Filtro, string | null> = {
  FALTA_LLEGAR: 't.abiertos > 0',
  // Lo que no salió o se canceló no espera ninguna factura; de un pedido viejo no se sabe
  FALTA_FACTURA: `f.solicitud_id IS NOT NULL AND s.estado_envio = 'ENVIADO' AND t.abiertos + t.recibidos > 0 AND ${SQL_SIN_FACTURA}`,
  ATRASADOS: 't.atrasado',
  TODOS: null,
};

function estadoMaterial(f: { abiertos: number; recibidos: number; en_parte: number }) {
  if (f.abiertos === 0) return f.recibidos === 0 ? ('CANCELADO' as const) : ('COMPLETO' as const);
  return f.recibidos === 0 && f.en_parte === 0 ? ('ESPERANDO' as const) : ('PARTE' as const);
}

const COLUMNAS_FILA = `
  f.solicitud_id, f.pedido_id, f.creado_en, t.abiertos, t.recibidos, t.renglones, t.en_parte, t.atrasado,
  i.id AS int_id, i.estado AS int_estado, i.descripcion AS int_descripcion, i.responsable_usuario_id AS int_responsable,
  i.creado_por_usuario_id AS int_creador, m.sector_id AS maq_sector, m.id AS maq_id, m.codigo AS maq_codigo, m.nombre AS maq_nombre,
  u.id AS u_id, u.nombre AS u_nombre, u.apellido AS u_apellido`;
const JOIN_USUARIO = 'LEFT JOIN usuarios u ON u.id = f.creado_por_usuario_id';

/** D-054: la fila `f` es un requerimiento para stock. */
const SQL_PARA_STOCK = 'f.intervencion_id IS NULL';

const PRIMEROS_RENGLONES = 2;

/** Las filas de la API. Tres consultas en total, sin importar cuántas sean: renglones, envío y costos. */
async function armarFilas(filas: any[], usuario: UsuarioVisibilidad, conCostos: boolean) {
  const sids = filas.filter((f) => f.solicitud_id !== null).map((f) => Number(f.solicitud_id));
  const pids = filas.filter((f) => f.solicitud_id === null).map((f) => Number(f.pedido_id));
  const renglones = await pool.query(
    `SELECT * FROM (
       SELECT pr.id, pr.solicitud_id, pr.tipo, pr.descripcion, pr.cantidad, r.nombre AS repuesto_nombre, r.unidad,
              row_number() OVER (PARTITION BY COALESCE(pr.solicitud_id, -pr.id) ORDER BY pr.id) AS n
       FROM pedidos_repuesto pr LEFT JOIN repuestos r ON r.id = pr.repuesto_id
       WHERE pr.solicitud_id = ANY($1::bigint[]) OR pr.id = ANY($2::bigint[])
     ) x WHERE n <= ${PRIMEROS_RENGLONES} ORDER BY id`,
    [sids, pids]
  );
  const solicitudes = new Map(
    (await pool.query(`${SQL_SOLICITUD} WHERE s.id = ANY($1::bigint[])`, [sids])).rows.map((r) => [Number(r.id), r])
  );
  const costos = await costosDeSolicitudes(pool, sids, conCostos);

  return filas.map((f) => {
    const sid = f.solicitud_id === null ? null : Number(f.solicitud_id);
    const pid = f.pedido_id === null ? null : Number(f.pedido_id);
    const intervencion =
      f.int_id === null
        ? null
        : { id: Number(f.int_id), estado: f.int_estado as string, descripcion: f.int_descripcion as string };
    // Para stock alcanza con gestionar repuestos, que es el permiso de la pantalla
    const reenvia =
      intervencion === null ||
      (ESTADOS_PARA_REENVIAR.includes(intervencion.estado) &&
        permisosPedidos(usuario, {
          estado: intervencion.estado,
          responsable_usuario_id: f.int_responsable === null ? null : Number(f.int_responsable),
        }).puede_gestionar);
    return {
      /** El número del requerimiento. Nulo en un pedido de antes de activar el circuito. */
      numero: sid,
      pedido_id: pid,
      creado_en: new Date(f.creado_en).toISOString(),
      creado_por: f.u_id === null ? null : { id: Number(f.u_id), nombre: f.u_nombre as string, apellido: (f.u_apellido as string | null) || null },
      intervencion,
      maquina: f.maq_id === null ? null : { id: Number(f.maq_id), codigo: (f.maq_codigo as string | null) || null, nombre: f.maq_nombre as string },
      renglones: Number(f.renglones),
      primeros: renglones.rows
        .filter((r) => (sid !== null ? Number(r.solicitud_id) === sid : Number(r.id) === pid))
        .map((r) => ({
          tipo: r.tipo as 'MATERIAL' | 'SERVICIO',
          descripcion: [r.repuesto_nombre, r.descripcion].filter(Boolean).join(' - '),
          cantidad: Number(r.cantidad),
          unidad: r.repuesto_nombre ? ((r.unidad as string | null) ?? 'unidad') : null,
        })),
      /** Los renglones cancelados no cuentan. */
      material: { estado: estadoMaterial(f), recibidos: Number(f.recibidos), total: Number(f.abiertos) + Number(f.recibidos) },
      atrasado: Boolean(f.atrasado),
      solicitud: sid === null ? null : armarSolicitud(solicitudes.get(sid)!, reenvia, costos.get(sid)!),
    };
  });
}

// GET /api/requerimientos
requerimientosApp.get('/', async (c) => {
  try {
    if (!(await estadoCompras()).habilitado) throw noConfigurado();
    const usuario = getUsuarioContext(c);

    const filtro = (c.req.query('filtro') || 'FALTA_LLEGAR') as Filtro;
    if (!FILTROS.includes(filtro)) throw invalido(`filtro tiene que ser ${FILTROS.join(', ')}`, 'filtro');
    const limit = parseEnteroTexto(c.req.query('limit') ?? '20', 1);
    const offset = parseEnteroTexto(c.req.query('offset') ?? '0', 0);
    if (limit === null || limit > 100) throw invalido('limit tiene que ser un entero entre 1 y 100', 'limit');
    if (offset === null) throw invalido('offset tiene que ser un entero mayor o igual a 0', 'offset');
    const q = (c.req.query('q') ?? '').trim();
    if (q.length > 100) throw invalido('La búsqueda no puede superar los 100 caracteres', 'q');

    // CO7, 2.4: solo los que son para stock
    const rawStock = c.req.query('para_stock');
    if (rawStock !== undefined && rawStock !== 'true' && rawStock !== 'false') {
      throw invalido('para_stock tiene que ser true o false', 'para_stock');
    }

    const params: unknown[] = [];
    const condiciones = [rawStock === 'true' ? SQL_PARA_STOCK : `(${SQL_PARA_STOCK} OR (${condicionVisible(usuario, params)}))`];
    if (CONDICION_FILTRO[filtro]) condiciones.push(CONDICION_FILTRO[filtro]!);
    if (q !== '') condiciones.push(condicionBusqueda(q, params));
    const where = `WHERE ${condiciones.join(' AND ')}`;

    const total = await pool.query(`SELECT count(*)::int AS n ${SQL_FILAS} ${where}`, params);
    const res = await pool.query(
      `SELECT ${COLUMNAS_FILA} ${SQL_FILAS} ${JOIN_USUARIO} ${where}
       ORDER BY f.creado_en DESC, f.solicitud_id DESC NULLS LAST, f.pedido_id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    // 1.4: lo que no se mandó no es un requerimiento
    const paramsSinEnviar: unknown[] = [];
    const sinEnviar = await pool.query(
      `SELECT i.id, m.codigo, m.nombre, count(*)::int AS pedidos
       FROM pedidos_repuesto pr
       JOIN intervenciones i ON i.id = pr.intervencion_id
       JOIN maquinas m ON m.id = i.maquina_id
       WHERE pr.estado = 'PENDIENTE' AND pr.solicitud_id IS NULL AND i.estado <> 'CANCELADA'
         AND ${condicionVisible(usuario, paramsSinEnviar)}
       GROUP BY i.id, m.id
       ORDER BY i.id DESC`,
      paramsSinEnviar
    );

    return c.json({
      total: Number(total.rows[0].n),
      requerimientos: await armarFilas(res.rows, usuario, veImportes(usuario)),
      sin_enviar: sinEnviar.rows.map((r) => ({
        intervencion_id: Number(r.id),
        maquina: { codigo: (r.codigo as string | null) || null, nombre: r.nombre as string },
        pedidos: Number(r.pedidos),
      })),
    });
  } catch (err) {
    return responderError(c, err);
  }
});

// GET /api/requerimientos/:id
requerimientosApp.get('/:id', async (c) => {
  try {
    if (!(await estadoCompras()).habilitado) throw noConfigurado();
    const noEncontrado = () => new ErrorNegocio(404, 'SOLICITUD_NO_ENCONTRADA', 'El requerimiento no existe');
    const id = parseIdRuta(c.req.param('id'));
    if (!id) throw noEncontrado();
    const usuario = getUsuarioContext(c);
    const res = await pool.query(
      `SELECT ${COLUMNAS_FILA} ${SQL_FILAS} ${JOIN_USUARIO} WHERE f.solicitud_id = $1 AND i.eliminado_en IS NULL`,
      [id]
    );
    const f = res.rows[0];
    const visible =
      f &&
      (f.int_id === null ||
        ('INTERVENCIONES_VER' in usuario.permisos &&
          puedeVerIntervencion(usuario, {
            creado_por_usuario_id: Number(f.int_creador),
            responsable_usuario_id: f.int_responsable === null ? null : Number(f.int_responsable),
            sector_id: Number(f.maq_sector),
          })));
    if (!visible) throw noEncontrado();
    const conCostos = veImportes(usuario);
    const [fila] = await armarFilas([f], usuario, conCostos);
    const pedidos = await pool.query(`${SQL_PEDIDO} WHERE pr.solicitud_id = $1 ORDER BY pr.id`, [id]);
    return c.json({ ...fila, pedidos: pedidos.rows.map((p) => armarPedidoRespuesta(p, conCostos)) });
  } catch (err) {
    return responderError(c, err);
  }
});

// CO7: pedir, reenviar, bajar el CSV, recibir y cancelar los que son para stock
requerimientosApp.route('/', requerimientosStockApp);

export default requerimientosApp;
