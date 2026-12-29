import { authenticateRequest } from "@/lib/auth";
import { pinJson, rewriteDataUriImages } from "@/lib/filebase";
import { BodyTooLargeError, readText } from "@/lib/read-body";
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

export async function POST(request: NextRequest) {
  // Authenticate the request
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
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Account upload error:", error);

    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
