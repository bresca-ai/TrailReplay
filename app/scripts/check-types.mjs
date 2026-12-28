/** The type check at the start of a build. Cloudflare uses the native compiler, which takes seconds: the pull
 * request's required `check` has the ordinary compiler look at the same files. Everywhere else it is the ordinary one. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const compiler = process.env.CF_PAGES === '1' ? 'typescript-native' : 'typescript';
const started = Date.now();
const { status } = spawnSync(process.execPath, [fileURLToPath(new URL(`../node_modules/${compiler}/bin/tsc`, import.meta.url)), '-b'], { stdio: 'inherit' });
console.log(`Types (${compiler}): ${status === 0 ? 'ok' : 'failed'}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exit(status ?? 1);
