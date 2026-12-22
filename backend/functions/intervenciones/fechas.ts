import pg from 'pg';
import { ErrorNegocio } from './errores.js';

/**
 * La hora del servidor para completar una fecha que el cliente no mandó, sin quedar antes de
 * `pisos`: fechas del cliente (o guardadas desde el cliente) que pueden venir apenas adelantadas
 * por el reloj de su equipo. Es el mayor entre NOW() y cada piso que no pase de NOW() + 10 segundos,
 * la misma tolerancia que usan los topes "<= NOW() + INTERVAL '10 seconds'". Un piso más adelantado
 * se ignora, y la validación que sigue lo rechaza como siempre.
 */
export async function ahoraNoAntesDe(
  client: pg.PoolClient,
  ...pisos: Array<string | Date | null | undefined>
): Promise<string> {
  const valores = pisos
    .filter((p): p is string | Date => p !== null && p !== undefined)
    .map((p) => (p instanceof Date ? p.toISOString() : p));
  const res = await client.query(
    `SELECT GREATEST(
       NOW(),
       (SELECT MAX(p) FROM unnest($1::timestamptz[]) AS p WHERE p <= NOW() + INTERVAL '10 seconds')
     ) AS ahora`,
    [valores]
  );
  return new Date(res.rows[0].ahora).toISOString();
}

/** D-043: la hora de la falla puede ser hasta 7 días anterior a la carga. */
export const DIAS_HORA_FALLA = 7;

/**
 * Valida la hora de la falla (HF1, 1.2, 1.3 y 1.5): ISO con zona, entre `referencia` − 7 días y
 * `referencia`, con un minuto de tolerancia por el reloj del equipo. `referencia` es la hora de carga:
 * NOW() al crear (null) y fecha_creacion al corregir. Devuelve la hora, sin pasar de la referencia,
 * para que nunca quede después de fecha_creacion. Fuera de rango: 422 FECHA_FALLA_FUERA_DE_RANGO.
 */
export async function validarFechaFalla(
  client: pg.PoolClient,
  valor: unknown,
  referencia: string | Date | null
): Promise<string> {
  const iso = await validarFechaISO(client, valor, 'fecha_falla');
  const ref = referencia instanceof Date ? referencia.toISOString() : referencia;
  const res = await client.query(
    `SELECT ($1::timestamptz >= x.ref - make_interval(days => $3::int)
             AND $1::timestamptz <= x.ref + INTERVAL '1 minute') AS en_rango,
            LEAST($1::timestamptz, x.ref) AS fecha
     FROM (SELECT COALESCE($2::timestamptz, NOW()) AS ref) x`,
    [iso, ref, DIAS_HORA_FALLA]
  );
  if (!res.rows[0].en_rango) {
    throw new ErrorNegocio(
      422,
      'FECHA_FALLA_FUERA_DE_RANGO',
      `La hora de la falla no puede ser posterior a la carga ni de más de ${DIAS_HORA_FALLA} días antes`
    );
  }
  return new Date(res.rows[0].fecha).toISOString();
}

const ISO_TZ_REGEX =/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * Validador de fechas ISO 8601 con zona horaria explícita.
 * Verifica formato por regex y validez real del calendario mediante PostgreSQL ($1::timestamptz).
 * Transforma códigos de error de fecha inválida (22007, 22008) en 422 DATOS_INVALIDOS.
 */
export async function validarFechaISO(
  client: pg.PoolClient | pg.Pool,
  valor: unknown,
  campo: string
): Promise<string> {
  if (typeof valor !== 'string' || !ISO_TZ_REGEX.test(valor)) {
    throw new ErrorNegocio(
      422,
      'DATOS_INVALIDOS',
      `El campo ${campo} debe tener formato ISO 8601 con zona horaria explícita (Z o ±hh:mm)`
    );
  }

  try {
    const res = await client.query('SELECT $1::timestamptz AS f', [valor]);
    const d = new Date(res.rows[0].f);
    if (isNaN(d.getTime())) {
      throw new ErrorNegocio(
        422,
        'DATOS_INVALIDOS',
        `El campo ${campo} contiene una fecha inválida`
      );
    }
    return valor;
  } catch (err: any) {
    if (err instanceof ErrorNegocio) throw err;
    if (
      err?.code === '22007' ||
      err?.code === '22008' ||
      err?.message?.includes('date/time field value out of range') ||
      err?.message?.includes('invalid input syntax for type timestamp')
    ) {
      throw new ErrorNegocio(
        422,
        'DATOS_INVALIDOS',
        `El campo ${campo} contiene una fecha u hora inválida`
      );
    }
    throw err;
  }
}
