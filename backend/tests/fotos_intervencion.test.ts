// Las pruebas nunca mandan un mail de verdad ni tocan R2
process.env.EMAIL_TRANSPORTE = 'simulado';
process.env.ALMACENAMIENTO = 'simulado';

import { test } from 'node:test';
import assert from 'node:assert';
import { sign } from 'hono/jwt';
import { pool } from '../functions/db.ts';
import { clienteSano } from './conexion.ts';
import app from '../functions/api.ts';
import { JWT_SECRET } from '../functions/config.ts';
import { PREFIJO_SIMULADO, limpiarSimulado, objetoSimulado, simularSubida } from '../functions/archivos/almacenamiento.ts';

// Identificación estricta de la rama de Neon
const dbUrl = process.env.DATABASE_URL || '';
const testBranchId = process.env.NEON_TEST_BRANCH_ID;

if (!testBranchId || !dbUrl.includes(testBranchId) || dbUrl.includes('ep-broad-fog-b5p3znyl')) {
  console.error('===============================================================');
  console.error(' BLOQUEO DE SEGURIDAD (FOTOS DE INTERVENCIONES TESTS)');
  console.error('===============================================================');
  console.error(' Solo está permitida la ejecución contra rama aislada de Neon.');
  console.error('===============================================================');
  process.exit(1);
}

const FOTO = { nombre_archivo: 'pieza rota.jpg', tipo_mime: 'image/jpeg', tamano_bytes: 204_800 };

