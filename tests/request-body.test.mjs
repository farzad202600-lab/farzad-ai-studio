import test from 'node:test';
import assert from 'node:assert/strict';
import { readJsonBodyLimited } from '../netlify/functions/_request-body.mjs';

function streamRequest(stream, headers = {}) {
  return new Request('https://example.test/body', { method: 'POST', headers, body: stream, duplex: 'half' });
}

test('limited JSON reader accepts a valid JSON stream within byte limit', async () => {
  const result = await readJsonBodyLimited(new Request('https://example.test', { method: 'POST', body: JSON.stringify({ prompt: 'سلام' }) }), 100);
  assert.equal(result.ok, true);
  assert.deepEqual(result.body, { prompt: 'سلام' });
});

test('limited JSON reader rejects oversized streamed body and cancels stream', async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(8)); controller.enqueue(new Uint8Array(8)); },
    cancel() { cancelled = true; }
  });
  const result = await readJsonBodyLimited(streamRequest(stream), 10);
  assert.equal(result.ok, false);
  assert.equal(result.status, 413);
  assert.equal(cancelled, true);
});

test('limited JSON reader rejects malformed Content-Length', async () => {
  const result = await readJsonBodyLimited(new Request('https://example.test', { method: 'POST', headers: { 'content-length': '5x' }, body: '{}' }), 10);
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
});

test('limited JSON reader rejects malformed JSON and invalid UTF-8', async () => {
  const malformed = await readJsonBodyLimited(new Request('https://example.test', { method: 'POST', body: '{' }), 10);
  assert.equal(malformed.ok, false);
  assert.equal(malformed.status, 400);
  const invalidUtf8 = streamRequest(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([0xff, 0xfe])); controller.close(); } }));
  const invalid = await readJsonBodyLimited(invalidUtf8, 10);
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, 400);
});

test('limited JSON reader rejects invalid limits without reading request', async () => {
  const result = await readJsonBodyLimited(new Request('https://example.test', { method: 'POST', body: '{}' }), 0);
  assert.equal(result.ok, false);
  assert.equal(result.status, 500);
});

test('limited JSON reader accepts a payload exactly at the byte limit', async () => {
  const payload = JSON.stringify({ ok: true });
  const result = await readJsonBodyLimited(new Request('https://example.test', { method: 'POST', body: payload }), new TextEncoder().encode(payload).byteLength);
  assert.equal(result.ok, true);
  assert.deepEqual(result.body, { ok: true });
});

test('limited JSON reader rejects declared oversized payload before reading', async () => {
  const result = await readJsonBodyLimited(new Request('https://example.test', { method: 'POST', headers: { 'content-length': '999' }, body: '{}' }), 10);
  assert.equal(result.ok, false);
  assert.equal(result.status, 413);
});

test('limited JSON reader rejects absent request body', async () => {
  const result = await readJsonBodyLimited(new Request('https://example.test', { method: 'POST' }), 10);
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
});

test('limited JSON reader enforces actual streamed bytes when Content-Length underreports', async () => {
  const payload = JSON.stringify({ prompt: 'a'.repeat(40) });
  const bytes = new TextEncoder().encode(payload);
  const chunks = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 12));
      controller.enqueue(bytes.slice(12));
      controller.close();
    }
  });
  const request = streamRequest(chunks, { 'content-length': '1' });
  const result = await readJsonBodyLimited(request, 20);
  assert.equal(result.ok, false);
  assert.equal(result.status, 413);
});

test('limited JSON reader correctly decodes UTF-8 split across stream chunks', async () => {
  const payload = JSON.stringify({ prompt: 'فارسی 😀' });
  const bytes = new TextEncoder().encode(payload);
  const stream = new ReadableStream({
    start(controller) {
      // Deliberately split inside a multibyte character; decoding happens after assembly.
      const split = Math.max(1, bytes.length - 7);
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
      controller.close();
    }
  });
  const result = await readJsonBodyLimited(streamRequest(stream), bytes.byteLength);
  assert.equal(result.ok, true);
  assert.deepEqual(result.body, { prompt: 'فارسی 😀' });
});

test('limited JSON reader handles empty streamed bodies as invalid JSON', async () => {
  const stream = new ReadableStream({ start(controller) { controller.close(); } });
  const result = await readJsonBodyLimited(streamRequest(stream), 10);
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
});
