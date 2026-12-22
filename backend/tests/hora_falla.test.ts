import { test } from 'node:test';
import assert from 'node:assert';
import { sign } from 'hono/jwt';
import { pool } from '../functions/db.ts';
import { clienteSano } from './conexion.ts';
import app from '../functions/api.ts';
import { JWT_SECRET } from '../functions/config.ts';

// Identificación estricta de la rama de Neon
const dbUrl = process.env.DATABASE_URL || '';
const testBranchId = process.env.NEON_TEST_BRANCH_ID;

if (!testBranchId || !dbUrl.includes(testBranchId) || dbUrl.includes('ep-broad-fog-b5p3znyl')) {
  console.error('===============================================================');
  console.error(' BLOQUEO DE SEGURIDAD (HORA DE LA FALLA TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

/** ISO de hace `min` minutos (negativo: en el futuro). */
const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const ms = (v: string | Date) => new Date(v).getTime();

test('Etapa HF1 — La hora real de la falla (HF-01 a HF-12)', async (t) => {
  let client = await pool.connect();
  const suf = `${Date.now()}`;
  const usuarioIds: number[] = [];
  const intervencionIds: number[] = [];
  let plantaId = 0;
  let sectorId = 0;
  let maquinaId = 0;

  const token = async (id: number, legajo: string) =>
    sign({ sub: String(id), legajo, sv: 1, exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET, 'HS256');

  const pedir = async (metodo: string, ruta: string, tok: string, cuerpo?: unknown) => {
    const res = await app.request(ruta, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
    });
    const texto = await res.text();
    return { status: res.status, cuerpo: texto ? JSON.parse(texto) : null };
  };

  try {
    const perfil = async (nombre: string) =>
      Number((await client.query('SELECT id FROM perfiles WHERE nombre = $1', [nombre])).rows[0].id);
    const crearUsuario = async (legajo: string, perfilNombre: string) => {
      const r = await client.query(
        `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
         VALUES ($1, 'Persona', 'HF1', 'x', $2, TRUE, 1) RETURNING id`,
        [legajo, await perfil(perfilNombre)]
      );
      const id = Number(r.rows[0].id);
      usuarioIds.push(id);
      return { id, tok: await token(id, legajo) };
    };

    const r1 = await crearUsuario(`HF_R1_${suf}`, 'RESPONSABLE_MANTENIMIENTO');
    const r2 = await crearUsuario(`HF_R2_${suf}`, 'RESPONSABLE_MANTENIMIENTO');

    plantaId = Number((await client.query(
      'INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`PL_HF_${suf}`]
    )).rows[0].id);
    sectorId = Number((await client.query(
      'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`S_HF_${suf}`, plantaId]
    )).rows[0].id);
    maquinaId = Number((await client.query(
      'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
      [`HF_${suf}`, `Maquina HF ${suf}`, sectorId]
    )).rows[0].id);

    /** Crea una correctiva por la API y anota su id para borrarla. */
    const crear = async (extra: Record<string, unknown> = {}) => {
      const r = await pedir('POST', '/api/intervenciones', r1.tok, {
        maquina_id: maquinaId,
        descripcion: `Falla de prueba HF ${suf}`,
        detiene_maquina: false,
        ...extra,
      });
      if (r.status === 201) intervencionIds.push(Number(r.cuerpo.id));
      return r;
    };
    const fila = async (id: number) =>
      (await client.query(
        `SELECT i.fecha_creacion, i.fecha_falla, i.fecha_inicio, vit.espera_minutos, vit.tiempo_total_minutos,
                vit.inactividad_minutos
         FROM intervenciones i JOIN v_intervencion_tiempos vit ON vit.intervencion_id = i.id WHERE i.id = $1`,
        [id]
      )).rows[0];

    // =========================================================================
    await t.test('HF-01: Sin fecha_falla, la hora de la falla es la hora de carga', async () => {
      const r = await crear();
      assert.strictEqual(r.status, 201);
      const f = await fila(r.cuerpo.id);
      assert.strictEqual(ms(f.fecha_falla), ms(f.fecha_creacion));
      assert.strictEqual(ms(r.cuerpo.fecha_falla), ms(f.fecha_creacion));
      // El aviso no lleva las dos horas
      const n = await client.query(
        `SELECT mensaje FROM notificaciones WHERE tipo_evento = 'FALLA_REGISTRADA' AND intervencion_id = $1 AND usuario_id = $2`,
        [r.cuerpo.id, r2.id]
      );
      assert.strictEqual(n.rows.length, 1);
      assert.match(n.rows[0].mensaje, /^Sector: /);
    });

    // =========================================================================
    await t.test('HF-02: Falla 2 horas antes con la máquina detenida: la detención, la inactividad, la espera y el aviso', async () => {
      const falla = hace(120);
      const r = await crear({ fecha_falla: falla, detiene_maquina: true });
      assert.strictEqual(r.status, 201);
      const id = Number(r.cuerpo.id);
      const f = await fila(id);
      assert.strictEqual(ms(f.fecha_falla), ms(falla));
      assert.ok(ms(f.fecha_creacion) - ms(falla) >= 119 * 60_000, 'La carga queda 2 horas después');

      const p = await client.query('SELECT desde, hasta FROM intervencion_periodos_detencion WHERE intervencion_id = $1', [id]);
      assert.strictEqual(p.rows.length, 1);
      assert.strictEqual(ms(p.rows[0].desde), ms(falla), 'La detención empieza a la hora de la falla');
      assert.strictEqual(p.rows[0].hasta, null);
      assert.ok(f.inactividad_minutos >= 119 && f.inactividad_minutos <= 121, `inactividad ${f.inactividad_minutos}`);
      // 3.1: la espera (sin iniciar) se cuenta desde la falla
      assert.ok(f.espera_minutos >= 119 && f.espera_minutos <= 121, `espera ${f.espera_minutos}`);

      // El detalle devuelve las dos horas
      const d = await pedir('GET', `/api/intervenciones/${id}`, r1.tok);
      assert.strictEqual(d.status, 200);
      assert.strictEqual(ms(d.cuerpo.fecha_falla), ms(falla));
      assert.ok(d.cuerpo.tiempos.espera_minutos >= 119);

      // 4.4: el aviso dice las dos horas
      const n = await client.query(
        `SELECT mensaje FROM notificaciones WHERE tipo_evento = 'FALLA_REGISTRADA' AND intervencion_id = $1 AND usuario_id = $2`,
        [id, r2.id]
      );
      assert.strictEqual(n.rows.length, 1);
      assert.match(
        n.rows[0].mensaje,
        /^Falla (a las|el \d{2}\/\d{2} a las) \d{1,2}:\d{2}, reportada (a las|el \d{2}\/\d{2} a las) \d{1,2}:\d{2}\. Sector: /
      );
    });

    // =========================================================================
    await t.test('HF-03: Fuera de rango: 422 FECHA_FALLA_FUERA_DE_RANGO; un minuto de tolerancia', async () => {
      const antes = Number((await client.query('SELECT count(*)::int AS n FROM intervenciones WHERE maquina_id = $1', [maquinaId])).rows[0].n);

      const futura = await crear({ fecha_falla: hace(-10) });
      assert.strictEqual(futura.status, 422);
      assert.strictEqual(futura.cuerpo.codigo, 'FECHA_FALLA_FUERA_DE_RANGO');

      const vieja = await crear({ fecha_falla: hace(8 * 24 * 60) });
      assert.strictEqual(vieja.status, 422);
      assert.strictEqual(vieja.cuerpo.codigo, 'FECHA_FALLA_FUERA_DE_RANGO');

      const sinZona = await crear({ fecha_falla: '2026-12-21T08:00' });
      assert.strictEqual(sinZona.status, 422);
      assert.strictEqual(sinZona.cuerpo.codigo, 'DATOS_INVALIDOS');

      const numero = await crear({ fecha_falla: 12345 });
      assert.strictEqual(numero.status, 422);
      assert.strictEqual(numero.cuerpo.codigo, 'DATOS_INVALIDOS');

      const despues = Number((await client.query('SELECT count(*)::int AS n FROM intervenciones WHERE maquina_id = $1', [maquinaId])).rows[0].n);
      assert.strictEqual(despues, antes, 'Un rechazo no crea nada');

      // 30 segundos adelantada (reloj del equipo): se acepta y queda en la hora de carga
      const adelantada = await crear({ fecha_falla: hace(-0.5) });
      assert.strictEqual(adelantada.status, 201);
      const f = await fila(adelantada.cuerpo.id);
      assert.strictEqual(ms(f.fecha_falla), ms(f.fecha_creacion));

      // 6 días y 23 horas atrás: dentro del rango
      const seisDias = await crear({ fecha_falla: hace(7 * 24 * 60 - 60) });
      assert.strictEqual(seisDias.status, 201);
    });

    // =========================================================================
    await t.test('HF-04: Iniciar y resolver ahora con horas entre la falla y la carga', async () => {
      // Iniciar
      const a = await crear({ fecha_falla: hace(180) });
      const antesDeLaFalla = await pedir('POST', `/api/intervenciones/${a.cuerpo.id}/iniciar`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        fecha_inicio: hace(240),
      });
      assert.strictEqual(antesDeLaFalla.status, 422);
      assert.strictEqual(antesDeLaFalla.cuerpo.codigo, 'FECHA_INCOHERENTE');

      const inicio = hace(120);
      const ok = await pedir('POST', `/api/intervenciones/${a.cuerpo.id}/iniciar`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        fecha_inicio: inicio,
      });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));
      const fa = await fila(a.cuerpo.id);
      assert.strictEqual(ms(fa.fecha_inicio), ms(inicio));
      assert.ok(fa.espera_minutos >= 59 && fa.espera_minutos <= 61, `espera ${fa.espera_minutos}`);

      // Resolver ahora
      const b = await crear({ fecha_falla: hace(180) });
      const resuelta = await pedir('POST', `/api/intervenciones/${b.cuerpo.id}/resolver-ahora`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        fecha_inicio: hace(150),
        fecha_finalizacion: hace(60),
        trabajo_realizado: 'Cambio de correa',
        ejecucion: 'INTERNA',
      });
      assert.strictEqual(resuelta.status, 200, JSON.stringify(resuelta.cuerpo));
      const fb = await fila(b.cuerpo.id);
      assert.ok(fb.espera_minutos >= 29 && fb.espera_minutos <= 31, `espera ${fb.espera_minutos}`);
      // 3.1: el tiempo total va de la falla a la finalización
      assert.ok(fb.tiempo_total_minutos >= 119 && fb.tiempo_total_minutos <= 121, `total ${fb.tiempo_total_minutos}`);

      const c = await crear({ fecha_falla: hace(180) });
      const antes = await pedir('POST', `/api/intervenciones/${c.cuerpo.id}/resolver-ahora`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        fecha_inicio: hace(200),
        trabajo_realizado: 'Cambio de correa',
        ejecucion: 'INTERNA',
      });
      assert.strictEqual(antes.status, 422);
      assert.strictEqual(antes.cuerpo.codigo, 'FECHA_INCOHERENTE');
    });

    // =========================================================================
    await t.test('HF-05: Registrar una detención después con desde entre la falla y la carga', async () => {
      const a = await crear({ fecha_falla: hace(180) });
      const antes = await pedir('POST', `/api/intervenciones/${a.cuerpo.id}/registrar-detencion`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        desde: hace(200),
        observacion: 'Se paró sola',
      });
      assert.strictEqual(antes.status, 422);
      assert.strictEqual(antes.cuerpo.codigo, 'FECHA_INCOHERENTE');

      const desde = hace(120);
      const ok = await pedir('POST', `/api/intervenciones/${a.cuerpo.id}/registrar-detencion`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        desde,
        observacion: 'Se paró sola',
      });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));
      const p = await client.query('SELECT desde FROM intervencion_periodos_detencion WHERE intervencion_id = $1', [a.cuerpo.id]);
      assert.strictEqual(ms(p.rows[0].desde), ms(desde));
    });

    // =========================================================================
    await t.test('HF-06: Corregir la hora de la falla, con su auditoría y sus límites', async () => {
      const a = await crear({ fecha_falla: hace(60) });
      const id = Number(a.cuerpo.id);
      const anterior = (await fila(id)).fecha_falla;

      const nueva = hace(120);
      const ok = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: nueva });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));
      assert.strictEqual(ms(ok.cuerpo.fecha_falla), ms(nueva));
      assert.strictEqual(ms((await fila(id)).fecha_falla), ms(nueva));

      const aud = await client.query(
        `SELECT tipo_evento, campo_modificado, valor_anterior, valor_nuevo, realizado_por_usuario_id
         FROM intervencion_auditoria WHERE intervencion_id = $1 AND campo_modificado = 'fecha_falla'`,
        [id]
      );
      assert.strictEqual(aud.rows.length, 1);
      assert.strictEqual(aud.rows[0].tipo_evento, 'CORRECCION_FECHA');
      assert.strictEqual(ms(aud.rows[0].valor_anterior), ms(anterior));
      assert.strictEqual(ms(aud.rows[0].valor_nuevo), ms(nueva));
      assert.strictEqual(Number(aud.rows[0].realizado_por_usuario_id), r1.id);

      const igual = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: nueva });
      assert.strictEqual(igual.status, 422);
      assert.strictEqual(igual.cuerpo.codigo, 'SIN_CAMBIOS');

      // Los 7 días cuentan desde la carga; nunca después de la carga
      const vieja = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        fecha_falla: hace(7 * 24 * 60 + 60),
      });
      assert.strictEqual(vieja.status, 422);
      assert.strictEqual(vieja.cuerpo.codigo, 'FECHA_FALLA_FUERA_DE_RANGO');
      const futura = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: hace(-5) });
      assert.strictEqual(futura.status, 422);
      assert.strictEqual(futura.cuerpo.codigo, 'FECHA_FALLA_FUERA_DE_RANGO');
      const nula = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: null });
      assert.strictEqual(nula.status, 422);
      assert.strictEqual(nula.cuerpo.codigo, 'DATOS_INVALIDOS');

      // No puede quedar después del comienzo de una detención
      const det = await pedir('POST', `/api/intervenciones/${id}/registrar-detencion`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        desde: hace(90),
        observacion: 'Se paró sola',
      });
      assert.strictEqual(det.status, 200, JSON.stringify(det.cuerpo));
      const trasDetencion = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: hace(80) });
      assert.strictEqual(trasDetencion.status, 422);
      assert.strictEqual(trasDetencion.cuerpo.codigo, 'FECHA_INCOHERENTE');

      // Ni después del inicio del trabajo
      const ini = await pedir('POST', `/api/intervenciones/${id}/iniciar`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_inicio: hace(100) });
      assert.strictEqual(ini.status, 200, JSON.stringify(ini.cuerpo));
      const trasInicio = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'EN_PROCESO', fecha_falla: hace(95) });
      assert.strictEqual(trasInicio.status, 422);
      assert.strictEqual(trasInicio.cuerpo.codigo, 'FECHA_INCOHERENTE');

      // Antes de las dos, en EN_PROCESO, se acepta
      const enProceso = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'EN_PROCESO', fecha_falla: hace(150) });
      assert.strictEqual(enProceso.status, 200, JSON.stringify(enProceso.cuerpo));
    });

    // =========================================================================
    await t.test('HF-07: No se corrige en FINALIZADA ni en CANCELADA', async () => {
      const a = await crear({ fecha_falla: hace(120) });
      const resuelta = await pedir('POST', `/api/intervenciones/${a.cuerpo.id}/resolver-ahora`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        fecha_inicio: hace(100),
        fecha_finalizacion: hace(50),
        trabajo_realizado: 'Ajuste de sensor',
        ejecucion: 'INTERNA',
      });
      assert.strictEqual(resuelta.status, 200, JSON.stringify(resuelta.cuerpo));
      const fin = await pedir('PATCH', `/api/intervenciones/${a.cuerpo.id}`, r1.tok, { estado_esperado: 'FINALIZADA', fecha_falla: hace(130) });
      assert.strictEqual(fin.status, 409);
      assert.strictEqual(fin.cuerpo.codigo, 'EDICION_NO_PERMITIDA');

      const b = await crear({ fecha_falla: hace(120) });
      const cancelada = await pedir('POST', `/api/intervenciones/${b.cuerpo.id}/cancelar`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        motivo: 'Se reportó dos veces',
      });
      assert.strictEqual(cancelada.status, 200, JSON.stringify(cancelada.cuerpo));
      const can = await pedir('PATCH', `/api/intervenciones/${b.cuerpo.id}`, r1.tok, { estado_esperado: 'CANCELADA', fecha_falla: hace(130) });
      assert.strictEqual(can.status, 409);
      assert.strictEqual(can.cuerpo.codigo, 'EDICION_NO_PERMITIDA');
    });

    // =========================================================================
    await t.test('HF-08: Una preventiva no tiene hora de falla y mantiene los límites de siempre', async () => {
      const tipo = Number((await client.query(`SELECT id FROM tipos_intervencion WHERE codigo = 'PREVENTIVO'`)).rows[0].id);
      const id = Number((await client.query(
        `INSERT INTO intervenciones (maquina_id, tipo_intervencion_id, creado_por_usuario_id, descripcion, estado, fecha_creacion)
         VALUES ($1, $2, $3, 'Preventiva HF', 'PENDIENTE', NOW() - INTERVAL '1 hour') RETURNING id`,
        [maquinaId, tipo, r1.id]
      )).rows[0].id);
      intervencionIds.push(id);

      const d = await pedir('GET', `/api/intervenciones/${id}`, r1.tok);
      assert.strictEqual(d.status, 200);
      assert.strictEqual(d.cuerpo.fecha_falla, null);

      const antesDeCrear = await pedir('POST', `/api/intervenciones/${id}/registrar-detencion`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        desde: hace(120),
        observacion: 'Parada para el preventivo',
      });
      assert.strictEqual(antesDeCrear.status, 422);
      assert.strictEqual(antesDeCrear.cuerpo.codigo, 'FECHA_INCOHERENTE');

      const ok = await pedir('POST', `/api/intervenciones/${id}/registrar-detencion`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        desde: hace(30),
        observacion: 'Parada para el preventivo',
      });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));

      const corregir = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: hace(90) });
      assert.strictEqual(corregir.status, 422);
      assert.strictEqual(corregir.cuerpo.codigo, 'DATOS_INVALIDOS');
      assert.strictEqual((await fila(id)).fecha_falla, null);
    });

    // D-043: corregir la hora de la falla mueve la detención que empezó con ella
    const periodos = async (id: number) =>
      (await client.query(
        'SELECT id, desde, hasta FROM intervencion_periodos_detencion WHERE intervencion_id = $1 ORDER BY id',
        [id]
      )).rows;
    const audDetencion = async (id: number) =>
      (await client.query(
        `SELECT tipo_evento, valor_anterior, valor_nuevo, realizado_por_usuario_id FROM intervencion_auditoria
         WHERE intervencion_id = $1 AND campo_modificado = 'desde_detencion' ORDER BY id`,
        [id]
      )).rows;

    // =========================================================================
    await t.test('HF-09: Hora anterior: la parada que empezó con la falla se mueve y queda auditada', async () => {
      const falla = hace(60);
      const a = await crear({ fecha_falla: falla, detiene_maquina: true });
      assert.strictEqual(a.status, 201, JSON.stringify(a.cuerpo));
      const id = Number(a.cuerpo.id);
      const [p0] = await periodos(id);
      assert.strictEqual(ms(p0.desde), ms(falla));

      const nueva = hace(120);
      const ok = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: nueva });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));
      const ps = await periodos(id);
      assert.strictEqual(ps.length, 1);
      assert.strictEqual(ms(ps[0].desde), ms(nueva), 'El inicio de la parada sigue a la falla');
      assert.strictEqual(ps[0].hasta, null);
      const f = await fila(id);
      assert.ok(f.inactividad_minutos >= 119 && f.inactividad_minutos <= 121, `inactividad ${f.inactividad_minutos}`);

      const aud = await audDetencion(id);
      assert.strictEqual(aud.length, 1);
      assert.strictEqual(aud[0].tipo_evento, 'CORRECCION_FECHA');
      assert.strictEqual(ms(aud[0].valor_anterior), ms(falla));
      assert.strictEqual(ms(aud[0].valor_nuevo), ms(nueva));
      assert.strictEqual(Number(aud[0].realizado_por_usuario_id), r1.id);
    });

    // =========================================================================
    await t.test('HF-10: Hora posterior: la parada se mueve; no vale el límite de su propio comienzo', async () => {
      const falla = hace(120);
      const a = await crear({ fecha_falla: falla, detiene_maquina: true });
      assert.strictEqual(a.status, 201, JSON.stringify(a.cuerpo));
      const id = Number(a.cuerpo.id);

      const nueva = hace(60);
      const ok = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: nueva });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));
      assert.strictEqual(ms((await fila(id)).fecha_falla), ms(nueva));
      const ps = await periodos(id);
      assert.strictEqual(ms(ps[0].desde), ms(nueva));
      assert.strictEqual(ps[0].hasta, null);
      assert.strictEqual((await audDetencion(id)).length, 1);

      // Los demás límites siguen: nunca después de la carga
      const futura = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: hace(-5) });
      assert.strictEqual(futura.status, 422);
      assert.strictEqual(futura.cuerpo.codigo, 'FECHA_FALLA_FUERA_DE_RANGO');
      assert.strictEqual(ms((await periodos(id))[0].desde), ms(nueva), 'Un rechazo no mueve la parada');
    });

    // =========================================================================
    await t.test('HF-11: Detención cerrada: se mueve, no pasa de su fin y se recalcula la inactividad', async () => {
      const falla = hace(180);
      const a = await crear({ fecha_falla: falla, detiene_maquina: true });
      assert.strictEqual(a.status, 201, JSON.stringify(a.cuerpo));
      const id = Number(a.cuerpo.id);
      const [p0] = await periodos(id);
      const hasta = hace(100);
      const rec = await pedir('POST', `/api/maquinas/${maquinaId}/confirmar-recuperacion`, r1.tok, {
        periodo_ids: [Number(p0.id)],
        fecha_recuperacion: hasta,
        observacion: 'Volvió a andar',
      });
      assert.strictEqual(rec.status, 200, JSON.stringify(rec.cuerpo));
      const inactividad = async () =>
        Number((await client.query('SELECT tiempo_inactividad_minutos FROM intervenciones WHERE id = $1', [id])).rows[0].tiempo_inactividad_minutos);
      assert.strictEqual(await inactividad(), 80);

      // Después del fin de la parada: no
      const trasFin = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: hace(90) });
      assert.strictEqual(trasFin.status, 422);
      assert.strictEqual(trasFin.cuerpo.codigo, 'FECHA_INCOHERENTE');
      assert.strictEqual(ms((await periodos(id))[0].desde), ms(falla));

      const nueva = hace(240);
      const ok = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: nueva });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));
      const ps = await periodos(id);
      assert.strictEqual(ms(ps[0].desde), ms(nueva));
      assert.strictEqual(ms(ps[0].hasta), ms(hasta), 'El fin no cambia');
      assert.strictEqual(await inactividad(), 140);
      assert.strictEqual((await audDetencion(id)).length, 1);
    });

    // =========================================================================
    await t.test('HF-12: Una detención registrada aparte no se mueve y sigue siendo límite', async () => {
      const falla = hace(180);
      const a = await crear({ fecha_falla: falla });
      assert.strictEqual(a.status, 201, JSON.stringify(a.cuerpo));
      const id = Number(a.cuerpo.id);
      const desde = hace(120);
      const det = await pedir('POST', `/api/intervenciones/${id}/registrar-detencion`, r1.tok, {
        estado_esperado: 'PENDIENTE',
        desde,
        observacion: 'Se paró sola',
      });
      assert.strictEqual(det.status, 200, JSON.stringify(det.cuerpo));

      const ok = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: hace(150) });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));
      assert.strictEqual(ms((await periodos(id))[0].desde), ms(desde), 'La detención aparte no se mueve');
      assert.strictEqual((await audDetencion(id)).length, 0);

      const trasDetencion = await pedir('PATCH', `/api/intervenciones/${id}`, r1.tok, { estado_esperado: 'PENDIENTE', fecha_falla: hace(100) });
      assert.strictEqual(trasDetencion.status, 422);
      assert.strictEqual(trasDetencion.cuerpo.codigo, 'FECHA_INCOHERENTE');
    });
  } finally {
    client = await clienteSano(client);
    try {
      if (intervencionIds.length > 0) {
        const ids = intervencionIds;
        await client.query('DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE intervencion_id = ANY($1))', [ids]);
        await client.query('DELETE FROM notificaciones WHERE intervencion_id = ANY($1)', [ids]);
        await client.query('DELETE FROM intervencion_auditoria WHERE intervencion_id = ANY($1)', [ids]);
        await client.query('DELETE FROM intervencion_periodos_detencion WHERE intervencion_id = ANY($1)', [ids]);
        await client.query('DELETE FROM historial_estados_intervencion WHERE intervencion_id = ANY($1)', [ids]);
        await client.query('DELETE FROM historial_estados_maquina WHERE intervencion_id = ANY($1)', [ids]);
        await client.query('DELETE FROM intervencion_costos WHERE intervencion_id = ANY($1)', [ids]);
        await client.query('DELETE FROM intervenciones WHERE id = ANY($1)', [ids]);
      }
      if (maquinaId) {
        await client.query('DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE maquina_id = $1)', [maquinaId]);
        await client.query('DELETE FROM notificaciones WHERE maquina_id = $1', [maquinaId]);
        await client.query('DELETE FROM historial_estados_maquina WHERE maquina_id = $1', [maquinaId]);
        await client.query('DELETE FROM maquinas WHERE id = $1', [maquinaId]);
      }
      if (sectorId) await client.query('DELETE FROM sectores WHERE id = $1', [sectorId]);
      if (plantaId) await client.query('DELETE FROM plantas WHERE id = $1', [plantaId]);
      if (usuarioIds.length > 0) {
        await client.query('DELETE FROM notificacion_envios WHERE notificacion_id IN (SELECT id FROM notificaciones WHERE usuario_id = ANY($1) OR generada_por_usuario_id = ANY($1))', [usuarioIds]);
        await client.query('DELETE FROM notificaciones WHERE usuario_id = ANY($1) OR generada_por_usuario_id = ANY($1)', [usuarioIds]);
        await client.query('DELETE FROM auditoria_permisos WHERE sobre_usuario_id = ANY($1) OR realizado_por_usuario_id = ANY($1)', [usuarioIds]);
        await client.query('DELETE FROM usuario_permiso WHERE usuario_id = ANY($1)', [usuarioIds]);
        await client.query('DELETE FROM usuarios WHERE id = ANY($1)', [usuarioIds]);
      }
    } finally {
      client.release();
    }
  }
});
