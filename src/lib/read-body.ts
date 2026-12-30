export class BodyTooLargeError extends Error {}
export class BodyTooSlowError extends Error {}

/** The next part of a body. Gives the read itself up after `ms`, so it keeps no memory. */
async function readWithin(reader: ReadableStreamDefaultReader<Uint8Array<ArrayBuffer>>, ms: number) {
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    void reader.cancel().catch(() => undefined);
  }, ms);
  try {
    const part = await reader.read();
    // A cancelled read looks like the end of the body.
    if (late) throw new BodyTooSlowError();
    return part;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The body of a request or of an upstream answer. Stops reading, and throws
 * BodyTooLargeError, as soon as it is larger than `maxBytes`: a declared
 * length can be missing or wrong. With `msAllowed`, throws BodyTooSlowError
 * once reading has taken longer than it allows for the bytes received so far.
 */
export async function readBody(
  source: Request | Response,
  maxBytes: number,
  msAllowed?: (received: number) => number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(source.headers.get("content-length")) > maxBytes) {
    await source.body?.cancel().catch(() => undefined);
    throw new BodyTooLargeError();
  }
  if (!source.body) return new Uint8Array();

  const reader = source.body.getReader();
  const started = Date.now();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await (msAllowed
      ? readWithin(reader, Math.max(0, started + msAllowed(size) - Date.now()))
      : reader.read());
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
export async function readText(
  source: Request | Response,
  maxBytes: number,
  msAllowed?: (received: number) => number,
): Promise<string> {
  return new TextDecoder("utf-8", { fatal: true }).decode(await readBody(source, maxBytes, msAllowed));
}
