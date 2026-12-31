/**
 * Etapa CO2, 1.2 y 4 (D-047): el único motor de importación de los costos del sistema contable.
 * Recibe los bytes, el nombre y el origen (`ARCHIVO` o `MAIL`) y no sabe cómo llegó el archivo: lo que
 * entra por mail (CO2b, entradaCostos.ts) usa el mismo.
 *
 * Todo en una transacción, con un bloqueo que impide dos importaciones a la vez (4.1). Con
 * `simular`, hace lo mismo y lo revierte: el resultado es igual y no queda nada.
 *
 * CO3 (D-048): en la misma transacción, cada renglón nuevo va a su intervención y cambia su costo.
 * Los bloqueos van siempre en el mismo orden (5.3): el de la importación, las intervenciones por id
 * y los repuestos por id, para no trabarse con alguien que está cargando un uso.
 */
import type pg from 'pg';
import { leerCostos, textoComprobante, topeMensajes, type ComprobanteLeido } from './leerCostos.ts';
import {
  bloquearImportaciones,
  bloquearIntervencionesOrdenadas,
  dejarSinProcesar,
  reevaluarSinIntervencion,
} from './asignacion.ts';
import { recalcularCostosIntervencion } from '../intervenciones/costos.ts';
import { ErrorNegocio } from '../intervenciones/errores.ts';

export type OrigenImportacion = 'ARCHIVO' | 'MAIL';
export type EstadoImportacion = 'IMPORTADA' | 'CON_ERRORES' | 'RECHAZADA';

export interface EntradaImportacion {
  bytes: Uint8Array;
  nombreArchivo: string;
  origen: OrigenImportacion;
  remitente?: string | null;
  /** CO2b: el Message-ID del mail, para poder rastrearlo. Queda en el detalle. */
  messageId?: string | null;
  usuarioId?: number | null;
  simular?: boolean;
}

