export class BodyTooLargeError extends Error {}

/**
 * The body of a request or of an upstream answer. Stops reading, and throws
 * BodyTooLargeError, as soon as it is larger than `maxBytes`: a declared
 * length can be missing or wrong.
 */
export async function readBody(
  source: Request | Response,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(source.headers.get("content-length")) > maxBytes) {
    await source.body?.cancel().catch(() => undefined);
    throw new BodyTooLargeError();
  }
  if (!source.body) return new Uint8Array();

  const reader = source.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }

  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** The same as text. Throws on bytes that are not UTF-8. */
export async function readText(source: Request | Response, maxBytes: number): Promise<string> {
  return new TextDecoder("utf-8", { fatal: true }).decode(await readBody(source, maxBytes));
}
