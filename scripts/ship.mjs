// Takes the committed branch live and says how long each step took. Aims at three minutes.
//   npm run ship                 push, pull request, both required checks, merge, live
//   npm run ship -- --no-merge   stop when the checks passed
// Skips no check: GitHub runs the whole suite while Cloudflare builds, and only the revision that passed is merged.
import { spawnSync } from 'node:child_process';

const required = ['check', 'Cloudflare Pages'], site = 'https://trailreplay.com';
const run = (command, ...args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')}: ${result.stderr || result.error}`);
  return result.stdout.trim();
};
const stop = message => { console.error(message); process.exit(1); };
const started = Date.now();
let last = started;
const done = what => {
  const now = Date.now();
  console.log(`${what}: ${Math.round((now - last) / 1000)} s (${Math.round((now - started) / 1000)} s in all)`);
  last = now;
};
/** Asks every three seconds until there is an answer. A failed request is asked again. */
async function until(what, minutes, ask) {
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; await new Promise(next => setTimeout(next, 3000))) {
    let answer;
    try { answer = await ask(); } catch (error) { console.log(`Asking again: ${error.message.trim()}`); }
    if (answer) return answer;
  }
  return stop(`${what}: no answer after ${minutes} minutes.`);
}
const checks = commit => JSON.parse(run('gh', 'api', `repos/{owner}/{repo}/commits/${commit}/check-runs?per_page=100`)).check_runs;
/** True when every named check passed; stops at the first one that did not. */
const passed = (commit, names) => {
  const found = checks(commit).filter(check => names.includes(check.name) && check.status === 'completed');
  const bad = found.find(check => check.conclusion !== 'success');
  if (bad) stop(`${bad.name}: ${bad.conclusion}. ${bad.details_url}`);
  return names.every(name => found.some(check => check.name === name));
};

const branch = run('git', 'branch', '--show-current'), head = run('git', 'rev-parse', 'HEAD');
if (!branch || branch === 'main') stop('Commit the change on a branch first.');
if (run('git', 'status', '--porcelain')) stop('Commit or remove the changes in this folder first.');
run('git', 'fetch', '--quiet', 'origin', 'main');
if (run('git', 'merge-base', 'origin/main', 'HEAD') !== run('git', 'rev-parse', 'origin/main')) stop('Bring the branch up to date with origin/main first.');

run('git', 'push', '--quiet', '--set-upstream', 'origin', branch);
const [open] = JSON.parse(run('gh', 'pr', 'list', '--head', branch, '--base', 'main', '--json', 'url'));
const url = open?.url ?? run('gh', 'pr', 'create', '--base', 'main', '--head', branch, '--fill').split('\n').at(-1);
console.log(url);
done('pull request open');
await until('checks', 15, () => passed(head, required));
done('checks passed');
if (process.argv.includes('--no-merge')) process.exit();

run('gh', 'pr', 'merge', url, '--merge', '--match-head-commit', head);
const { mergeCommit: { oid: merged } } = JSON.parse(run('gh', 'pr', 'view', url, '--json', 'mergeCommit'));
done(`merged as ${merged.slice(0, 8)}`);
await until('Cloudflare', 15, () => passed(merged, ['Cloudflare Pages']));
done('Cloudflare deployed');
// The build writes its commit into one of the scripts the first page asks for.
await until('live site', 5, async () => {
  const get = async path => {
    const response = await fetch(new URL(path, site), { signal: AbortSignal.timeout(15_000), headers: { 'cache-control': 'no-cache' } });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.text();
  };
  const scripts = [...new Set((await get('/')).match(/\/assets\/[\w.-]+\.js/g) ?? [])];
  return (await Promise.all(scripts.map(get))).some(text => text.includes(merged));
});
done(`${site} serves ${merged.slice(0, 8)}`);
