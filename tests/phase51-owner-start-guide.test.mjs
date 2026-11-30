import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('phase 51 owner start guide contains ordered local, owner and live smoke steps with honest limitations', async () => {
  const guide = await readFile(new URL('../OWNER-START-PHASE51-FA.md', import.meta.url), 'utf8');
  assert.match(guide, /\.\/verify-local\.sh/);
  assert.match(guide, /\.\/owner-staging-preflight\.sh/);
  assert.match(guide, /\.\/check-live-staging\.sh/);
  assert.match(guide, /هیچ deploy/);
  assert.match(guide, /اصالت کلیدها یا اتصال زنده را اثبات نمی‌کند/);
  assert.match(guide, /کلیدها، رمزها، کد تأیید/);
});
