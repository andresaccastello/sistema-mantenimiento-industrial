/**
 * Etapa CO2, 1.2 y 4 (D-047): el único motor de importación de los costos del sistema contable.
 * Recibe los bytes, el nombre y el origen (`ARCHIVO` o `MAIL`) y no sabe cómo llegó el archivo: la
 * CO2b lo va a usar para lo que entre por mail.
 *
 * Todo en una transacción, con un bloqueo que impide dos importaciones a la vez (4.1). Con
 * `simular`, hace lo mismo y lo revierte: el resultado es igual y no queda nada.
 * No cambia ningún costo, stock ni reporte: guarda lo que llegó.
 */
import type pg from 'pg';
import { leerCostos, textoComprobante, topeMensajes, type ComprobanteLeido } from './leerCostos.ts';

export type OrigenImportacion = 'ARCHIVO' | 'MAIL';
export type EstadoImportacion = 'IMPORTADA' | 'CON_ERRORES' | 'RECHAZADA';

export interface EntradaImportacion {
  bytes: Uint8Array;
  nombreArchivo: string;
  origen: OrigenImportacion;
  remitente?: string | null;
  usuarioId?: number | null;
  simular?: boolean;
}

/** 4.3: la respuesta, igual con `simular` (sin `id`). */
export interface ResultadoImportacion {
  id: number | null;
  simulada: boolean;
  estado: EstadoImportacion;
  nuevos: number;
  repetidos: number;
  distintos: number;
  con_error: number;
  /** Los renglones de los comprobantes nuevos. */
  renglones: number;
  /** De esos, los que no tienen una intervención válida. */
  sin_intervencion: number;
  /** La suma de costo_total de los nuevos. */
  total: number;
  errores: string[];
  advertencias: string[];
}

interface Mensaje {
  linea: number;
  texto: string;
}

