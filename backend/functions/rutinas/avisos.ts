import pg from 'pg';
import { conTransaccion } from '../intervenciones/transaccion.ts';
import { usuarioSistemaId, usuariosConPermiso } from '../intervenciones/notificaciones.ts';

/**
 * AJ1, 2 (D-041): cada mañana, un resumen en la campanita con las tareas de rutina que quedaron
 * sin hacer. Nunca por mail: no tiene regla de email y no encola envíos.
 */

export const TIPO_AVISO_RUTINAS = 'RUTINAS_NO_HECHAS';
export const TITULO_AVISO_RUTINAS = 'Tareas de rutina sin hacer';

/** Si el procesamiento estuvo parado, revisa como mucho estos días hacia atrás. */
const DIAS_MAXIMO = 7;
/** Las tareas que se nombran en el mensaje; las demás van como "y M más". */
const TAREAS_EN_EL_MENSAJE = 5;

export interface ResultadoRutinas {
  revisado: boolean;
  /** Los días revisados, YYYY-MM-DD. */
  dias?: string[];
  avisos?: number;
}

/** Una tarea sin hacer: una rutina en un período (el día de una diaria, el lunes de una semanal). */
export interface TareaSinHacer {
  rutinaId: number;
  descripcion: string;
  maquina: { codigo: string | null; nombre: string; sectorId: number };
  /** YYYY-MM-DD */
  periodo: string;
}

/** "27/11" */
function diaMes(fecha: string): string {
  const [, m, d] = fecha.split('-');
  return `${d}/${m}`;
}

/**
 * El mensaje del aviso. Con un solo día revisado (el caso de todos los días), "Ayer quedaron N
 * tareas sin hacer: …"; con varios, "Del 27/11 al 29/11 quedaron N tareas sin hacer: …", y cada
 * tarea con su fecha. Hasta 5 tareas ("CÓDIGO · máquina: tarea") y "y M más".
 */
export function mensajeRutinasNoHechas(tareas: TareaSinHacer[], dias: string[]): string {
  const n = tareas.length;
  const variosDias = dias.length > 1;
  const cuando = variosDias ? `Del ${diaMes(dias[0])} al ${diaMes(dias[dias.length - 1])}` : 'Ayer';
  const verbo = n === 1 ? `quedó 1 tarea` : `quedaron ${n} tareas`;
  const nombradas = tareas.slice(0, TAREAS_EN_EL_MENSAJE).map((t) => {
    const maquina = t.maquina.codigo ? `${t.maquina.codigo} · ${t.maquina.nombre}` : t.maquina.nombre;
    return `${maquina}: ${t.descripcion}${variosDias ? ` (${diaMes(t.periodo)})` : ''}`;
  });
  const resto = n - nombradas.length;
  return `${cuando} ${verbo} sin hacer: ${nombradas.join('; ')}${resto > 0 ? ` y ${resto} más` : ''}.`;
}

/**
 * Las tareas sin marca de los días revisados (D-041): las diarias que correspondían ese día
 * (rutina_corresponde respeta el sábado y el domingo) y, si el día es domingo (el aviso del lunes),
 * las semanales de esa semana. Solo rutinas vigentes ese día, de máquinas activas, con los mismos
 * criterios de vigencia que el reporte de rutinas.
 */
