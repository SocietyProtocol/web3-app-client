/**
 * The pictures people may upload. Used by the forms and by the server, so both
 * accept the same files. SVG is not among them: it is a document that can hold
 * scripts and links, not only a picture.
 */
export const MAX_UPLOAD_IMAGE_BYTES = 2 * 1024 * 1024;

const EXTENSIONS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
} as const;

export type UploadImageType = keyof typeof EXTENSIONS;

/** For the `accept` of a file input. */
export const UPLOAD_IMAGE_ACCEPT = Object.keys(EXTENSIONS).join(",");

export const UPLOAD_IMAGE_MESSAGE =
  "Image must be a valid JPEG, PNG, WebP, or GIF and not exceed 2MB";

/** A refusal whose message is meant for the person who uploads. */
export class UploadRefusedError extends Error {}

/** Whether a text in the metadata is meant as a picture to store. */
export const isInlinePicture = (value: string) => /^\s*data:image\//i.test(value);

const text = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end));

function isPng(bytes: Uint8Array) {
  return (
    text(bytes, 0, 8) === "\x89PNG\r\n\x1a\n" &&
    text(bytes, 8, 16) === "\0\0\0\x0dIHDR"
  );
}

/** Follows the segments from the start up to the one with the picture's size. */
function isJpeg(bytes: Uint8Array) {
  if (text(bytes, 0, 2) !== "\xff\xd8") return false;
  let at = 2;
  while (bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1; // padding
      continue;
    }
    // C4, C8 and CC are the only ones in this range that are not a frame.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return true;
    }
    // Below C0, and D0 to D9, are markers without a length: none belongs here.
    if (!(marker >= 0xc0) || (marker >= 0xd0 && marker <= 0xd9)) return false;
    at += 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
  }
  return false;
}

/** The declared size must fit in the file: text in its place is far too large. */
function isWebp(bytes: Uint8Array) {
  if (text(bytes, 0, 4) !== "RIFF" || text(bytes, 8, 12) !== "WEBP") return false;
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  return (
    size + 8 <= bytes.length &&
    ["VP8 ", "VP8L", "VP8X"].includes(text(bytes, 12, 16))
  );
}

/** Follows the blocks from the start up to the first frame. */
function isGif(bytes: Uint8Array) {
  if (!["GIF87a", "GIF89a"].includes(text(bytes, 0, 6))) return false;
  const colorTable = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);

  let at = 13 + colorTable(bytes[10]);
  while (bytes[at] === 0x21) {
    if (![0x01, 0xf9, 0xfe, 0xff].includes(bytes[at + 1])) return false;
    at += 2;
    while (bytes[at]) at += bytes[at] + 1;
    at += 1;
  }
  const codeSize = bytes[at + 10 + colorTable(bytes[at + 9])];
  return bytes[at] === 0x2c && codeSize >= 1 && codeSize <= 8;
}

/**
 * The type of a picture by its content. Looks past the mark at the start,
 * which is plain text in some formats and can stand before anything.
 */
export function detectImageType(bytes: Uint8Array): UploadImageType | undefined {
  if (isPng(bytes)) return "image/png";
  if (isJpeg(bytes)) return "image/jpeg";
  if (isWebp(bytes)) return "image/webp";
  if (isGif(bytes)) return "image/gif";
  return undefined;
}

export type UploadImage =
  | { ok: true; bytes: Uint8Array; type: UploadImageType; extension: string }
  | { ok: false; reason: "type" | "size" };

/**
 * Reads a picture sent as a data URI. The type it claims can only get it
 * refused; the type it is stored under comes from its content.
 */
export function readImageDataUri(value: string): UploadImage {
  const comma = value.indexOf(",");
  if (!/^data:image\/(png|jpe?g|webp|gif);base64$/i.test(value.slice(0, comma))) {
    return { ok: false, reason: "type" };
  }

  const base64 = value.slice(comma + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  if ((base64.length * 3) / 4 - padding > MAX_UPLOAD_IMAGE_BYTES) {
    return { ok: false, reason: "size" };
  }

  let decoded: string;
  try {
    decoded = atob(base64);
  } catch {
    return { ok: false, reason: "type" };
  }
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i += 1) bytes[i] = decoded.charCodeAt(i);

  const type = detectImageType(bytes);
  return type
    ? { ok: true, bytes, type, extension: EXTENSIONS[type] }
    : { ok: false, reason: "type" };
}
