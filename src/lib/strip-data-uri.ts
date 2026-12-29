import { createHash } from "node:crypto";
import imageCids from "./image-cids.generated.json";

const IMAGE_CIDS = imageCids as Record<string, string>;

export function dataUriKey(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Replace inlined data-URI images with migrated CID URLs, or drop them. A blank
 * picture stays blank: the query gateway knows from the metadata file which one
 * is an old picture, here it looks the same as a removed one.
 */
export function stripDataUriImages<T>(value: T, depth = 0): T {
  if (depth > 12) {
    return value;
  }
  if (typeof value === "string") {
    if (!value.startsWith("data:image/")) {
      return value;
    }
    return (IMAGE_CIDS[dataUriKey(value)] ?? null) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripDataUriImages(item, depth + 1)) as T;
  }
  if (isPlainObject(value)) {
    const next: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      next[key] = stripDataUriImages(child, depth + 1);
    }
    return next as T;
  }
  return value;
}
