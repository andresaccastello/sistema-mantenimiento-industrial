// Corre una suite con compras_email vacío y lo restaura al terminar, también si falla o se corta.
//
//   node --env-file=.env scripts/sin-compras.mjs backend/tests/costos.test.ts
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apagarCompras } from './comprasApagadas.mjs';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const archivo = process.argv[2];
if (!archivo) {
  console.error('Uso: node --env-file=.env scripts/sin-compras.mjs <archivo de prueba>');
  process.exit(1);
}

const { habia, restaurar } = await apagarCompras();
if (habia) console.log('[sin-compras] compras_email vaciado durante la suite');

async function terminar(codigo) {
  try {
    const r = await restaurar();
    if (r.habia) console.log(`[sin-compras] compras_email restaurado: ${r.restaurado ? 'sí' : 'NO'}`);
  } catch (err) {
    console.error('[sin-compras] No se pudo restaurar compras_email:', err && err.message ? err.message : err);
    codigo = 1;
  }
  process.exit(codigo);
}

const esWin = process.platform === 'win32';
const hijo = spawn(esWin ? 'npx.cmd' : 'npx', ['tsx', '--env-file=.env', '--test', archivo], {
  cwd: raiz,
  shell: esWin,
  stdio: 'inherit',
  env: process.env,
});
for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(senal, () => {
    hijo.kill();
    terminar(1);
  });
}
hijo.on('error', () => terminar(1));
hijo.on('close', (code) => terminar(code ?? 1));
