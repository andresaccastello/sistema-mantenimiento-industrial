import { Hono, type Context } from 'hono';
import type pg from 'pg';
import { pool } from '../db.ts';
import { ErrorNegocio, responderError } from '../intervenciones/errores.ts';
import type { UsuarioVisibilidad } from '../intervenciones/visibilidad.ts';
import { SQL_PEDIDO, armarPedidoRespuesta } from '../intervencionRepuestos.ts';
import { getUsuarioContext } from '../preventivos/comun.ts';
import { parseIdRuta } from '../repuestos/validaciones.ts';
import { mandarSolicitud } from './crearSolicitud.ts';
import { estadoCompras, noConfigurado } from './comun.ts';
import { cancelarParaStock, crearParaStock, recibirParaStock, validarCuerpoParaStock } from './paraStock.ts';
import { leerSolicitud, reenviarSolicitud, responderCsv, solicitudNoEncontrada } from './solicitudes.ts';

/**
 * Etapa CO7, 1.4, 2 y 3 (D-054): los requerimientos para stock, en /api/requerimientos.
 * - POST /: pide varios repuestos en un solo requerimiento, y lo manda.
 * - POST /:id/reenviar y GET /:id/csv.
 * - POST /:id/pedidos/:pedidoId/recibir y /cancelar: también con el circuito apagado, para poder cerrar lo que quedó.
 * Un Hono sin middleware propio, montado en requerimientos.ts, que pide REPUESTOS_GESTIONAR. Los de una
 * intervención siguen en /api/intervenciones/:id: acá dan 404.
 */
const requerimientosStockApp = new Hono();

const veImportes = (usuario: UsuarioVisibilidad) => 'COSTOS_VER' in usuario.permisos;

async function cuerpoJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new ErrorNegocio(422, 'DATOS_INVALIDOS', 'Cuerpo JSON inválido');
  }
}

/** El requerimiento de la ruta, si existe y es para stock. */
async function requerimientoDeRuta(c: Context): Promise<{ id: number; csv: string }> {
  const id = parseIdRuta(c.req.param('id'));
  if (!id) throw solicitudNoEncontrada();
  const r = await pool.query('SELECT csv FROM solicitudes_compra WHERE id = $1 AND intervencion_id IS NULL', [id]);
  if (r.rows.length === 0) throw solicitudNoEncontrada();
  return { id, csv: r.rows[0].csv };
}

requerimientosStockApp.post('/', async (c) => {
  try {
    const usuario = getUsuarioContext(c);
    const cuerpo = validarCuerpoParaStock(await cuerpoJson(c));
    const client = await pool.connect();
    let sid: number;
    try {
      await client.query('BEGIN');
      const compras = await estadoCompras(client);
      if (!compras.habilitado || !compras.email) throw noConfigurado();
      sid = await crearParaStock(client, { usuario, destino: compras.email, cuerpo });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    // Como los demás: después del COMMIT y antes de responder
    const enviadoAhora = await mandarSolicitud(sid);
    return c.json({ ...(await leerSolicitud(sid, true, veImportes(usuario))), enviado_ahora: enviadoAhora }, 201);
  } catch (err) {
    return responderError(c, err);
  }
});

requerimientosStockApp.post('/:id/reenviar', async (c) => {
  try {
    const { id } = await requerimientoDeRuta(c);
    const enviado = await reenviarSolicitud(id);
    return c.json({ ...(await leerSolicitud(id, true, veImportes(getUsuarioContext(c)))), enviado_ahora: enviado });
  } catch (err) {
    return responderError(c, err);
  }
});

requerimientosStockApp.get('/:id/csv', async (c) => {
  try {
    const { id, csv } = await requerimientoDeRuta(c);
    return responderCsv(c, id, csv);
  } catch (err) {
    return responderError(c, err);
  }
});

type Cambio = (
  client: pg.PoolClient,
  d: { solicitudId: number; pedidoId: number; usuario: UsuarioVisibilidad; body: unknown }
) => Promise<void>;

/** Recibir y cancelar: en una transacción, y devuelve cómo quedó el pedido. */
async function cambiarPedido(c: Context, cambio: Cambio, cuerpoOpcional: boolean) {
  try {
    const solicitudId = parseIdRuta(c.req.param('id'));
    const pedidoId = parseIdRuta(c.req.param('pedidoId'));
    if (!solicitudId || !pedidoId) throw new ErrorNegocio(404, 'PEDIDO_NO_ENCONTRADO', 'Pedido no encontrado');
    const usuario = getUsuarioContext(c);
    const body = cuerpoOpcional && (await c.req.text()) === '' ? {} : await cuerpoJson(c);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await cambio(client, { solicitudId, pedidoId, usuario, body });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    const r = await pool.query(`${SQL_PEDIDO} WHERE pr.id = $1`, [pedidoId]);
    return c.json(armarPedidoRespuesta(r.rows[0], veImportes(usuario)));
  } catch (err) {
    return responderError(c, err);
  }
}

requerimientosStockApp.post('/:id/pedidos/:pedidoId/recibir', (c) => cambiarPedido(c, recibirParaStock, false));
requerimientosStockApp.post('/:id/pedidos/:pedidoId/cancelar', (c) => cambiarPedido(c, cancelarParaStock, true));

export default requerimientosStockApp;
