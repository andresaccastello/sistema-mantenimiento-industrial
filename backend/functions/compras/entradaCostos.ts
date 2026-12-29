/**
 * Etapa CO2b, 3.1 (D-049): la entrada de los costos que llegan por mail, POST /api/costos-recibidos/entrada.
 * La llama el Worker de `correo/`, sin sesión: se autentica con ENTRADA_COSTOS_SECRETO. El Worker ya
 * controló que el mail sea auténtico; acá se controla que el remitente esté autorizado.
 *
 * El orden importa: hasta que no se sabe quién lo manda, no se dice nada del archivo ni del circuito.
 */
import { Hono } from 'hono';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pool } from '../db.ts';
import { ErrorNegocio, responderError } from '../intervenciones/errores.ts';
import { usuarioSistemaId } from '../intervenciones/notificaciones.ts';
import { validarEmail } from '../repuestos/validaciones.ts';
import { estadoCompras } from './comun.ts';
import { importarCostos } from './importarCostos.ts';
import { MAXIMO_BYTES } from './leerCostos.ts';

const entradaCostosApp = new Hono();

/** Con menos, el secreto es adivinable: la ruta no atiende. */
const MINIMO_SECRETO = 32;
/** Lo que puede pesar el pedido entero. El archivo tiene su propio máximo; esto frena uno enorme sin leerlo. */
const MAXIMO_PEDIDO = 5 * 1024 * 1024;
const MAXIMO_MESSAGE_ID = 998;

const invalido = (mensaje: string, campo: string) => new ErrorNegocio(422, 'DATOS_INVALIDOS', mensaje, { campo });
const muyGrande = () => new ErrorNegocio(413, 'ARCHIVO_MUY_GRANDE', 'El archivo pesa más de 1 MB');

const resumen = (texto: string) => createHash('sha256').update(texto, 'utf8').digest();

/** 3.1: en tiempo constante. Se comparan los resúmenes: así tampoco se nota el largo. */
function exigirSecreto(encabezado: string | undefined) {
  const secreto = process.env.ENTRADA_COSTOS_SECRETO ?? '';
  if (secreto.length < MINIMO_SECRETO) {
    throw new ErrorNegocio(503, 'ENTRADA_NO_CONFIGURADA', 'La recepción de costos por mail no está configurada');
  }
  const recibido = /^Bearer (.+)$/.exec(encabezado ?? '')?.[1] ?? '';
  if (!timingSafeEqual(resumen(recibido), resumen(secreto))) {
    throw new ErrorNegocio(401, 'NO_AUTORIZADO', 'No autorizado');
  }
}

/** 2.2: el email de administración y los de la lista. Una dirección que no se entiende no está en ella. */
async function exigirRemitente(remitente: string): Promise<string> {
  let email: string | null = null;
  try {
    email = validarEmail(remitente);
  } catch {
    // no es una dirección
  }
  const { rows } = await pool.query('SELECT compras_email, costos_remitentes FROM configuracion_sistema WHERE id = 1');
  const autorizados = [rows[0]?.compras_email, ...(rows[0]?.costos_remitentes ?? [])]
    .filter((a): a is string => typeof a === 'string')
    .map((a) => a.toLowerCase());
  if (email === null || !autorizados.includes(email)) {
    throw new ErrorNegocio(403, 'REMITENTE_NO_AUTORIZADO', 'Ese remitente no está autorizado');
  }
  return email;
}

entradaCostosApp.post('/', async (c) => {
  try {
    exigirSecreto(c.req.header('Authorization'));
    if (Number(c.req.header('Content-Length') ?? 0) > MAXIMO_PEDIDO) throw muyGrande();

    let campos: Record<string, unknown>;
    try {
      campos = await c.req.parseBody();
    } catch {
      throw invalido('Mandá el archivo como multipart/form-data, en el campo archivo', 'archivo');
    }
    const { archivo, remitente, message_id: messageId } = campos;
    if (typeof remitente !== 'string' || remitente.trim() === '') throw invalido('Falta el remitente', 'remitente');
    if (messageId !== undefined && (typeof messageId !== 'string' || messageId.length > MAXIMO_MESSAGE_ID)) {
      throw invalido(`message_id tiene que ser un texto de hasta ${MAXIMO_MESSAGE_ID} caracteres`, 'message_id');
    }

    const email = await exigirRemitente(remitente);
    if (!(await estadoCompras()).habilitado) {
      throw new ErrorNegocio(409, 'COMPRAS_NO_CONFIGURADO', 'Los requerimientos de materiales no están configurados');
    }
    // Recién acá: el Worker pregunta sin archivo si puede contestarle a quien no lo adjuntó
    if (!(archivo instanceof File)) throw invalido('Falta el archivo, en el campo archivo', 'archivo');
    if (archivo.size > MAXIMO_BYTES) throw muyGrande();

    const resultado = await importarCostos(pool, {
      bytes: new Uint8Array(await archivo.arrayBuffer()),
      nombreArchivo: archivo.name || 'costos.csv',
      origen: 'MAIL',
      remitente: email,
      messageId: messageId?.trim() || null,
      usuarioId: await usuarioSistemaId(pool),
    });
    return c.json(resultado, 201);
  } catch (err) {
    return responderError(c, err);
  }
});

export default entradaCostosApp;
