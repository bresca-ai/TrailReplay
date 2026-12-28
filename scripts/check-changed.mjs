// The checks before a pull request, side by side: release metadata, lint, types and the tests nearest to what changed
// since origin/main; also the build when its own files change. Aims at two minutes. The whole suite and the build run
// on GitHub, in the pull request's `check`.
//   npm run check:changed
//   npm run check:changed -- --base <commit>   compare with another commit
// Where `agent-test` is installed, the checks run inside it: bounded CPU and memory, no processes left behind.
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { affectedTests, chooseTests } from './affected-tests.mjs';

const root = resolve(import.meta.dirname, '..'), app = join(root, 'app');
// Chosen before entering agent-test, which deletes its own temporary folder at the end.
const logs = process.env.TRAILREPLAY_CHECK_LOGS || mkdtempSync(join(tmpdir(), 'trailreplay-web-check-'));

const installed = (process.env.PATH ?? '').split(delimiter).some(folder => folder && existsSync(join(folder, 'agent-test')));
if (!process.env.AGENT_TEST_RUN && installed) {
  const child = spawn('agent-test', ['--timeout', '20min', '--', process.execPath, import.meta.filename, ...process.argv.slice(2)],
    { cwd: root, stdio: 'inherit', env: { ...process.env, TRAILREPLAY_CHECK_LOGS: logs } });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  process.exit(await new Promise(done => { child.on('error', () => done(1)); child.on('close', code => done(code ?? 1)); }));
}

const git = (...args) => {
  const result = spawnSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 2 ** 28 });
  if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.stderr}`);
  return result.stdout.split('\n').filter(Boolean);
};
const from = process.argv.indexOf('--base');
const [base] = git('merge-base', from < 0 ? 'origin/main' : process.argv[from + 1], 'HEAD');
// Committed, not yet committed and new files. Both names of a renamed file.
const changed = [...new Set([...git('diff', '--name-only', '--no-renames', base), ...git('ls-files', '--others', '--exclude-standard')])];
if (!changed.length) { console.log('Nothing changed.'); process.exit(); }
const touches = pattern => changed.some(file => pattern.test(file));

const failed = [], started = Date.now();
const step = (name, cwd, ...command) => new Promise(done => {
  const begun = Date.now(), log = join(logs, `${name.replaceAll(' ', '-')}.log`), file = createWriteStream(log);
  let output = '';
  const child = spawn(command[0], command.slice(1), { cwd });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { file.write(data); output = (output + data).slice(-4000); });
  const finish = ok => {
    file.end();
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} (${Math.round((Date.now() - begun) / 1000)} s)${ok ? '' : `, full log: ${log}\n${output}`}`);
    if (!ok) failed.push(name);
    done();
  };
  child.on('error', () => finish(false));
  child.on('close', code => finish(code === 0));
});

/** Whether app/node_modules holds what app/package-lock.json asks for, so an unchanged install is not repeated. */
function packagesCurrent() {
  try {
    const wanted = JSON.parse(readFileSync(join(app, 'package-lock.json'), 'utf8')).packages;
    const present = JSON.parse(readFileSync(join(app, 'node_modules/.package-lock.json'), 'utf8')).packages;
    return Object.entries(present).every(([path, entry]) => wanted[path]?.version === entry.version)
      && Object.entries(wanted).every(([path, entry]) => !path || entry.optional || entry.peer || present[path]);
  } catch { return false; }
}
if (!packagesCurrent()) await step('install', root, 'npm', '--prefix', 'app', 'ci');

const sources = { root, files: git('ls-files'), changed, alias: { '@/': 'app/src/' } };
const affected = affectedTests({ ...sources, isTest: file => /\.test\.(?:[jt]sx?|mjs)$/.test(file) });
// Payments, sign-in, permissions, stored data and saved project files: every affected test, however long it takes.
const all = touches(/^migrations|^functions(?:-lib)?\/|payment|stripe|premium|billing|auth|consent|privacy|upload|projectFile/i);
const appTests = new Map([...affected].filter(([file]) => file.startsWith('app/src/')));
const { run, left } = chooseTests(appTests, { limit: 40, all });
const scriptTests = [...affected.keys()].filter(file => file.endsWith('.mjs') && existsSync(join(root, file)));
const vitest = join(app, 'node_modules/vitest/vitest.mjs');

console.log(`${changed.length} changed files, ${appTests.size} affected app test files: ${run.length} now${left.length ? `, ${left.length} further away left for the pull request's check` : ''}.`);
await Promise.all([
  // ESLint looks at one file at a time here, so files that did not change keep their result.
  step('lint', app, process.execPath, join(app, 'node_modules/eslint/bin/eslint.js'), '.',
    '--cache', '--cache-strategy', 'content', '--cache-location', 'node_modules/.cache/eslint/'),
  (async () => {
    await step('release metadata', root, 'npm', 'run', '--silent', 'verify:release');
    // The native compiler takes seconds; the build on GitHub and Cloudflare checks the same files with the ordinary one.
    for (const project of ['app', 'node']) {
      await step(`types ${project}`, app, process.execPath, join(app, 'node_modules/typescript-native/bin/tsc'),
        '-p', `tsconfig.${project}.json`, '--noEmit', '--incremental', 'false');
    }
    // GitHub and Cloudflare both build every pull request, so build here only when the build itself changes.
    if (!failed.length && touches(/^app\/(?:scripts|public)\/|^app\/[^/]+$|^app\/src\/(?:seo|prerender|releases)\/|^scripts\/check-pages-asset-sizes/)) {
      await step('build', root, 'npm', '--prefix', 'app', 'run', '--silent', 'build');
      await step('asset sizes', root, 'npm', 'run', '--silent', 'check:pages-assets');
    }
  })(),
  (async () => {
    if (scriptTests.length) await step('script tests', root, process.execPath, '--test', ...scriptTests);
    if (touches(/^functions(?:-lib)?\/|^migrations|^vitest\.functions/)) await step('functions tests', root, 'npm', 'run', '--silent', 'test:functions');
    if (run.length) await step('affected tests', app, process.execPath, vitest, 'run', '--maxWorkers=2', ...run.map(file => file.slice('app/'.length)));
  })(),
]);

if (failed.length) { console.error(`Failed: ${failed.join(', ')}. Logs: ${logs}`); process.exitCode = 1; }
else console.log(`These checks passed (${Math.round((Date.now() - started) / 1000)} s). The whole suite runs in the pull request.`);