async function tareasSinHacer(client: pg.PoolClient, dias: string[]): Promise<TareaSinHacer[]> {
  const res = await client.query(
    `WITH dias AS (SELECT unnest($1::date[]) AS d),
     pendientes AS (
       SELECT r.id, r.descripcion, m.codigo, m.nombre, m.sector_id, x.d AS periodo
       FROM dias x
       JOIN rutinas r ON r.frecuencia = 'DIARIA'
       JOIN maquinas m ON m.id = r.maquina_id AND m.activo
       WHERE rutina_corresponde('DIARIA', r.incluye_sabado, x.d)
         AND r.vigente_desde <= x.d
         AND (r.baja_en IS NULL OR r.baja_en >= x.d)
       UNION ALL
       SELECT r.id, r.descripcion, m.codigo, m.nombre, m.sector_id, periodo_rutina('SEMANAL', x.d)
       FROM dias x
       JOIN rutinas r ON r.frecuencia = 'SEMANAL'
       JOIN maquinas m ON m.id = r.maquina_id AND m.activo
       WHERE EXTRACT(ISODOW FROM x.d) = 7
         AND periodo_rutina('SEMANAL', r.vigente_desde) <= periodo_rutina('SEMANAL', x.d)
         AND (r.baja_en IS NULL OR r.baja_en >= periodo_rutina('SEMANAL', x.d))
     )
     SELECT p.id, p.descripcion, p.codigo, p.nombre, p.sector_id, to_char(p.periodo, 'YYYY-MM-DD') AS periodo
     FROM pendientes p
     WHERE NOT EXISTS (
       SELECT 1 FROM rutina_registros rr WHERE rr.rutina_id = p.id AND rr.periodo = p.periodo
     )
     ORDER BY COALESCE(p.codigo, p.nombre), p.nombre, p.descripcion, p.periodo, p.id`,
    [dias]
  );
  return res.rows.map((x) => ({
    rutinaId: Number(x.id),
    descripcion: x.descripcion,
    maquina: { codigo: x.codigo, nombre: x.nombre, sectorId: Number(x.sector_id) },
    periodo: x.periodo,
  }));
}

/**
 * La revisión del día (D-041), dentro de /api/avisos/procesar. Una vez por día: la fila de
 * configuración se bloquea, así dos procesamientos a la vez no avisan dos veces. Revisa desde el
 * día de la última revisión hasta ayer, como mucho 7 días; la primera vez, solo ayer.
 * `hoy` es solo para las pruebas: si no viene, es hoy_instalacion().
 */
export async function procesarRutinasNoHechas(opciones: { hoy?: string } = {}): Promise<ResultadoRutinas> {
  return conTransaccion(async (client) => {
    const rc = await client.query(
      `SELECT to_char(COALESCE($1::date, hoy_instalacion()), 'YYYY-MM-DD') AS hoy,
              to_char(rutinas_revisadas_el, 'YYYY-MM-DD') AS revisadas_el
       FROM configuracion_sistema WHERE id = 1
       FOR UPDATE`,
      [opciones.hoy ?? null]
    );
    if (rc.rows.length === 0) return { revisado: false };
    const { hoy, revisadas_el } = rc.rows[0];

    const rd = await client.query(
      `SELECT to_char(d, 'YYYY-MM-DD') AS d
       FROM generate_series(
         GREATEST(COALESCE($1::date, $2::date - 1), $2::date - $3::int)::timestamp,
         ($2::date - 1)::timestamp,
         interval '1 day'
       ) AS d
       ORDER BY d`,
      [revisadas_el, hoy, DIAS_MAXIMO]
    );
    const dias: string[] = rd.rows.map((x) => x.d);
    if (dias.length === 0) return { revisado: false };

    const tareas = await tareasSinHacer(client, dias);
    let avisos = 0;
    if (tareas.length > 0) {
      const sistemaId = await usuarioSistemaId(client);
      // Cada uno, con las tareas de su alcance de RUTINAS_REALIZAR; sin ninguna, no recibe nada
      const destinatarios = await usuariosConPermiso(client, 'RUTINAS_REALIZAR');
      for (const u of destinatarios.sort((a, b) => a.usuario_id - b.usuario_id)) {
        const propias = u.alcance === 'TODAS' ? tareas : tareas.filter((t) => u.sectores.includes(t.maquina.sectorId));
        if (propias.length === 0 || u.usuario_id === sistemaId) continue;
        await client.query(
          `INSERT INTO notificaciones (usuario_id, tipo_evento, prioridad, titulo, mensaje, generada_por_usuario_id)
           VALUES ($1, $2, 'NORMAL', $3, $4, $5)`,
          [u.usuario_id, TIPO_AVISO_RUTINAS, TITULO_AVISO_RUTINAS, mensajeRutinasNoHechas(propias, dias), sistemaId]
        );
        avisos++;
      }
    }

    await client.query('UPDATE configuracion_sistema SET rutinas_revisadas_el = $1::date WHERE id = 1', [hoy]);
    return { revisado: true, dias, avisos };
  });
}
