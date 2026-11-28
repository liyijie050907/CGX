import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const desktop = path.resolve(import.meta.dirname, '..');
process.chdir(desktop);
process.env.ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/';
process.env.ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/';

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

await build({
  entryPoints: ['../server/src/server.ts'], outfile: 'dist/server.mjs', bundle: true,
  platform: 'node', target: 'node24', format: 'esm',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); const __dirname = import.meta.dirname; const __filename = import.meta.filename;" }
});
run(process.execPath, [require.resolve('electron/install.js')]);
if (process.argv[2] === 'dev') {
  run(require('electron'), ['.']);
} else {
  const { build: packageApp, Platform } = await import('electron-builder');
  await packageApp({ targets: Platform.WINDOWS.createTarget(['nsis', 'portable']),
    config: { electronDist: path.join(path.dirname(require.resolve('electron/package.json')), 'dist') } });
}