test('Etapa FT1 — Fotos en las intervenciones (FT-01 a FT-10)', async (t) => {
  let client = await pool.connect();
  const suf = `${Date.now()}`;
  const usuarioIds: number[] = [];
  const intervencionIds: number[] = [];
  let plantaId = 0;
  let sectorId = 0;
  let maquinaId = 0;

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
    const crearUsuario = async (clave: string, perfilNombre: string) => {
      const legajo = `FT_${clave}_${suf}`;
      const r = await client.query(
        `INSERT INTO usuarios (legajo, nombre, apellido, password_hash, perfil_id, activo, sesion_version)
         VALUES ($1, $2, 'FT1', 'x', $3, TRUE, 1) RETURNING id`,
        [legajo, clave, await perfil(perfilNombre)]
      );
      const id = Number(r.rows[0].id);
      usuarioIds.push(id);
      const tok = await sign({ sub: String(id), legajo, sv: 1, exp: Math.floor(Date.now() / 1000) + 3600 }, JWT_SECRET, 'HS256');
      return { id, tok };
    };

    plantaId = Number((await client.query(
      'INSERT INTO plantas (nombre, activo) VALUES ($1, TRUE) RETURNING id', [`PL_FT_${suf}`]
    )).rows[0].id);
    sectorId = Number((await client.query(
      'INSERT INTO sectores (nombre, planta_id, activo) VALUES ($1, $2, TRUE) RETURNING id', [`S_FT_${suf}`, plantaId]
    )).rows[0].id);
    maquinaId = Number((await client.query(
      'INSERT INTO maquinas (codigo, nombre, sector_id, activo) VALUES ($1, $2, $3, TRUE) RETURNING id',
      [`FT_${suf}`, `Maquina FT ${suf}`, sectorId]
    )).rows[0].id);

    const OP = await crearUsuario('Oper', 'OPERARIO'); // quien reporta
    const OP2 = await crearUsuario('Oper2', 'OPERARIO'); // el responsable, sin gestionar
    const OP3 = await crearUsuario('Oper3', 'OPERARIO'); // un operario ajeno
    const R = await crearUsuario('Resp', 'RESPONSABLE_MANTENIMIENTO'); // gestiona, sin corregir
    const A = await crearUsuario('Admin', 'ADMINISTRADOR'); // gestiona y corrige
    const C = await crearUsuario('Cons', 'CONSULTA'); // ve, sin agregar
    for (const id of usuarioIds) {
      await client.query('INSERT INTO usuario_sector (usuario_id, sector_id) VALUES ($1, $2)', [id, sectorId]);
    }

    /** Una correctiva reportada por OP, por la API. */
    const reportar = async () => {
      const r = await pedir('POST', '/api/intervenciones', OP.tok, {
        maquina_id: maquinaId,
        descripcion: `Falla de prueba FT ${suf}`,
        detiene_maquina: false,
      });
      assert.strictEqual(r.status, 201, JSON.stringify(r.cuerpo));
      const id = Number(r.cuerpo.id);
      intervencionIds.push(id);
      return id;
    };
    /** El estado, puesto directo en la base (con lo que piden sus CHECK). */
    const ponerEstado = async (id: number, estado: string, responsableId: number | null = OP2.id) => {
      await client.query(
        `UPDATE intervenciones SET estado = $2::text, responsable_usuario_id = $3,
           fecha_inicio = CASE WHEN $2::text IN ('EN_PROCESO', 'EN_ESPERA_REPUESTOS', 'FINALIZADA') THEN NOW() ELSE NULL END,
           fecha_finalizacion = CASE WHEN $2::text = 'FINALIZADA' THEN NOW() ELSE NULL END,
           trabajo_realizado = CASE WHEN $2::text = 'FINALIZADA' THEN 'Cambio de pieza' ELSE NULL END,
           ejecucion = CASE WHEN $2::text = 'FINALIZADA' THEN 'INTERNA' ELSE NULL END
         WHERE id = $1`,
        [id, estado, responsableId]
      );
    };
    const fila = async (fotoId: number) =>
      (await client.query(
        'SELECT estado, clave, nombre_archivo, tipo_mime, tamano_bytes::int AS tamano_bytes, creado_por_usuario_id FROM intervencion_fotos WHERE id = $1',
        [fotoId]
      )).rows[0] ?? null;
    const contar = async (id: number) =>
      Number((await client.query('SELECT count(*)::int AS n FROM intervencion_fotos WHERE intervencion_id = $1', [id])).rows[0].n);
    const pedirSubida = (id: number, tok: string, cambios: Record<string, unknown> = {}) =>
      pedir('POST', `/api/intervenciones/${id}/fotos/subida`, tok, { ...FOTO, ...cambios });
    /** Pide la subida, "sube" el objeto como se declaró y confirma: una foto LISTO. */
    const fotoLista = async (id: number, tok: string) => {
      const s = await pedirSubida(id, tok);
      assert.strictEqual(s.status, 201, JSON.stringify(s.cuerpo));
      const f = await fila(s.cuerpo.id);
      simularSubida(f.clave, f.tamano_bytes, f.tipo_mime);
      const conf = await pedir('POST', `/api/intervenciones/${id}/fotos/${s.cuerpo.id}/confirmar`, tok);
      assert.strictEqual(conf.status, 200, JSON.stringify(conf.cuerpo));
      return { fotoId: Number(s.cuerpo.id), clave: f.clave as string };
    };

    // =========================================================================
    await t.test('FT-01: El operario agrega una foto a su reporte, la confirma y la ve en la lista', async () => {
      const id = await reportar();
      const vacia = await pedir('GET', `/api/intervenciones/${id}/fotos`, OP.tok);
      assert.strictEqual(vacia.status, 200, JSON.stringify(vacia.cuerpo));
      assert.deepStrictEqual(vacia.cuerpo, { fotos: [], puede_agregar: true, restantes: 5, maximo: 5 });

      const s = await pedirSubida(id, OP.tok);
      assert.strictEqual(s.status, 201, JSON.stringify(s.cuerpo));
      assert.deepStrictEqual(Object.keys(s.cuerpo).sort(), ['expira_en', 'id', 'url_subida']);
      const f = await fila(s.cuerpo.id);
      assert.strictEqual(f.estado, 'PENDIENTE');
      assert.strictEqual(Number(f.creado_por_usuario_id), OP.id);
      assert.match(f.clave, new RegExp(`^intervenciones/${id}/[0-9a-f-]{36}\\.jpg$`));
      assert.strictEqual(s.cuerpo.url_subida, `${PREFIJO_SIMULADO}/subida/${f.clave}`);

      // Subiendo: no se ve, pero ocupa un lugar
      const subiendo = await pedir('GET', `/api/intervenciones/${id}/fotos`, OP.tok);
      assert.strictEqual(subiendo.cuerpo.fotos.length, 0);
      assert.strictEqual(subiendo.cuerpo.restantes, 4);

      simularSubida(f.clave, f.tamano_bytes, f.tipo_mime);
      const conf = await pedir('POST', `/api/intervenciones/${id}/fotos/${s.cuerpo.id}/confirmar`, OP.tok);
      assert.strictEqual(conf.status, 200, JSON.stringify(conf.cuerpo));
      assert.strictEqual((await fila(s.cuerpo.id)).estado, 'LISTO');

      const lista = await pedir('GET', `/api/intervenciones/${id}/fotos`, OP.tok);
      assert.strictEqual(lista.status, 200);
      assert.strictEqual(lista.cuerpo.fotos.length, 1);
      const foto = lista.cuerpo.fotos[0];
      assert.strictEqual(foto.id, s.cuerpo.id);
      assert.strictEqual(foto.nombre_archivo, 'pieza rota.jpg');
      assert.strictEqual(foto.tamano_bytes, 204_800);
      assert.deepStrictEqual(foto.creado_por, { id: OP.id, nombre: 'Oper', apellido: 'FT1' });
      assert.strictEqual(foto.puede_borrar, true);
      assert.ok(foto.url.startsWith(`${PREFIJO_SIMULADO}/descarga/${f.clave}`));
      assert.ok(new Date(foto.url_expira_en).getTime() > Date.now());
      assert.strictEqual(lista.cuerpo.restantes, 4);

      // 3.5: ni auditoría ni avisos
      const aud = await client.query(`SELECT count(*)::int AS n FROM intervencion_auditoria WHERE intervencion_id = $1`, [id]);
      assert.strictEqual(aud.rows[0].n, 0);
    });

    // =========================================================================
    await t.test('FT-02: El operario no puede ver ni agregar fotos en una intervención ajena: 404', async () => {
      const id = await reportar();
      await fotoLista(id, OP.tok);
      const lista = await pedir('GET', `/api/intervenciones/${id}/fotos`, OP3.tok);
      assert.strictEqual(lista.status, 404);
      assert.strictEqual(lista.cuerpo.codigo, 'INTERVENCION_NO_ENCONTRADA');
      const subida = await pedirSubida(id, OP3.tok);
      assert.strictEqual(subida.status, 404);
      // Con un cuerpo malo, también 404: no se dice nada de una intervención que no ve
      const mala = await pedirSubida(id, OP3.tok, { tipo_mime: 'application/pdf' });
      assert.strictEqual(mala.status, 404);
      assert.strictEqual(await contar(id), 1);
    });

    // =========================================================================
    await t.test('FT-03: Un PDF y más de 10 MB: 422; una foto que no coincide al confirmar: 422 y no queda nada', async () => {
      const id = await reportar();
      const pdf = await pedirSubida(id, OP.tok, { nombre_archivo: 'remito.pdf', tipo_mime: 'application/pdf' });
      assert.strictEqual(pdf.status, 422);
      assert.strictEqual(pdf.cuerpo.codigo, 'DATOS_INVALIDOS');
      const grande = await pedirSubida(id, OP.tok, { tamano_bytes: 10 * 1024 * 1024 + 1 });
      assert.strictEqual(grande.status, 422);
      assert.strictEqual(grande.cuerpo.codigo, 'DATOS_INVALIDOS');
      const justa = await pedirSubida(id, OP.tok, { tamano_bytes: 10 * 1024 * 1024 });
      assert.strictEqual(justa.status, 201, '10 MB justos entran');
      await pedir('DELETE', `/api/intervenciones/${id}/fotos/${justa.cuerpo.id}`, OP.tok);
      assert.strictEqual(await contar(id), 0);

      const s = await pedirSubida(id, OP.tok);
      const f = await fila(s.cuerpo.id);
      simularSubida(f.clave, f.tamano_bytes + 1, f.tipo_mime);
      const conf = await pedir('POST', `/api/intervenciones/${id}/fotos/${s.cuerpo.id}/confirmar`, OP.tok);
      assert.strictEqual(conf.status, 422);
      assert.strictEqual(conf.cuerpo.codigo, 'ARCHIVO_NO_COINCIDE');
      assert.strictEqual(await fila(s.cuerpo.id), null, 'La fila se borra');
      assert.strictEqual(objetoSimulado(f.clave), null, 'El objeto se borra');

      // Solo quien la subió la confirma
      const otra = await pedirSubida(id, OP.tok);
      const fo = await fila(otra.cuerpo.id);
      simularSubida(fo.clave, fo.tamano_bytes, fo.tipo_mime);
      const ajena = await pedir('POST', `/api/intervenciones/${id}/fotos/${otra.cuerpo.id}/confirmar`, R.tok);
      assert.strictEqual(ajena.status, 403);
      assert.strictEqual(ajena.cuerpo.codigo, 'SUBIDA_DE_OTRO_USUARIO');
    });

    // =========================================================================
    await t.test('FT-04: La sexta foto: 409; dos subidas a la vez con 4 cargadas: entra una sola', async () => {
      const id = await reportar();
      for (let i = 0; i < 4; i++) await fotoLista(id, OP.tok);
      const [a, b] = await Promise.all([pedirSubida(id, OP.tok), pedirSubida(id, R.tok)]);
      const estados = [a.status, b.status].sort();
      assert.deepStrictEqual(estados, [201, 409], JSON.stringify([a.cuerpo, b.cuerpo]));
      const rechazo = a.status === 409 ? a : b;
      assert.strictEqual(rechazo.cuerpo.codigo, 'LIMITE_DE_FOTOS');
      assert.strictEqual(await contar(id), 5);

      const sexta = await pedirSubida(id, A.tok);
      assert.strictEqual(sexta.status, 409);
      assert.strictEqual(sexta.cuerpo.codigo, 'LIMITE_DE_FOTOS');
      const lista = await pedir('GET', `/api/intervenciones/${id}/fotos`, OP.tok);
      assert.strictEqual(lista.cuerpo.restantes, 0);
      assert.strictEqual(lista.cuerpo.puede_agregar, false);
    });

    // =========================================================================
    await t.test('FT-05: Quién agrega (1.6), estado por estado', async () => {
      const id = await reportar();
      const puede = async (tok: string) => {
        const s = await pedirSubida(id, tok);
        if (s.status === 201) {
          await client.query('DELETE FROM intervencion_fotos WHERE id = $1', [s.cuerpo.id]);
          return true;
        }
        assert.ok([403, 409].includes(s.status), `${s.status} ${JSON.stringify(s.cuerpo)}`);
        return false;
      };
      const lista = async (tok: string) => (await pedir('GET', `/api/intervenciones/${id}/fotos`, tok)).cuerpo.puede_agregar;
      const casos: Array<[string, number | null, Record<string, boolean>]> = [
        // PENDIENTE: quien la reportó y quien gestiona; un responsable asignado sin gestionar, no
        ['PENDIENTE', OP2.id, { OP: true, OP2: false, R: true, A: true, C: false }],
        ['EN_PROCESO', OP2.id, { OP: true, OP2: true, R: true, A: true, C: false }],
        ['EN_ESPERA_REPUESTOS', OP2.id, { OP: true, OP2: true, R: true, A: true, C: false }],
        // FINALIZADA: solo con INTERVENCIONES_CORREGIR
        ['FINALIZADA', OP2.id, { OP: false, OP2: false, R: false, A: true, C: false }],
        ['CANCELADA', OP2.id, { OP: false, OP2: false, R: false, A: false, C: false }],
      ];
      const usuarios: Record<string, { tok: string }> = { OP, OP2, R, A, C };
      for (const [estado, responsable, esperado] of casos) {
        await ponerEstado(id, estado, responsable);
        for (const [quien, valor] of Object.entries(esperado)) {
          assert.strictEqual(await puede(usuarios[quien].tok), valor, `${estado}: ${quien} agrega`);
          assert.strictEqual(await lista(usuarios[quien].tok), valor, `${estado}: ${quien} puede_agregar`);
        }
      }
    });

    // =========================================================================
    await t.test('FT-06: Quién borra (1.7), con el objeto borrado del almacenamiento', async () => {
      const id = await reportar();
      const borrar = (fotoId: number, tok: string) => pedir('DELETE', `/api/intervenciones/${id}/fotos/${fotoId}`, tok);
      const puedeBorrarEnLista = async (fotoId: number, tok: string) =>
        (await pedir('GET', `/api/intervenciones/${id}/fotos`, tok)).cuerpo.fotos.find((f: any) => f.id === fotoId)?.puede_borrar;

      // Abierta: quien la subió y quien gestiona; otro que puede verla, no
      await ponerEstado(id, 'EN_PROCESO', OP2.id);
      const deOp2 = await fotoLista(id, OP2.tok);
      assert.strictEqual(await puedeBorrarEnLista(deOp2.fotoId, OP.tok), false);
      const noPuede = await borrar(deOp2.fotoId, OP.tok);
      assert.strictEqual(noPuede.status, 403);
      assert.strictEqual(noPuede.cuerpo.codigo, 'PERMISO_INSUFICIENTE');
      assert.strictEqual((await borrar(deOp2.fotoId, C.tok)).status, 403);
      assert.strictEqual(await puedeBorrarEnLista(deOp2.fotoId, OP2.tok), true);
      const ok = await borrar(deOp2.fotoId, OP2.tok);
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.cuerpo));
      assert.strictEqual(await fila(deOp2.fotoId), null);
      assert.strictEqual(objetoSimulado(deOp2.clave), null, 'El objeto se borra');

      const deOp = await fotoLista(id, OP.tok);
      assert.strictEqual((await borrar(deOp.fotoId, R.tok)).status, 200, 'Quien gestiona la borra');
      assert.strictEqual(objetoSimulado(deOp.clave), null);

      // FINALIZADA: solo con INTERVENCIONES_CORREGIR, ni siquiera quien la subió
      const otra = await fotoLista(id, OP.tok);
      await ponerEstado(id, 'FINALIZADA', OP2.id);
      assert.strictEqual(await puedeBorrarEnLista(otra.fotoId, OP.tok), false);
      assert.strictEqual((await borrar(otra.fotoId, OP.tok)).status, 403);
      assert.strictEqual((await borrar(otra.fotoId, R.tok)).status, 403);
      assert.strictEqual(await puedeBorrarEnLista(otra.fotoId, A.tok), true);

      // CANCELADA: nadie
      await ponerEstado(id, 'CANCELADA', OP2.id);
      assert.strictEqual((await borrar(otra.fotoId, A.tok)).status, 403);
      await ponerEstado(id, 'FINALIZADA', OP2.id);
      assert.strictEqual((await borrar(otra.fotoId, A.tok)).status, 200);
      assert.strictEqual(objetoSimulado(otra.clave), null);

      // Una foto de otra intervención, por esta ruta: 404
      const id2 = await reportar();
      const ajena = await fotoLista(id2, OP.tok);
      assert.strictEqual((await borrar(ajena.fotoId, A.tok)).status, 404);
    });

    // =========================================================================
    await t.test('FT-07: Una intervención con fotos se puede eliminar por error (1.8) y las fotos dejan de verse', async () => {
      const id = await reportar();
      const { fotoId } = await fotoLista(id, OP.tok);
      const el = await pedir('POST', `/api/intervenciones/${id}/eliminar`, A.tok, { motivo: 'Cargada por error' });
      assert.strictEqual(el.status, 200, JSON.stringify(el.cuerpo));
      assert.strictEqual((await fila(fotoId)).estado, 'LISTO', 'La foto queda guardada');
      const lista = await pedir('GET', `/api/intervenciones/${id}/fotos`, A.tok);
      assert.strictEqual(lista.status, 404);
      assert.strictEqual((await pedirSubida(id, A.tok)).status, 404);
      assert.strictEqual((await pedir('DELETE', `/api/intervenciones/${id}/fotos/${fotoId}`, A.tok)).status, 404);
    });

    // =========================================================================
    await t.test('FT-08: La limpieza de pendientes de más de 24 horas alcanza a las fotos', async () => {
      const id = await reportar();
      const vieja = await pedirSubida(id, OP.tok);
      const reciente = await pedirSubida(id, OP.tok);
      const listoViejo = await fotoLista(id, OP.tok);
      const fv = await fila(vieja.cuerpo.id);
      simularSubida(fv.clave, fv.tamano_bytes, fv.tipo_mime); // subida pero nunca confirmada
      await client.query(`UPDATE intervencion_fotos SET creado_en = NOW() - INTERVAL '25 hours' WHERE id = ANY($1)`, [
        [vieja.cuerpo.id, listoViejo.fotoId],
      ]);
      await client.query(`UPDATE intervencion_fotos SET creado_en = NOW() - INTERVAL '23 hours' WHERE id = $1`, [reciente.cuerpo.id]);

      const otra = await pedirSubida(id, OP.tok);
      assert.strictEqual(otra.status, 201);
      assert.strictEqual(await fila(vieja.cuerpo.id), null, 'La pendiente vieja se borra');
      assert.strictEqual(objetoSimulado(fv.clave), null, 'Y su objeto');
      assert.ok(await fila(reciente.cuerpo.id), 'La de 23 horas queda');
      assert.ok(await fila(listoViejo.fotoId), 'Una confirmada nunca se limpia');
    });

    // =========================================================================
    await t.test('FT-09: El uso de espacio suma las fotos', async () => {
      const antes = await pedir('GET', '/api/configuracion/almacenamiento', A.tok);
      assert.strictEqual(antes.status, 200, JSON.stringify(antes.cuerpo));
      const id = await reportar();
      await fotoLista(id, OP.tok);
      const pendiente = await pedirSubida(id, OP.tok);
      assert.strictEqual(pendiente.status, 201);
      const despues = await pedir('GET', '/api/configuracion/almacenamiento', A.tok);
      assert.strictEqual(despues.cuerpo.archivos - antes.cuerpo.archivos, 1, 'Solo las confirmadas');
      assert.strictEqual(despues.cuerpo.bytes - antes.cuerpo.bytes, FOTO.tamano_bytes);
    });

    // =========================================================================
    await t.test('FT-10: Sin almacenamiento, la lista vacía sin agregar y la subida 503', async () => {
      const id = await reportar();
      await fotoLista(id, OP.tok);
      const NOMBRES = ['ALMACENAMIENTO', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];
      const guardado = Object.fromEntries(NOMBRES.map((n) => [n, process.env[n]]));
      try {
        process.env.ALMACENAMIENTO = 'r2';
        for (const n of NOMBRES.slice(1)) delete process.env[n];
        const lista = await pedir('GET', `/api/intervenciones/${id}/fotos`, OP.tok);
        assert.strictEqual(lista.status, 200);
        assert.deepStrictEqual(lista.cuerpo.fotos, []);
        assert.strictEqual(lista.cuerpo.puede_agregar, false);
        const s = await pedirSubida(id, OP.tok);
        assert.strictEqual(s.status, 503);
        assert.strictEqual(s.cuerpo.codigo, 'ARCHIVOS_NO_DISPONIBLES');
      } finally {
        for (const n of NOMBRES) {
          if (guardado[n] === undefined) delete process.env[n];
          else process.env[n] = guardado[n];
        }
      }
      assert.strictEqual(process.env.ALMACENAMIENTO, 'simulado');
    });
  } finally {
    client = await clienteSano(client);
    try {
      if (intervencionIds.length > 0) {
        const ids = intervencionIds;
        await client.query('DELETE FROM intervencion_fotos WHERE intervencion_id = ANY($1)', [ids]);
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
      if (usuarioIds.length > 0) {
        await client.query('DELETE FROM usuario_sector WHERE usuario_id = ANY($1)', [usuarioIds]);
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
      limpiarSimulado();
    }
  }
});
