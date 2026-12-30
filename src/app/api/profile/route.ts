import { pinJson, rewriteDataUriImages } from "@/lib/filebase";
import { handleUpload, uploadError } from "@/lib/upload-request";
import { accountValidationSchema } from "@/validation/account";
import { UploadRefusedError } from "@/validation/uploadImage";
import { NextRequest, NextResponse } from "next/server";
import { flattenError } from "zod";
import { URLS } from "@/consts/urls";

export interface ProfileResponse {
  uri: string;
  /** The picture as the metadata names it, which the browser can't know after an upload. */
  imageUrl: string | null;
}

export interface ProfileErrorResponse {
  error: string;
  details?: Record<string, string[]>;
}

/** One 2 MB picture as base64, and the text. */
const MAX_BODY_BYTES = 3 * 1024 * 1024;

export function POST(request: NextRequest) {
  return handleUpload(request, "/api/profile", MAX_BODY_BYTES, pinProfile);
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

  try {
    const imageUrl = (await rewriteDataUriImages(data.imageUrl || null)) as
      | string
      | null;

    // Prepare metadata for IPFS
    const metadata = {
      name: data.name,
      bio: data.bio || null,
      imageUrl,
      timestamp: new Date().toISOString(),
    };

    const cid = await pinJson(metadata);

    return NextResponse.json(
      { uri: `${URLS.IPFS_GATEWAY}/${cid}`, imageUrl } as ProfileResponse,
      { status: 200 },
    );
  } catch (error) {
    // A name or bio that is written like a picture gets here.
    if (error instanceof UploadRefusedError) {
      return uploadError(error.message, 400);
    }
    console.error("Account upload error:", error);

    return uploadError("Internal server error", 500);
  }
}
