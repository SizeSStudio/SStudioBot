// The whole model request is stored gzipped (itself.ts RequestRow.body_ref). Browsers and Electron have
// DecompressionStream; Hermes may not — then null and the screen says so. The text is untrusted: the caller shows it
// as text. Plain TS.
export async function gunzipText(bytes: Uint8Array): Promise<string | null> {
  const DS = (globalThis as { DecompressionStream?: new (f: string) => TransformStream<Uint8Array, Uint8Array> }).DecompressionStream
  if (!DS || typeof Blob === "undefined" || typeof Response === "undefined") return null;
  try {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DS("gzip"));
    const text = await new Response(stream).text();
    try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
  } catch {
    return null;
  }
}
