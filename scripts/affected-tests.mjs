// Which tests a change can break, nearest first. Reads the imports of every source file (well under a second for the
// whole repository) and walks from each changed file up to the tests.
import { readFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';

const code = /\.(?:[cm]?[jt]sx?)$/;
// Types do not exist when a test runs; the type check covers them.
const typeOnly = /\b(?:import|export)\s+type\b[^'"`;]*?\bfrom\s*['"][^'"]+['"]/g;
const specifier = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*(?:\.\s*\w+\s*)?\(\s*)['"]([^'"]+)['"]/g;
const endings = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'];
const variants = ['', '.web', '.ios', '.android', '.native'];

/** Every file of the repository a specifier can mean: all platform variants, because a test may load any of them. */
function resolveAll(from, name, known, alias) {
  const prefix = Object.keys(alias).find(key => name.startsWith(key));
  if (!prefix && !name.startsWith('.')) return [];
  const path = (prefix ? posix.normalize(alias[prefix] + name.slice(prefix.length))
    : posix.normalize(posix.join(posix.dirname(from), name))).replace(/\?.*$/, '');
  const bases = [path, path.replace(/\.[cm]?jsx?$/, ''), `${path}/index`];
  return [...new Set(bases.flatMap(base => variants.flatMap(variant => endings.map(end => base + variant + end))))].filter(file => known.has(file));
}

/**
 * `files`: every tracked file; `changed`: the changed ones; `isTest`: tells a test file by its path;
 * `alias`: import prefixes, such as { '@/': '' }. Returns a Map from test file to its distance: 0 for a changed
 * test, 1 for a test that imports or names a changed file, and so on.
 */
export function affectedTests({ root, files, changed, isTest, alias = {}, read = file => readFileSync(join(root, file), 'utf8') }) {
  const known = new Set([...files, ...changed]);
  const importers = new Map(), tests = [];
  for (const file of known) {
    if (!code.test(file)) continue;
    let text;
    try { text = read(file); } catch { continue; } // deleted: its importers no longer resolve it, and the type check says so
    if (isTest(file)) tests.push([file, text]);
    for (const [, name] of text.replace(typeOnly, '').matchAll(specifier)) {
      for (const target of resolveAll(file, name, known, alias)) {
        if (!importers.has(target)) importers.set(target, new Set());
        importers.get(target).add(file);
      }
    }
  }
  const distance = new Map(changed.map(file => [file, 0]));
  // Some tests read a file as text instead of importing it, so a test that names a changed file counts as well.
  for (const file of changed) {
    const name = basename(file) === 'index.ts' || basename(file) === 'index.tsx' ? join(basename(dirname(file)), basename(file)) : basename(file);
    for (const [test, text] of tests) if (!distance.has(test) && text.includes(name)) distance.set(test, 1);
  }
  for (let wave = changed, step = 1; wave.length; step++) {
    const next = [];
    for (const file of wave) for (const importer of importers.get(file) ?? []) {
      if (distance.has(importer) && distance.get(importer) <= step) continue;
      distance.set(importer, step);
      next.push(importer);
    }
    wave = next;
  }
  return new Map([...distance].filter(([file]) => isTest(file) && tests.some(([test]) => test === file)).sort((a, b) => a[1] - b[1]));
}

/**
 * The tests to run now. Every test that changed or uses a changed file directly, then the next steps outwards while
 * the total stays within `limit`. `all` runs every affected test. `left` are the affected ones that are not chosen.
 */
export function chooseTests(affected, { limit, all = false }) {
  const byStep = Map.groupBy([...affected], ([, step]) => step);
  const run = [];
  for (const [step, found] of [...byStep].sort((a, b) => a[0] - b[0])) {
    if (!all && step > 1 && run.length + found.length > limit) break;
    run.push(...found.map(([test]) => test));
  }
  const chosen = new Set(run);
  return { run, left: [...affected.keys()].filter(test => !chosen.has(test)) };
}
