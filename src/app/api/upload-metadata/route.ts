import { pinJson } from "@/lib/filebase";
import { handleUpload, uploadError } from "@/lib/upload-request";
import { NextRequest, NextResponse } from "next/server";
import { URLS } from "@/consts/urls";

export interface UploadMetadataResponse {
  uris: string[];
}

export interface UploadMetadataErrorResponse {
  error: string;
}

/** A new community sends the most: three badges with a 2 MB picture each. */
const MAX_BODY_BYTES = 9 * 1024 * 1024;
const MAX_ITEMS = 10;
const MAX_IMAGES = 10;
/** Everything that is not a picture, for all items together. */
const MAX_TEXT_LENGTH = 100_000;

export function POST(request: NextRequest) {
  return handleUpload(request, MAX_BODY_BYTES, pinMetadata);
}

async function pinMetadata(body: unknown) {
  const items: unknown[] = Array.isArray(body) ? body : [body];

  if (items.length === 0) {
    return uploadError(
      "Request body must contain at least one metadata object (as an object or array)",
      400,
    );
  }
  if (items.length > MAX_ITEMS) {
    return uploadError(`At most ${MAX_ITEMS} metadata objects are allowed`, 400);
  }

  for (const item of items) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return uploadError("Each item must be a valid object", 400);
    }
  }

  // Every inline picture becomes an upload of its own.
  let images = 0;
  const text = JSON.stringify(items, (_key, value) => {
    if (typeof value !== "string" || !value.startsWith("data:image/")) return value;
    images += 1;
    return "";
  });
  if (images > MAX_IMAGES || text.length > MAX_TEXT_LENGTH) {
    return uploadError("Metadata is too large", 400);
  }

  try {
    const cids = await Promise.all(
      items.map((item) => pinJson(item as Record<string, unknown>)),
    );

    const uris = cids.map((cid) => `${URLS.IPFS_GATEWAY}/${cid}`);

    return NextResponse.json<UploadMetadataResponse>({ uris }, { status: 200 });
  } catch (error) {
    console.error("Error uploading to IPFS:", error);

    return uploadError("Failed to upload metadata to IPFS", 500);
  }
}
