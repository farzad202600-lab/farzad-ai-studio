import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const doc = fs.readFileSync(path.join(root, 'PHASE-48-OWNER-EXECUTION-ROADMAP-FA-2026-11-22.md'), 'utf8');
test('phase 48 owner roadmap has ordered live launch gates and cost safety', () => {
  for (const required of ['12 migration', 'Netlify', 'Deploy Preview', 'RLS', 'false', 'تأیید صریح مالک']) assert.ok(doc.includes(required), `missing: ${required}`);
});
test('phase 48 report explicitly distinguishes local checks from live integration', () => {
  assert.match(doc, /105 تست Node موفق/);
  assert.match(doc, /اتصال زنده را اثبات نمی‌کند/);
  assert.match(doc, /هیچ حساب خارجی یا اعتبارنامه‌ای/);
});
