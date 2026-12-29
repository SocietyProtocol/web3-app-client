import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ authenticateRequest: async () => ({ authenticated: true }) }));

import { POST as postProfile } from "./profile/route";
import { POST as postMetadata } from "./upload-metadata/route";
import { throwResponseError } from "@/utils/errors";
import { dataUri, NOT_PICTURES, PICTURES } from "@/validation/uploadImage.samples";

const CID = "bafybeiefas6n4iw4johpoo5mmdpdhkeyjleu7bmc5cbxed7d2dgz74wcqy";
const ROUTES = [
  ["/api/profile", postProfile],
  ["/api/upload-metadata", postMetadata],
] as const;

const request = (body: BodyInit, init: object = {}) =>
  new NextRequest("https://app.example/api", { method: "POST", body, ...init });

let stored: PutObjectCommand["input"][];

beforeEach(() => {
  vi.stubEnv("FILEBASE_KEY", "key");
  vi.stubEnv("FILEBASE_SECRET", "secret");
  vi.stubEnv("FILEBASE_BUCKET", "bucket");
  vi.stubEnv("KUBO_API_URL", "");
  stored = [];
  vi.spyOn(S3Client.prototype, "send").mockImplementation(async (command: unknown) => {
    stored.push((command as PutObjectCommand).input);
    return { Metadata: { cid: CID } };
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(ROUTES)("%s", (_route, post) => {
  it.each(Object.entries(PICTURES))("stores %s under its real type and extension", async (type, base64) => {
    const claimed = type === "image/png" ? "image/gif" : "image/png";
    const response = await post(request(JSON.stringify({ name: "Ada", imageUrl: `data:${claimed};base64,${base64}` })));
    expect(response.status).toBe(200);
    const [picture, metadata] = stored;
    expect(picture.ContentType).toBe(type);
    expect(picture.Key).toMatch(new RegExp(`\\.${type === "image/jpeg" ? "jpg" : type.slice("image/".length)}$`));
    expect(Buffer.from(picture.Body as Uint8Array).toString("base64")).toBe(base64);
    expect(metadata.ContentType).toBe("application/json");
  });

  it.each(NOT_PICTURES)("refuses %s with a plain message and stores nothing", async (_name, content) => {
    for (const type of ["image/png", "image/svg+xml"]) {
      const response = await post(request(JSON.stringify({ name: "Ada", imageUrl: dataUri(type, content) })));
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("JPEG, PNG, WebP, or GIF");
    }
    expect(stored).toEqual([]);
  });

  it("stops reading a body that is too large, and the form says why", async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        if (sent > 50) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const response = await post(request(endless, { duplex: "half" }));
    expect(response.status).toBe(413);
    expect(sent).toBeLessThan(15);
    await expect(throwResponseError(response)).rejects.toThrow(
      "The upload is too large. Each image can be up to 2MB.",
    );
  });
});

describe("/api/upload-metadata", () => {
  it("takes a new community: three badges with a 2 MB picture each", async () => {
    const png = Buffer.from(PICTURES["image/png"], "base64");
    const imageUrl = dataUri("image/png", Buffer.concat([png, Buffer.alloc(2 * 1024 * 1024 - png.length)]));
    const response = await postMetadata(request(JSON.stringify([{ imageUrl }, { imageUrl }, { imageUrl }])));
    expect(response.status).toBe(200);
    expect(stored).toHaveLength(6);
  });

  it.each([
    ["written in capitals", (uri: string) => ({ imageUrl: uri.replace("data:image", "DATA:IMAGE") })],
    ["after a space", (uri: string) => ({ imageUrl: ` ${uri}` })],
    ["in a list", (uri: string) => ({ pictures: [{ uri }] })],
    ["nested very deeply", (uri: string) => JSON.parse(`${'{"a":'.repeat(12)}"${uri}"${"}".repeat(12)}`)],
  ])("does not let an SVG through %s", async (_name, metadata) => {
    const svg = dataUri("image/svg+xml", "<svg/>");
    const response = await postMetadata(request(JSON.stringify(metadata(svg))));
    expect(response.status).toBe(400);
    expect(stored).toEqual([]);
  });
});
