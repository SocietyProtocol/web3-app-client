import {
  isInlinePicture,
  readImageDataUri,
  UPLOAD_IMAGE_MESSAGE,
  UploadRefusedError,
} from "./uploadImage";

const MAX_ITEMS = 10;
const MAX_IMAGES = 10;
/** Everything that is not a picture, for all items together. */
const MAX_TEXT_LENGTH = 100_000;
/** Deeper than any metadata the app writes. */
const MAX_DEPTH = 8;

function inlinePictures(value: unknown, depth = 0): string[] {
  if (depth > MAX_DEPTH) {
    throw new UploadRefusedError("Metadata is nested too deeply");
  }
  if (typeof value === "string") return isInlinePicture(value) ? [value] : [];
  if (typeof value !== "object" || value === null) return [];
  return Object.values(value).flatMap((child) => inlinePictures(child, depth + 1));
}

/**
 * Throws UploadRefusedError unless all items may be stored. Every item and
 * every inline picture becomes an upload of its own, so this comes before the
 * first one: a refused request leaves nothing behind.
 */
export function checkMetadata(items: object[]) {
  if (items.length > MAX_ITEMS) {
    throw new UploadRefusedError(`At most ${MAX_ITEMS} metadata objects are allowed`);
  }

  const pictures = items.flatMap((item) => inlinePictures(item));
  const pictureLength = pictures.reduce((sum, picture) => sum + picture.length, 0);
  if (
    pictures.length > MAX_IMAGES ||
    JSON.stringify(items).length - pictureLength > MAX_TEXT_LENGTH
  ) {
    throw new UploadRefusedError("Metadata is too large");
  }

  if (!pictures.every((picture) => readImageDataUri(picture).ok)) {
    throw new UploadRefusedError(UPLOAD_IMAGE_MESSAGE);
  }
}
