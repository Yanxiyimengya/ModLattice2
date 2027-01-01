import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const lattice = resolve(root, process.env.LATTICE_UI_ROOT || '../LatticeUI');
const manifest = resolve(lattice, 'package.json');
if (!existsSync(manifest) || JSON.parse(readFileSync(manifest, 'utf8')).name !== 'lattice-ui') {
  throw new Error(`找不到 Lattice UI 源码项目：${lattice}\n可通过 LATTICE_UI_ROOT 指定路径。`);
}
const npm = process.env.npm_execpath;
if (!npm) throw new Error('请通过 npm run build:renderer:lattice 执行');
function run(args, cwd, env = process.env) {
  const result = spawnSync(process.execPath, [npm, ...args], { cwd, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
run(['run', 'build:library'], lattice);
run(['run', 'build:renderer', '--', '--config', 'scripts/vite.lattice-local.config.ts'],
  root, { ...process.env, LATTICE_UI_ROOT: lattice });
