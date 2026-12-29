import { pinJson } from "@/lib/filebase";
import { handleUpload, uploadError } from "@/lib/upload-request";
import { accountValidationSchema } from "@/validation/account";
import { NextRequest, NextResponse } from "next/server";
import { flattenError } from "zod";
import { URLS } from "@/consts/urls";

export interface ProfileResponse {
  uri: string;
}

export interface ProfileErrorResponse {
  error: string;
  details?: Record<string, string[]>;
}

/** One 2 MB picture as base64, and the text. */
const MAX_BODY_BYTES = 3 * 1024 * 1024;

export function POST(request: NextRequest) {
  return handleUpload(request, MAX_BODY_BYTES, pinProfile);
}

async function pinProfile(body: unknown) {
  // Validate request body
  const validation = accountValidationSchema.safeParse(body);

  if (!validation.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        details: flattenError(validation.error).fieldErrors,
      },
      { status: 400 },
    );
  }

  const data = validation.data;

  // Prepare metadata for IPFS
  const metadata = {
    name: data.name,
    bio: data.bio || null,
    imageUrl: data.imageUrl || null,
    timestamp: new Date().toISOString(),
  };

  try {
    const cid = await pinJson(metadata);

    return NextResponse.json(
      { uri: `${URLS.IPFS_GATEWAY}/${cid}` } as ProfileResponse,
      { status: 200 },
    );
  } catch (error) {
    console.error("Account upload error:", error);

    return uploadError("Internal server error", 500);
  }
}
