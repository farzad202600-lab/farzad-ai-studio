import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const ids = new Set([...html.matchAll(/\bid="([^" ]+)"/g)].map(match => match[1]));
const references = new Set([...html.matchAll(/\$\('([^']+)'\)/g)].map(match => match[1]));

test('every literal DOM helper reference resolves to an existing element id', () => {
  const missing = [...references].filter(id => !ids.has(id));
  assert.deepEqual(missing, [], `missing DOM ids referenced by application code: ${missing.join(', ')}`);
});

test('DOM helper reference set is non-empty and remains within known document ids', () => {
  assert.ok(references.size > 20, 'expected the app to use a substantial set of DOM controls');
  assert.ok(ids.size >= references.size, 'HTML ids should be enough to cover literal DOM helper references');
});