async function huellaSha256(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** "8500.00" a centavos, sin redondeos de coma flotante. */
function centavos(valor: string): bigint {
  const negativo = valor.startsWith('-');
  const [entera, decimales = ''] = valor.replace('-', '').split('.');
  const c = BigInt(entera) * 100n + BigInt((decimales + '00').slice(0, 2));
  return negativo ? -c : c;
}

/** Un código por sus renglones: "(6 renglones, desde la línea 14)" o "(1 renglón, en la línea 14)". */
function dondeAparece(renglones: number, linea: number): string {
  return renglones === 1 ? `(1 renglón, en la línea ${linea})` : `(${renglones} renglones, desde la línea ${linea})`;
}

/** Lo guardado de un comprobante, para ver si es el mismo (1.5). */
async function mismoContenido(client: pg.PoolClient, id: number, c: ComprobanteLeido, guardado: any): Promise<boolean> {
  if (
    guardado.fecha !== c.fecha ||
    (guardado.proveedor_codigo ?? null) !== c.proveedorCodigo ||
    (guardado.proveedor_nombre ?? null) !== c.proveedorNombre
  ) {
    return false;
  }
  const r = await client.query(
    `SELECT orden, intervencion_numero, requerimiento, articulo_codigo, descripcion,
            cantidad::text AS cantidad, costo_unitario::text AS costo_unitario, costo_total::text AS costo_total
     FROM comprobante_renglones WHERE comprobante_id = $1 ORDER BY orden`,
    [id]
  );
  if (r.rows.length !== c.renglones.length) return false;
  return c.renglones.every((n, i) => {
    const g = r.rows[i];
    return (
      Number(g.orden) === n.orden &&
      (g.intervencion_numero === null ? null : Number(g.intervencion_numero)) === n.intervencion &&
      (g.requerimiento === null ? null : Number(g.requerimiento)) === n.requerimiento &&
      (g.articulo_codigo ?? null) === n.articuloCodigo &&
      g.descripcion === n.descripcion &&
      g.cantidad === n.cantidad &&
      g.costo_unitario === n.costoUnitario &&
      g.costo_total === n.costoTotal
    );
  });
}

export async function importarCostos(pool: pg.Pool, entrada: EntradaImportacion): Promise<ResultadoImportacion> {
  const simular = entrada.simular === true;
  const huella = await huellaSha256(entrada.bytes);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // 4.1: una importación por vez; dos archivos iguales a la vez dejan los comprobantes una vez
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('importaciones_costos'))`);
    const hoy = String((await client.query(`SELECT to_char(hoy_instalacion(), 'YYYY-MM-DD') AS d`)).rows[0].d);
    const lectura = leerCostos(entrada.bytes, hoy);

    const resultado: ResultadoImportacion = {
      id: null,
      simulada: simular,
      estado: lectura.rechazado ? 'RECHAZADA' : lectura.conError > 0 ? 'CON_ERRORES' : 'IMPORTADA',
      nuevos: 0,
      repetidos: 0,
      distintos: 0,
      con_error: lectura.conError,
      renglones: 0,
      sin_intervencion: 0,
      total: 0,
      errores: lectura.errores,
      advertencias: [],
    };

    // 4.2: la fila se guarda siempre, también la de una rechazada
    const imp = await client.query(
      `INSERT INTO importaciones_costos
         (origen, nombre_archivo, remitente, huella, contenido, estado, con_error, creado_por_usuario_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        entrada.origen,
        entrada.nombreArchivo.slice(0, 255),
        entrada.remitente ?? null,
        huella,
        lectura.contenido,
        resultado.estado,
        lectura.conError,
        entrada.usuarioId ?? null,
      ]
    );
    const importacionId = Number(imp.rows[0].id);

    const advertencias: Mensaje[] = [];
    // Los códigos sin coincidencia, agrupados: uno por código, con sus renglones y la primera línea
    const articulosFaltantes = new Map<string, { renglones: number; linea: number }>();
    const proveedoresFaltantes = new Map<string, { renglones: number; linea: number }>();
    const anotarFaltante = (mapa: typeof articulosFaltantes, codigo: string, renglones: number, linea: number) => {
      const actual = mapa.get(codigo);
      if (actual) {
        actual.renglones += renglones;
        actual.linea = Math.min(actual.linea, linea);
      } else {
        mapa.set(codigo, { renglones, linea });
      }
    };
    const repuestosPorCodigo = new Map<string, number | null>();
    const proveedoresPorCodigo = new Map<string, number | null>();
    let totalCentavos = 0n;

    for (const c of lectura.comprobantes) {
      const existente = await client.query(
        `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, proveedor_codigo, proveedor_nombre
         FROM comprobantes_costo
         WHERE tipo = $1 AND letra = $2 AND punto_venta = $3 AND numero = $4 AND proveedor_cuit = $5
         FOR SHARE`,
        [c.tipo, c.letra, c.puntoVenta, c.numero, c.proveedorCuit]
      );
      if (existente.rows.length > 0) {
        const g = existente.rows[0];
        if (await mismoContenido(client, Number(g.id), c, g)) {
          resultado.repetidos++;
        } else {
          resultado.distintos++;
          advertencias.push({
            linea: c.linea,
            texto: `Línea ${c.linea}: ${textoComprobante(c)} ya estaba, con datos distintos. No se cambió nada`,
          });
        }
        continue;
      }

      // 1.7: el proveedor y los repuestos, solo por su código del sistema contable
      let proveedorId: number | null = null;
      if (c.proveedorCodigo) {
        const clave = c.proveedorCodigo.trim().toUpperCase();
        if (!proveedoresPorCodigo.has(clave)) {
          const p = await client.query(
            'SELECT id FROM proveedores WHERE upper(trim(codigo_externo)) = $1 FOR SHARE',
            [clave]
          );
          proveedoresPorCodigo.set(clave, p.rows.length > 0 ? Number(p.rows[0].id) : null);
        }
        proveedorId = proveedoresPorCodigo.get(clave)!;
        if (proveedorId === null) anotarFaltante(proveedoresFaltantes, c.proveedorCodigo, c.renglones.length, c.linea);
      }

      const comp = await client.query(
        `INSERT INTO comprobantes_costo
           (importacion_id, tipo, letra, punto_venta, numero, fecha, proveedor_id, proveedor_codigo, proveedor_cuit, proveedor_nombre)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [importacionId, c.tipo, c.letra, c.puntoVenta, c.numero, c.fecha, proveedorId, c.proveedorCodigo, c.proveedorCuit, c.proveedorNombre]
      );
      const comprobanteId = Number(comp.rows[0].id);
      resultado.nuevos++;

      for (const r of c.renglones) {
        let repuestoId: number | null = null;
        if (r.articuloCodigo) {
          const clave = r.articuloCodigo.trim().toUpperCase();
          if (!repuestosPorCodigo.has(clave)) {
            const rep = await client.query('SELECT id FROM repuestos WHERE upper(trim(codigo_externo)) = $1 FOR SHARE', [clave]);
            repuestosPorCodigo.set(clave, rep.rows.length > 0 ? Number(rep.rows[0].id) : null);
          }
          repuestoId = repuestosPorCodigo.get(clave)!;
          if (repuestoId === null) anotarFaltante(articulosFaltantes, r.articuloCodigo, 1, r.linea);
        }

        // 1.6: el número se guarda como vino; la intervención, solo si existe y no está eliminada
        let intervencionId: number | null = null;
        if (r.intervencion === null) {
          advertencias.push({ linea: r.linea, texto: `Línea ${r.linea}: sin número de intervención. Mantenimiento la elige a mano` });
        } else {
          const i = await client.query('SELECT id, eliminado_en FROM intervenciones WHERE id = $1 FOR SHARE', [r.intervencion]);
          if (i.rows.length === 0) {
            advertencias.push({ linea: r.linea, texto: `Línea ${r.linea}: la intervención N.º ${r.intervencion} no existe` });
          } else if (i.rows[0].eliminado_en !== null) {
            advertencias.push({ linea: r.linea, texto: `Línea ${r.linea}: la intervención N.º ${r.intervencion} está eliminada` });
          } else {
            intervencionId = r.intervencion;
          }
        }
        if (intervencionId === null) resultado.sin_intervencion++;

        await client.query(
          `INSERT INTO comprobante_renglones
             (comprobante_id, orden, intervencion_numero, intervencion_id, requerimiento, repuesto_id,
              articulo_codigo, descripcion, cantidad, costo_unitario, costo_total)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            comprobanteId,
            r.orden,
            r.intervencion,
            intervencionId,
            r.requerimiento,
            repuestoId,
            r.articuloCodigo,
            r.descripcion,
            r.cantidad,
            r.costoUnitario,
            r.costoTotal,
          ]
        );
        resultado.renglones++;
        totalCentavos += centavos(r.costoTotal);
      }
    }

    for (const [codigo, d] of articulosFaltantes) {
      advertencias.push({
        linea: d.linea,
        texto: `El artículo ${codigo} no está en Repuestos ${dondeAparece(d.renglones, d.linea)}`,
      });
    }
    for (const [codigo, d] of proveedoresFaltantes) {
      advertencias.push({
        linea: d.linea,
        texto: `El proveedor ${codigo} no está en Proveedores ${dondeAparece(d.renglones, d.linea)}`,
      });
    }
    advertencias.sort((a, b) => a.linea - b.linea);
    resultado.advertencias = topeMensajes(advertencias.map((a) => a.texto));
    resultado.total = Number(totalCentavos) / 100;

    await client.query(
      `UPDATE importaciones_costos
       SET nuevos = $2, repetidos = $3, distintos = $4, detalle = $5
       WHERE id = $1`,
      [
        importacionId,
        resultado.nuevos,
        resultado.repetidos,
        resultado.distintos,
        JSON.stringify({
          renglones: resultado.renglones,
          sin_intervencion: resultado.sin_intervencion,
          total: resultado.total,
          errores: resultado.errores,
          advertencias: resultado.advertencias,
        }),
      ]
    );

    if (simular) {
      await client.query('ROLLBACK');
    } else {
      await client.query('COMMIT');
      resultado.id = importacionId;
    }
    return resultado;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
