export async function readLimitedText(request, limit) {
  if (Number(request.headers.get("content-length") || 0) > limit) throw new Error("Body too large");
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error("Body too large"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const joined = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder("utf-8", { fatal: true }).decode(joined);
}
export async function readLimitedJson(request, limit) {
  return JSON.parse(await readLimitedText(request, limit));
}
