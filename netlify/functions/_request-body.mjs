/** Read JSON request bodies with a strict byte limit, independent of Content-Length. */
export async function readJsonBodyLimited(request, maxBytes = 30000) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    return { ok: false, status: 500, error: 'BODY_LIMIT_CONFIGURATION_INVALID' };
  }
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    if (!/^\d+$/.test(declared)) return { ok: false, status: 400, error: 'BODY_LENGTH_INVALID' };
    if (Number(declared) > maxBytes) return { ok: false, status: 413, error: 'BODY_TOO_LARGE' };
  }
  const reader = request.body?.getReader();
  if (!reader) return { ok: false, status: 400, error: 'BODY_MISSING' };
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: 'BODY_TOO_LARGE' };
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(merged);
    return { ok: true, body: JSON.parse(decoded) };
  } catch {
    return { ok: false, status: 400, error: 'BODY_JSON_INVALID' };
  }
}
