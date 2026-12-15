// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith('@/') ? join(srcRoot, specifier.slice(2))
    : specifier.startsWith('.') ? resolve(dirname(from), specifier) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
    if (existsSync(candidate) && /\.tsx?$/.test(candidate)) return candidate;
  }
  return null;
}

function workerImportGraph(entry: string) {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const source = readFileSync(file, 'utf8');
    for (const [, typeOnly, specifier] of source.matchAll(/^\s*(?:import|export)\s+(type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]/gm)) {
      if (typeOnly) continue;
      const resolved = resolveImport(file, specifier);
      if (resolved) queue.push(resolved);
      else if (!specifier.startsWith('.') && !specifier.startsWith('@/')) packages.add(specifier);
    }
  }
  return { files: [...files].map((file) => file.slice(srcRoot.length + 1)), packages: [...packages] };
}

describe('route parsing worker', () => {
  // The worker has no window or document. When its imports reached React,
  // three.js and the 3D markers (gpx/trackStats -> activityIcons), it crashed
  // on load and every GPX was parsed on the main thread, freezing the page on
  // big files ("page not responding").
  it('imports no components, React or three.js', () => {
    const { files, packages } = workerImportGraph(join(srcRoot, 'utils/routeFile.worker.ts'));
    expect(files.filter((file) => file.endsWith('.tsx') || file.startsWith('components/'))).toEqual([]);
    expect(packages.filter((name) => /^(react|three|maplibre-gl)(\/|$)/.test(name))).toEqual([]);
    expect(files).toContain('utils/gpx/trackStats.ts');
  });
});
