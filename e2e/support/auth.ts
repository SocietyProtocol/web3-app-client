import type { LocalAccount } from "viem";
import { uploadMessage, type UploadRoute } from "../../src/lib/upload-message";
import { URLS } from "../env/hermetic";

type Payload = { address: string; message: string; signature: string; timestamp: number };

/**
 * The request that /api/profile and /api/upload-metadata expect: `data` as
 * JSON (a string is sent as it is), and an x-auth-payload header with the
 * wallet's signature for exactly that upload (src/hooks/useAuth.ts).
 * `signedFor` signs for something else; `build` changes the header.
 */
export async function signedUpload(
  account: LocalAccount,
  route: UploadRoute,
  data: unknown,
  {
    signedFor,
    build = (payload) => payload,
  }: {
    signedFor?: Partial<Parameters<typeof uploadMessage>[0]>;
    build?: (payload: Payload) => unknown;
  } = {},
): Promise<{ headers: Record<string, string>; data: Buffer }> {
  const body = typeof data === "string" ? data : JSON.stringify(data);
  const upload = {
    host: new URL(URLS.app).host,
    route,
    body,
    address: account.address as string,
    timestamp: Date.now(),
    ...signedFor,
  };
  const message = await uploadMessage(upload);
  const signature = await account.signMessage({ message });
  const payload = build({ address: upload.address, message, signature, timestamp: upload.timestamp });
  return {
    headers: { "content-type": "application/json", "x-auth-payload": JSON.stringify(payload) },
    data: Buffer.from(body, "utf8"),
  };
}
