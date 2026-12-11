// Local dev: build, apply D1 migrations locally, then run `wrangler pages dev`
// with local D1 + R2. On Windows, deep project paths exceed MAX_PATH inside
// wrangler's state folder, so state moves to a short temp dir when needed.
// Override with LOCAL_STATE_DIR=<dir>.
import { spawnSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = process.env.PORT || '8788';
const tooDeep = process.platform === 'win32' && process.cwd().length > 120;
const persist = process.env.LOCAL_STATE_DIR || (tooDeep ? join(tmpdir(), 'arabic-pwa-wrangler-state') : '.wrangler/state');
const env = { ...process.env, WRANGLER_HIDE_BANNER: 'true' };
const run = (cmd) => {
  const r = spawnSync(cmd, { stdio: 'inherit', shell: true, env });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (!process.argv.includes('--no-build') && !process.argv.includes('--migrate-only')) run('npm run build');
console.log(`\nLocal D1/R2 state: ${persist}`);
run(`npx wrangler d1 migrations apply arabic-db --local --persist-to "${persist}"`);
if (process.argv.includes('--migrate-only')) process.exit(0);
const dev = spawn(`npx wrangler pages dev dist --port ${port} --persist-to "${persist}"`, { stdio: 'inherit', shell: true, env });
dev.on('exit', (code) => process.exit(code ?? 0));
