import assert from 'node:assert/strict';
import { test } from 'node:test';
import { affectedTests, chooseTests } from './affected-tests.mjs';

const sources = {
  'src/maths.ts': 'export const one = 1;',
  'src/route.ts': "import { one } from './maths';",
  'src/lazy.tsx': "const Route = lazy(() => import('@/src/route'));",
  'src/shape.ts': "import type { One } from './maths';",
  'src/maths.test.ts': "import { one } from './maths.js';",
  'src/route.test.ts': "import '@/src/route';",
  'src/lazy.test.tsx': "vi.mock('x'); const { L } = await import('./lazy');",
  'src/shape.test.ts': "import './shape';",
  'src/guide.test.ts': "readFileSync(join(root, 'public/guide.md'))",
  'public/guide.md': '',
};
const affected = (...changed) => Object.fromEntries(affectedTests({
  root: '', files: Object.keys(sources), changed, alias: { '@/': '' },
  isTest: file => /\.test\.tsx?$/.test(file),
  read: file => { if (!(file in sources)) throw new Error('missing'); return sources[file]; },
}));

test('finds tests through static, lazy and aliased imports, with their distance', () => {
  assert.deepEqual(affected('src/maths.ts'), { 'src/maths.test.ts': 1, 'src/route.test.ts': 2, 'src/lazy.test.tsx': 3 });
});
test('a changed test is at distance 0 and a deleted file does not stop the search', () => {
  assert.deepEqual(affected('src/route.test.ts', 'src/deleted.ts'), { 'src/route.test.ts': 0 });
});
test('finds a test that reads a changed file as text', () => {
  assert.deepEqual(affected('public/guide.md'), { 'src/guide.test.ts': 1 });
});
test('takes whole steps outwards within the limit, always the direct tests, and says what is left', () => {
  const found = new Map([['a', 0], ['b', 1], ['c', 1], ['d', 2], ['e', 2], ['f', 3]]);
  assert.deepEqual(chooseTests(found, { limit: 5 }), { run: ['a', 'b', 'c', 'd', 'e'], left: ['f'] });
  assert.deepEqual(chooseTests(found, { limit: 1 }), { run: ['a', 'b', 'c'], left: ['d', 'e', 'f'] });
  assert.deepEqual(chooseTests(found, { limit: 1, all: true }).left, []);
});
