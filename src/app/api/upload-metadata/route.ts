import { pinJson } from "@/lib/filebase";
import { handleUpload, uploadError } from "@/lib/upload-request";
import { NextRequest, NextResponse } from "next/server";
import { URLS } from "@/consts/urls";
import { UploadRefusedError } from "@/validation/uploadImage";
import { checkMetadata } from "@/validation/uploadMetadata";

export interface UploadMetadataResponse {
  uris: string[];
}

export interface UploadMetadataErrorResponse {
  error: string;
}

/** A new community sends the most: three badges with a 2 MB picture each. */
const MAX_BODY_BYTES = 9 * 1024 * 1024;

export function POST(request: NextRequest) {
  return handleUpload(request, "/api/upload-metadata", MAX_BODY_BYTES, pinMetadata);
}

async function pinMetadata(body: unknown) {
  const items: unknown[] = Array.isArray(body) ? body : [body];

  if (items.length === 0) {
    return uploadError(
      "Request body must contain at least one metadata object (as an object or array)",
      400,
    );
  }

  for (const item of items) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return uploadError("Each item must be a valid object", 400);
    }
  }

  try {
    checkMetadata(items as object[]);

    const cids = await Promise.all(
      items.map((item) => pinJson(item as Record<string, unknown>)),
    );

    const uris = cids.map((cid) => `${URLS.IPFS_GATEWAY}/${cid}`);

    return NextResponse.json<UploadMetadataResponse>({ uris }, { status: 200 });
  } catch (error) {
    if (error instanceof UploadRefusedError) {
      return uploadError(error.message, 400);
    }
    console.error("Error uploading to IPFS:", error);

    return uploadError("Failed to upload metadata to IPFS", 500);
  }
}