/** 4.3: la respuesta, igual con `simular` (sin `id`). */
/** CO4, 4.3: lo que sumó este archivo en una intervención, o lo que fue al stock (`intervencion` nula). */
export interface ImportePorIntervencion {
  intervencion: { id: number; maquina: { codigo: string | null; nombre: string } } | null;
  importe: number;
}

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
  /** CO3, 5.2: de los renglones nuevos, los que ya suman en su intervención. */
  asignados: number;
  /** Los que tiene que mirar una persona. */
  por_revisar: number;
  /** Los de repuestos con stock: no suman en la intervención. */
  al_stock: number;
  /** La suma de costo_total de los nuevos. */
  total: number;
  /** Solo lo nuevo que quedó asignado, por intervención, y al final lo del stock. */
  por_intervencion: ImportePorIntervencion[];
  /** Los que ya estaban con otros datos: "la factura A 0003-00001542". */
  comprobantes_distintos: string[];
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
    await bloquearImportaciones(client);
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
      asignados: 0,
      por_revisar: 0,
      al_stock: 0,
      total: 0,
      por_intervencion: [],
      comprobantes_distintos: [],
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
    const proveedoresPorCodigo = new Map<string, number | null>();
    let totalCentavos = 0n;

    // Los que no estaban. Lo demás no cambia nada
    const nuevos: ComprobanteLeido[] = [];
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
          resultado.comprobantes_distintos.push(textoComprobante(c));
          advertencias.push({
            linea: c.linea,
            texto: `Línea ${c.linea}: ${textoComprobante(c)} ya estaba, con datos distintos. No se cambió nada`,
          });
        }
        continue;
      }
      nuevos.push(c);
    }

    // 5.3: todas las intervenciones juntas y por id: las de los renglones y las de sus requerimientos
    const renglonesNuevos = nuevos.flatMap((c) => c.renglones);
    const requerimientos = [...new Set(renglonesNuevos.map((r) => r.requerimiento).filter((n): n is number => n !== null))];
    const intervencionDeRequerimiento = new Map<number, number>();
    // D-054: los que son para stock no tienen intervención
    const paraStock = new Set<number>();
    if (requerimientos.length > 0) {
      const s = await client.query('SELECT id, intervencion_id FROM solicitudes_compra WHERE id = ANY($1::bigint[])', [requerimientos]);
      for (const f of s.rows) {
        if (f.intervencion_id === null) paraStock.add(Number(f.id));
        else intervencionDeRequerimiento.set(Number(f.id), Number(f.intervencion_id));
      }
    }
    const intervenciones = await bloquearIntervencionesOrdenadas(client, [
      ...renglonesNuevos.map((r) => r.intervencion).filter((n): n is number => n !== null),
      ...intervencionDeRequerimiento.values(),
    ]);
    const vigente = (id: number | null | undefined) => (id != null && intervenciones.get(id)?.eliminada === false ? id : null);

    // Y después los repuestos, también por id: su último costo puede cambiar (2.5)
    const codigos = [...new Set(renglonesNuevos.map((r) => r.articuloCodigo?.trim().toUpperCase()).filter((x): x is string => !!x))];
    const repuestosPorCodigo = new Map<string, number>();
    if (codigos.length > 0 || paraStock.size > 0) {
      const rep = await client.query(
        `SELECT id, upper(trim(codigo_externo)) AS clave FROM repuestos
         WHERE upper(trim(codigo_externo)) = ANY($1::text[])
            OR id IN (SELECT pr.repuesto_id FROM pedidos_repuesto pr WHERE pr.solicitud_id = ANY($2::bigint[]))
         ORDER BY id FOR UPDATE`,
        [codigos, [...paraStock]]
      );
      for (const f of rep.rows) if (f.clave) repuestosPorCodigo.set(f.clave, Number(f.id));
    }

    const idsNuevos: number[] = [];
    // Cada intervención que recibe algo, con sus renglones nuevos y la primera línea
    const porIntervencion = new Map<number, { renglones: number[]; linea: number }>();
    for (const c of nuevos) {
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
          repuestoId = repuestosPorCodigo.get(r.articuloCodigo.trim().toUpperCase()) ?? null;
          if (repuestoId === null) anotarFaltante(articulosFaltantes, r.articuloCodigo, 1, r.linea);
        }

        // 1.6: el número se guarda como vino; la intervención, solo si existe y no está eliminada
        const intervencionId = vigente(r.intervencion);
        // CO3, regla 2: si no, la de su requerimiento
        const delRequerimiento = r.requerimiento !== null ? vigente(intervencionDeRequerimiento.get(r.requerimiento)) : null;
        // 9.2: con dos intervenciones distintas, no va a ninguna
        // D-054: uno para stock no lleva intervención
        const esStock = r.requerimiento !== null && paraStock.has(r.requerimiento);
        const noCoincide =
          intervencionId !== null && (esStock || (delRequerimiento !== null && intervencionId !== delRequerimiento));
        const porRequerimiento = esStock
          ? `. Va al stock, por el requerimiento ${r.requerimiento}`
          : delRequerimiento === null
            ? ''
            : `. Va a la N.º ${delRequerimiento}, la del requerimiento ${r.requerimiento}`;
        if (r.intervencion === null) {
          if (delRequerimiento === null && !esStock) {
            advertencias.push({ linea: r.linea, texto: `Línea ${r.linea}: sin número de intervención. Mantenimiento la elige a mano` });
          }
        } else if (!intervenciones.has(r.intervencion)) {
          advertencias.push({ linea: r.linea, texto: `Línea ${r.linea}: la intervención N.º ${r.intervencion} no existe${porRequerimiento}` });
        } else if (intervencionId === null) {
          advertencias.push({ linea: r.linea, texto: `Línea ${r.linea}: la intervención N.º ${r.intervencion} está eliminada${porRequerimiento}` });
        } else if (noCoincide) {
          advertencias.push({
            linea: r.linea,
            texto: `Línea ${r.linea}: dice N.º ${intervencionId}, pero el requerimiento ${r.requerimiento} es ${
              esStock ? 'para stock' : `de la N.º ${delRequerimiento}`
            }. Mantenimiento la elige a mano`,
          });
        }
        const destino = noCoincide ? null : (intervencionId ?? delRequerimiento);
        if (destino === null && !noCoincide && !esStock) resultado.sin_intervencion++;

        const ins = await client.query(
          `INSERT INTO comprobante_renglones
             (comprobante_id, orden, intervencion_numero, intervencion_id, requerimiento, repuesto_id,
              articulo_codigo, descripcion, cantidad, costo_unitario, costo_total)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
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
        const renglonId = Number(ins.rows[0].id);
        idsNuevos.push(renglonId);
        if (destino !== null) {
          const d = porIntervencion.get(destino);
          if (d) d.renglones.push(renglonId);
          else porIntervencion.set(destino, { renglones: [renglonId], linea: r.linea });
        }
        resultado.renglones++;
        totalCentavos += centavos(r.costoTotal);
      }
    }

    // CO3, 5.2: cada renglón nuevo a su intervención, ya bloqueada, y su costo. De paso se vuelve a
    // evaluar lo que estaba por revisar en ella (2.2)
    if (idsNuevos.length > 0) {
      await reevaluarSinIntervencion(client, idsNuevos);
      await client.query('SAVEPOINT por_intervencion');
      for (const [id, d] of [...porIntervencion].sort(([a], [b]) => a - b)) {
        try {
          await recalcularCostosIntervencion(client, id);
          await client.query('RELEASE SAVEPOINT por_intervencion; SAVEPOINT por_intervencion');
        } catch (error) {
          // 2.2: una intervención con un ajuste que no da no hace fallar el archivo
          if (!(error instanceof ErrorNegocio) || (error.codigo !== 'TOTAL_NEGATIVO' && error.codigo !== 'TOTAL_FUERA_DE_RANGO')) throw error;
          await client.query('ROLLBACK TO SAVEPOINT por_intervencion');
          await dejarSinProcesar(client, id, d.renglones);
          advertencias.push({
            linea: d.linea,
            texto: `Línea ${d.linea}: con estos costos, el total de la intervención N.º ${id} ${
              error.codigo === 'TOTAL_NEGATIVO' ? 'quedaría negativo' : 'superaría el máximo'
            }. Quedan por revisar`,
          });
        }
      }
      const e = await client.query(
        `SELECT count(*) FILTER (WHERE estado = 'ASIGNADO')::int AS asignados,
                count(*) FILTER (WHERE estado = 'PENDIENTE')::int AS por_revisar,
                count(*) FILTER (WHERE estado = 'STOCK')::int AS al_stock
         FROM renglon_asignaciones WHERE renglon_id = ANY($1::bigint[])`,
        [idsNuevos]
      );
      resultado.asignados = Number(e.rows[0].asignados);
      resultado.por_revisar = Number(e.rows[0].por_revisar);
      resultado.al_stock = Number(e.rows[0].al_stock);

      const p = await client.query(
        `SELECT i.id, m.codigo, m.nombre, SUM(r.costo_total) AS importe
         FROM renglon_asignaciones a
         JOIN comprobante_renglones r ON r.id = a.renglon_id
         LEFT JOIN intervenciones i ON i.id = a.intervencion_id AND a.estado = 'ASIGNADO'
         LEFT JOIN maquinas m ON m.id = i.maquina_id
         WHERE a.renglon_id = ANY($1::bigint[]) AND a.estado IN ('ASIGNADO', 'STOCK')
         GROUP BY i.id, m.id ORDER BY i.id NULLS LAST`,
        [idsNuevos]
      );
      resultado.por_intervencion = p.rows.map((f) => ({
        intervencion: f.id === null ? null : { id: Number(f.id), maquina: { codigo: f.codigo || null, nombre: f.nombre } },
        importe: Number(f.importe),
      }));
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
          asignados: resultado.asignados,
          por_revisar: resultado.por_revisar,
          al_stock: resultado.al_stock,
          total: resultado.total,
          errores: resultado.errores,
          advertencias: resultado.advertencias,
          ...(entrada.messageId ? { message_id: entrada.messageId } : {}),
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
