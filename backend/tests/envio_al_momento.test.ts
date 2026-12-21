// Las pruebas nunca mandan un mail de verdad
process.env.EMAIL_TRANSPORTE = 'simulado';

import { test } from 'node:test';
import assert from 'node:assert';
import bcrypt from 'bcryptjs';
import { Hono } from 'hono';
import { sign } from 'hono/jwt';
import { pool } from '../functions/db.ts';
import { clienteSano } from './conexion.ts';
import app from '../functions/api.ts';
import { JWT_SECRET } from '../functions/config.ts';
import { enviarAlTerminar, PRESUPUESTO_ENVIO_PEDIDO_MS } from '../functions/avisos/envioAlMomento.ts';
import { encolarEnvios } from '../functions/intervenciones/notificaciones.ts';
import { conTransaccion } from '../functions/intervenciones/transaccion.ts';
import {
  limpiarMensajesSimulados,
  mensajesSimulados,
  simularDemoraEmail,
  simularFallaEmail,
} from '../functions/avisos/transporteEmail.ts';

// Identificación estricta de la rama de Neon
const dbUrl = process.env.DATABASE_URL || '';
const testBranchId = process.env.NEON_TEST_BRANCH_ID;

if (!testBranchId || !dbUrl.includes(testBranchId) || dbUrl.includes('ep-broad-fog-b5p3znyl')) {
  console.error('===============================================================');
  console.error(' BLOQUEO DE SEGURIDAD (ENVÍO AL MOMENTO TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

async function tokenDe(u: { id: number; legajo: string }) {
  return sign(
    { sub: String(u.id), legajo: u.legajo, sv: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
    JWT_SECRET,
    'HS256'
  );
}

test('Etapa CP1 — Los avisos se mandan en el momento (EM-01 a EM-04)', async (t) => {
  let client = await pool.connect();

  const suf = Date.now();
  const createdUsuarioIds: number[] = [];
  const createdSectorIds: number[] = [];
  const createdMaquinaIds: number[] = [];
  const createdIntervencionIds: number[] = [];

  // Lo que la prueba cambia de la configuración, para dejarlo como estaba
  const inicio = (await client.query(
    `SELECT
       (SELECT row_to_json(c) FROM (SELECT activo, actualizado_en, actualizado_por_usuario_id
          FROM notificacion_canales WHERE canal = 'EMAIL') c) AS canal,
       (SELECT row_to_json(r) FROM (SELECT modo, actualizado_en, actualizado_por_usuario_id
          FROM notificacion_reglas WHERE tipo_evento = 'FALLA_REGISTRADA' AND canal = 'EMAIL') r) AS regla,
       (SELECT to_char(vencimientos_revisados_el, 'YYYY-MM-DD') FROM configuracion_sistema WHERE id = 1) AS vencimientos_el,
       (SELECT to_char(rutinas_revisadas_el, 'YYYY-MM-DD') FROM configuracion_sistema WHERE id = 1) AS rutinas_el`
  )).rows[0];

  try {
    const passHash = await bcrypt.hash('pass123', 10);
    const perfil = async (nombre: string) =>
      Number((await client.query('SELECT id FROM perfiles WHERE nombre = $1', [nombre])).rows[0].id);
    const critNormal = Number((await client.query(
      'SELECT id FROM criticidades WHERE NOT prioridad_alta AND activo ORDER BY orden, id LIMIT 1'
    )).rows[0].id);

    const sectorId = Number((await client.query(
      'INSERT INTO sectores (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`EM_Sector_${suf}`]
    )).rows[0].id);
    createdSectorIds.push(sectorId);
    const maquinaId = Number((await client.query(
      `INSERT INTO maquinas (codigo, nombre, sector_id, criticidad_id, activo)
       VALUES ($1, 'Maquina EM', $2, $3, TRUE) RETURNING id`,
      [`EM_M_${suf}`, sectorId, critNormal]
    )).rows[0].id);
    createdMaquinaIds.push(maquinaId);

    async function crearUsuario(clave: string, perfilNombre: string, conEmail: boolean) {
      const legajo = `EM_${clave}_${suf}`;
      const id = Number((await client.query(
        `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, email, sesion_version)
         VALUES ($1, $2, 'EM', $3, $4, TRUE, $5, 1) RETURNING id`,
        [legajo, clave, passHash, await perfil(perfilNombre), conEmail ? `${clave.toLowerCase()}_${suf}@sistema.test` : null]
      )).rows[0].id);
      createdUsuarioIds.push(id);
      await client.query('INSERT INTO usuario_sector (usuario_id, sector_id) VALUES ($1, $2)', [id, sectorId]);
      return { id, legajo, email: conEmail ? `${clave.toLowerCase()}_${suf}@sistema.test` : null, token: await tokenDe({ id, legajo }) };
    }
    // Los administradores reciben FALLA_REGISTRADA; el operario reporta y no se avisa a sí mismo
    const A1 = await crearUsuario('Admin1', 'ADMINISTRADOR', true);
    const otrosAdmins: Array<Awaited<ReturnType<typeof crearUsuario>>> = [];
    for (let i = 2; i <= 5; i++) otrosAdmins.push(await crearUsuario(`Admin${i}`, 'ADMINISTRADOR', true));
    const OP = await crearUsuario('Oper', 'OPERARIO', false);

    // El canal EMAIL activo y FALLA_REGISTRADA por mail siempre
    await client.query(`UPDATE notificacion_canales SET activo = TRUE WHERE canal = 'EMAIL'`);
    await client.query(`UPDATE notificacion_reglas SET modo = 'SIEMPRE' WHERE tipo_evento = 'FALLA_REGISTRADA' AND canal = 'EMAIL'`);

    const reportar = async (descripcion: string) => {
      const r = await app.request('/api/intervenciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OP.token}` },
        body: JSON.stringify({ maquina_id: maquinaId, descripcion, detiene_maquina: false }),
      });
      const cuerpo = await r.json();
      assert.strictEqual(r.status, 201, JSON.stringify(cuerpo));
      createdIntervencionIds.push(Number(cuerpo.id));
      return Number(cuerpo.id);
    };
    const enviosDe = async (intervencionId: number) =>
      (await client.query(
        `SELECT e.id, e.estado, e.intentos, e.ultimo_error, e.proximo_intento_en, n.usuario_id
         FROM notificacion_envios e JOIN notificaciones n ON n.id = e.notificacion_id
         WHERE n.intervencion_id = $1 AND e.canal = 'EMAIL' ORDER BY e.id`,
        [intervencionId]
      )).rows.map((x) => ({ ...x, id: Number(x.id), usuario_id: Number(x.usuario_id) }));

    // =========================================================================
    await t.test('EM-01: Una falla con EMAIL activo sale enviada al terminar el pedido, sin el disparador (CP1, 3.1)', async () => {
      limpiarMensajesSimulados();
      const id = await reportar(`Falla EM-01 ${suf}`);

      const envios = await enviosDe(id);
      const delAdmin = envios.find((e) => e.usuario_id === A1.id);
      assert.ok(delAdmin, 'Se encoló el envío del administrador');
      assert.strictEqual(delAdmin.estado, 'ENVIADO', 'Ya está enviado cuando el pedido responde');
      assert.strictEqual(delAdmin.intentos, 0);
      assert.ok(envios.every((e) => e.estado !== 'PENDIENTE'), 'No queda nada pendiente para el disparador');
      assert.ok(mensajesSimulados().some((m) => m.para === A1.email), 'El mail salió por el transporte');
    });

    // =========================================================================
    await t.test('EM-02: Si el mail falla, el pedido responde bien y el disparador lo reintenta (CP1, 3.2)', async () => {
      limpiarMensajesSimulados();
      simularFallaEmail(true);
      let id = 0;
      try {
        id = await reportar(`Falla EM-02 ${suf}`);
      } finally {
        simularFallaEmail(false);
      }

      const antes = (await enviosDe(id)).find((e) => e.usuario_id === A1.id);
      assert.ok(antes);
      assert.strictEqual(antes.estado, 'PENDIENTE');
      assert.strictEqual(antes.intentos, 1, 'Quedó un intento');
      assert.ok(antes.ultimo_error, 'Con el error anotado');
      assert.ok(antes.proximo_intento_en, 'Con el próximo intento programado');
      assert.strictEqual(mensajesSimulados().length, 0);

      // La corrida del disparador: las revisiones diarias, como hechas hoy, para que solo reintente
      await client.query(
        `UPDATE configuracion_sistema SET vencimientos_revisados_el = hoy_instalacion(), rutinas_revisadas_el = hoy_instalacion() WHERE id = 1`
      );
      await client.query(
        `UPDATE notificacion_envios SET proximo_intento_en = NOW() - INTERVAL '1 minute'
         WHERE id IN (SELECT e.id FROM notificacion_envios e JOIN notificaciones n ON n.id = e.notificacion_id WHERE n.intervencion_id = $1)`,
        [id]
      );
      const r = await app.request('/api/avisos/procesar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-neon-trigger-invocation-id': `em02-${suf}` },
        body: '{}',
      });
      assert.strictEqual(r.status, 200);

      const despues = (await enviosDe(id)).find((e) => e.usuario_id === A1.id);
      assert.ok(despues);
      assert.strictEqual(despues.estado, 'ENVIADO', 'El disparador lo reintentó');
      assert.ok(mensajesSimulados().some((m) => m.para === A1.email));
    });

    // =========================================================================
    await t.test('EM-03: Un pedido que hace rollback no manda nada; uno que falla deja el envío al disparador (CP1, 3.3)', async () => {
      // Un pedido de prueba con el mismo middleware de la API
      const mini = new Hono();
      mini.use('*', enviarAlTerminar());
      const encolar = async (cl: any, titulo: string) => {
        const n = Number((await cl.query(
          `INSERT INTO notificaciones (usuario_id, tipo_evento, prioridad, titulo, mensaje, generada_por_usuario_id)
           VALUES ($1, 'FALLA_REGISTRADA', 'NORMAL', $2, 'Mensaje EM-03', $3) RETURNING id`,
          [A1.id, titulo, OP.id]
        )).rows[0].id);
        await encolarEnvios(cl, [n]);
        return n;
      };
      // Encola y hace rollback; el manejador lo atrapa y responde bien igual
      mini.post('/rollback', async (c) => {
        try {
          await conTransaccion(async (cl) => {
            await encolar(cl, `EM-03 rollback ${suf}`);
            throw new Error('Rollback de prueba EM-03');
          });
        } catch {
          // se responde bien a propósito
        }
        return c.json({ ok: true }, 200);
      });
      // Encola y confirma, pero el pedido termina con error
      mini.post('/falla', async (c) => {
        await conTransaccion((cl) => encolar(cl, `EM-03 falla ${suf}`));
        return c.json({ error: 'Falla de prueba', codigo: 'CONFLICTO' }, 409);
      });

      limpiarMensajesSimulados();
      const r1 = await mini.request('/rollback', { method: 'POST' });
      assert.strictEqual(r1.status, 200);
      const n1 = (await client.query(
        `SELECT count(*)::int AS n FROM notificaciones WHERE titulo = $1`, [`EM-03 rollback ${suf}`]
      )).rows[0].n;
      assert.strictEqual(n1, 0, 'El rollback se llevó el aviso y su envío');
      assert.strictEqual(mensajesSimulados().length, 0, 'No se mandó nada');

      const r2 = await mini.request('/falla', { method: 'POST' });
      assert.strictEqual(r2.status, 409);
      const e2 = (await client.query(
        `SELECT e.estado, e.intentos FROM notificacion_envios e JOIN notificaciones n ON n.id = e.notificacion_id
         WHERE n.titulo = $1`, [`EM-03 falla ${suf}`]
      )).rows;
      assert.strictEqual(e2.length, 1);
      assert.strictEqual(e2[0].estado, 'PENDIENTE', 'Queda para el disparador');
      assert.strictEqual(e2[0].intentos, 0);
      assert.strictEqual(mensajesSimulados().length, 0, 'No se mandó nada');
    });

    // =========================================================================
    await t.test('EM-04: Lo que no entra en el presupuesto de 8 segundos queda pendiente (CP1, 3.4)', async () => {
      assert.strictEqual(PRESUPUESTO_ENVIO_PEDIDO_MS, 8000);
      limpiarMensajesSimulados();
      // Cada mail tarda 3 s: en 8 s entran como mucho 3 de los 5 o más envíos de la falla
      simularDemoraEmail(3000);
      const t0 = Date.now();
      let id = 0;
      try {
        id = await reportar(`Falla EM-04 ${suf}`);
      } finally {
        simularDemoraEmail(0);
      }
      const duracion = Date.now() - t0;

      const envios = await enviosDe(id);
      const misAdmins = new Set([A1.id, ...otrosAdmins.map((u) => u.id)]);
      assert.ok(envios.filter((e) => misAdmins.has(e.usuario_id)).length === 5, 'Un envío por administrador de la prueba');
      const enviados = envios.filter((e) => e.estado === 'ENVIADO');
      const pendientes = envios.filter((e) => e.estado === 'PENDIENTE');
      assert.ok(enviados.length >= 1, 'Se mandó lo que entró');
      assert.ok(enviados.length <= 3, 'No más de lo que entra en 8 s');
      assert.ok(pendientes.length >= 2, 'El resto quedó pendiente');
      assert.ok(pendientes.every((e) => e.intentos === 0 && e.proximo_intento_en === null), 'Sin intento: los manda el disparador');
      assert.strictEqual(enviados.length + pendientes.length, envios.length);
      // El presupuesto se revisa antes de cada mail: como mucho 8 s más el último mail, y el resto del pedido
      assert.ok(duracion < PRESUPUESTO_ENVIO_PEDIDO_MS + 3000 + 5000, `El pedido tardó ${duracion} ms`);
    });
  } finally {
    client = await clienteSano(client);
    try {
      simularFallaEmail(false);
      simularDemoraEmail(0);

      // La configuración, como estaba al empezar
      await client.query(
        `UPDATE notificacion_canales SET activo = $1, actualizado_en = $2, actualizado_por_usuario_id = $3 WHERE canal = 'EMAIL'`,
        [inicio.canal.activo, inicio.canal.actualizado_en, inicio.canal.actualizado_por_usuario_id]
      );
      await client.query(
        `UPDATE notificacion_reglas SET modo = $1, actualizado_en = $2, actualizado_por_usuario_id = $3
         WHERE tipo_evento = 'FALLA_REGISTRADA' AND canal = 'EMAIL'`,
        [inicio.regla.modo, inicio.regla.actualizado_en, inicio.regla.actualizado_por_usuario_id]
      );
      await client.query(
        'UPDATE configuracion_sistema SET vencimientos_revisados_el = $1::date, rutinas_revisadas_el = $2::date WHERE id = 1',
        [inicio.vencimientos_el, inicio.rutinas_el]
      );

      const ids = createdIntervencionIds;
      const usuarios = createdUsuarioIds;
      await client.query(
        `DELETE FROM notificacion_envios WHERE notificacion_id IN (
           SELECT id FROM notificaciones WHERE intervencion_id = ANY($1) OR usuario_id = ANY($2) OR generada_por_usuario_id = ANY($2))`,
        [ids, usuarios]
      );
      await client.query(
        'DELETE FROM notificaciones WHERE intervencion_id = ANY($1) OR usuario_id = ANY($2) OR generada_por_usuario_id = ANY($2)',
        [ids, usuarios]
      );
      if (ids.length > 0) {
        await client.query('DELETE FROM intervencion_auditoria WHERE intervencion_id = ANY($1)', [ids]);
        await client.query('DELETE FROM intervencion_periodos_detencion WHERE intervencion_id = ANY($1)', [ids]);
        await client.query('DELETE FROM historial_estados_intervencion WHERE intervencion_id = ANY($1)', [ids]);
        await client.query('DELETE FROM historial_estados_maquina WHERE intervencion_id = ANY($1)', [ids]);
        await client.query('DELETE FROM intervenciones WHERE id = ANY($1)', [ids]);
      }
      if (createdMaquinaIds.length > 0) {
        await client.query('DELETE FROM intervencion_periodos_detencion WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM historial_estados_maquina WHERE maquina_id = ANY($1)', [createdMaquinaIds]);
        await client.query('DELETE FROM maquinas WHERE id = ANY($1)', [createdMaquinaIds]);
      }
      if (usuarios.length > 0) {
        await client.query('DELETE FROM usuario_sector WHERE usuario_id = ANY($1)', [usuarios]);
        await client.query('DELETE FROM usuarios WHERE id = ANY($1)', [usuarios]);
      }
      if (createdSectorIds.length > 0) {
        await client.query('DELETE FROM usuario_sector WHERE sector_id = ANY($1)', [createdSectorIds]);
        await client.query('DELETE FROM sectores WHERE id = ANY($1)', [createdSectorIds]);
      }
    } finally {
      client.release();
    }
  }
});
