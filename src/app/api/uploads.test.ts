import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({
  authenticateRequest: async (request: Request, _route: string, maxBytes: number) => ({
    authenticated: true,
    body: await readText(request, maxBytes),
  }),
}));

import { POST as postProfile } from "./profile/route";
import { POST as postMetadata } from "./upload-metadata/route";
import { readText } from "@/lib/read-body";
import { throwResponseError } from "@/utils/errors";
import { dataUri, NOT_PICTURES, PICTURES } from "@/validation/uploadImage.samples";

const CID = "bafybeiefas6n4iw4johpoo5mmdpdhkeyjleu7bmc5cbxed7d2dgz74wcqy";
const ROUTES = [
  ["/api/profile", postProfile],
  ["/api/upload-metadata", postMetadata],
] as const;

/** Each request comes from another visitor, so no allowance per visitor is used up. */
let visitors = 0;
const request = (body: BodyInit, init: object = {}) =>
  new NextRequest("https://app.example/api", {
    method: "POST",
    headers: { "cf-connecting-ip": `203.0.113.${(visitors += 1)}` },
    body,
    ...init,
  });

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

describe("/api/profile", () => {
  it("answers with the picture as the metadata names it", async () => {
    const imageUrl = `data:image/png;base64,${PICTURES["image/png"]}`;
    const response = await postProfile(request(JSON.stringify({ name: "Ada", imageUrl })));
    const metadata = JSON.parse(String(stored[1].Body));
    expect(metadata.imageUrl).toMatch(new RegExp(`/${CID}$`));
    expect((await response.json()).imageUrl).toBe(metadata.imageUrl);

    const without = await postProfile(request(JSON.stringify({ name: "Ada" })));
    expect((await without.json()).imageUrl).toBeNull();
  });

  it.each(["name", "bio"])("refuses a picture as the %s with a plain message", async (field) => {
    for (const text of ["data:image/ is how it starts", "  Data:image/ is how it starts"]) {
      const response = await postProfile(request(JSON.stringify({ name: "Ada", [field]: text })));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain("JPEG, PNG, WebP, or GIF");
    }
    expect(stored).toEqual([]);
  });
});

describe("/api/upload-metadata", () => {
  const png = `data:image/png;base64,${PICTURES["image/png"]}`;
  const list = <T,>(length: number, item: T) => Array.from({ length }, () => item);

  it("takes ten objects, or ten pictures in one object", async () => {
    expect((await postMetadata(request(JSON.stringify(list(10, { name: "x" }))))).status).toBe(200);
    expect(stored).toHaveLength(10);
    expect((await postMetadata(request(JSON.stringify({ pictures: list(10, png) })))).status).toBe(200);
    expect(stored).toHaveLength(21);
  });

  it.each([
    ["too many objects", list(11, {})],
    ["too many pictures in one object", { pictures: list(11, png) }],
    ["too many pictures in all objects together", list(2, { pictures: list(6, png) })],
    ["too many pictures written another way", { pictures: list(11, ` ${png.replace("data:image", "DATA:IMAGE")}`) }],
    ["too much text", { description: "x".repeat(100_001) }],
    ["a bad picture after a good one", [{ imageUrl: png }, { imageUrl: dataUri("image/svg+xml", "<svg/>") }]],
    ["a bad picture after a good one in one object", { a: png, b: dataUri("image/png", "<svg/>") }],
  ])("refuses %s and stores nothing", async (_name, metadata) => {
    const response = await postMetadata(request(JSON.stringify(metadata)));
    expect(response.status).toBe(400);
    expect(stored).toEqual([]);
  });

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
