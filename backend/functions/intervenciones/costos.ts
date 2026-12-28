import { PoolClient } from 'pg';
import { ErrorNegocio } from './errores.ts';
import { reevaluarIntervencion } from '../compras/asignacion.ts';

/** El máximo de numeric(14,2), el tipo de los costos de la intervención. */
const MAXIMO_COSTO = '999999999999.99';

/**
 * Recalcula los costos de una intervención (D-018 y D-019), desde v_gastos_intervencion (D-048):
 * - costo_repuestos: lo de tipo REPUESTOS (los consumos no anulados y lo recibido de ese tipo);
 * - costo_mano_obra: lo de tipo MANO_OBRA (los renglones MANO_OBRA no anulados);
 * - costo_total_estimado: todo lo de la vista.
 *
 * Antes de sumar, vuelve a evaluar los renglones recibidos del sistema contable (D-048, 1.8): así
 * el resultado no depende de si el comprobante llegó antes o después de lo que se está cargando.
 *
 * Todo se suma en SQL, con numeric. Si el total o los repuestos darían negativo, lanza 409
 * TOTAL_NEGATIVO con total_resultante; si los repuestos, la mano de obra o el
 * total no entran en numeric(14,2), 409 TOTAL_FUERA_DE_RANGO. En los dos casos,
 * antes de escribir nada: quien llama revierte la transacción entera.
 */
export async function recalcularCostosIntervencion(
  client: PoolClient,
  intervencionId: number
): Promise<{ costoRepuestos: number; costoManoObra: number; costoTotal: number }> {
  await client.query('SELECT id FROM intervenciones WHERE id = $1 FOR UPDATE', [intervencionId]);
  await reevaluarIntervencion(client, intervencionId);

  // Sin ::numeric(14,2): una suma que no entra en las columnas no tiene que
  // desbordar acá, sino dar TOTAL_FUERA_DE_RANGO (C1.1, sección 3).
  const res = await client.query(
    `SELECT
       x.repuestos,
       x.mano_obra,
       x.total,
       (x.total < 0 OR x.repuestos < 0) AS negativo,
       (x.repuestos > ${MAXIMO_COSTO} OR x.mano_obra > ${MAXIMO_COSTO} OR x.total > ${MAXIMO_COSTO}) AS fuera_de_rango
     FROM (
       SELECT COALESCE(SUM(g.importe) FILTER (WHERE g.tipo = 'REPUESTOS'), 0) AS repuestos,
              COALESCE(SUM(g.importe) FILTER (WHERE g.tipo = 'MANO_OBRA'), 0) AS mano_obra,
              COALESCE(SUM(g.importe), 0) AS total
       FROM v_gastos_intervencion g
       WHERE g.intervencion_id = $1
     ) x`,
    [intervencionId]
  );

  const costoRepuestos = Number(res.rows[0].repuestos);
  const costoManoObra = Number(res.rows[0].mano_obra);
  const costoTotal = Number(res.rows[0].total);

  if (res.rows[0].negativo) {
    throw new ErrorNegocio(
      409,
      'TOTAL_NEGATIVO',
      'El total de la intervención no puede quedar negativo',
      { total_resultante: costoTotal }
    );
  }

  if (res.rows[0].fuera_de_rango) {
    throw new ErrorNegocio(
      409,
      'TOTAL_FUERA_DE_RANGO',
      'Los costos de la intervención superan el máximo que se puede registrar'
    );
  }

  await client.query(
    `UPDATE intervenciones
     SET costo_repuestos = $1::numeric, costo_mano_obra = $2::numeric,
         costo_total_estimado = $3::numeric, actualizado_en = NOW()
     WHERE id = $4`,
    [res.rows[0].repuestos, res.rows[0].mano_obra, res.rows[0].total, intervencionId]
  );

  return { costoRepuestos, costoManoObra, costoTotal };
}
