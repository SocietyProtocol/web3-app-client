import { authenticateRequest } from "@/lib/auth";
import { pinJson } from "@/lib/filebase";
import { BodyTooLargeError, readText } from "@/lib/read-body";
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

export async function POST(request: NextRequest) {
  const auth = await authenticateRequest(request);

  if (!auth.authenticated) {
    return NextResponse.json(
      { error: auth.error || "Authentication required" },
      { status: 401 },
    );
  }

  let body: unknown;

  try {
    body = JSON.parse(await readText(request, MAX_BODY_BYTES));
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return NextResponse.json(
        { error: "The upload is too large. Each image can be up to 2MB." },
        { status: 413 },
      );
    }
    return NextResponse.json(
      { error: "Invalid JSON in request body" },
      { status: 400 },
    );
  }

  const items: unknown[] = Array.isArray(body) ? body : [body];

  if (items.length === 0) {
    return NextResponse.json(
      {
        error:
          "Request body must contain at least one metadata object (as an object or array)",
      },
      { status: 400 },
    );
  }

  for (const item of items) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return NextResponse.json(
        { error: "Each item must be a valid object" },
        { status: 400 },
      );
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
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Error uploading to IPFS:", error);

    return NextResponse.json(
      { error: "Failed to upload metadata to IPFS" },
      { status: 500 },
    );
  }
}
