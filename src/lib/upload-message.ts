const ACTIONS = {
  "/api/profile": "Save a profile",
  "/api/upload-metadata": "Save the details of a badge or community",
} as const;

export type UploadRoute = keyof typeof ACTIONS;

/**
 * The text a wallet signs for one upload. The browser and the server both
 * build it, `body` being the request body exactly as sent.
 */
export async function uploadMessage(upload: {
  host: string;
  route: UploadRoute;
  body: string;
  address: string;
  timestamp: number;
}): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(upload.body),
  );
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  return [
    "Sign this message to confirm an upload to Society Protocol. It costs nothing.",
    "",
    `Site: ${upload.host}`,
    `Action: ${ACTIONS[upload.route]}`,
    `Address: ${upload.address}`,
    `Timestamp: ${upload.timestamp}`,
    `Content (SHA-256): ${hash}`,
  ].join("\n");
}
