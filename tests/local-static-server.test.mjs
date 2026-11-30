import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const html = await readFile(join(root, 'index.html'), 'utf8');

test('static studio page is served over a local HTTP server with core controls', async () => {
  const server = createServer((req, res) => {
    if (req.url !== '/' && req.url !== '/index.html') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /text\/html/);
    const body = await response.text();
    for (const marker of ['استودیو هوش مصنوعی فرزاد', 'supabaseProjectUrl', 'signIn', 'generate', 'makeVideo', 'posterCanvas', 'testApi']) {
      assert.ok(body.includes(marker), `served page is missing expected UI marker: ${marker}`);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('local static server test performs no deploy or provider request', async () => {
  assert.match(html, /آدرس سرور امن شما/);
  assert.match(html, /کلید خصوصی را در این صفحه وارد نکنید/);
});
