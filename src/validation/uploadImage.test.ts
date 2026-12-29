import { describe, expect, it } from "vitest";
import { accountValidationSchema } from "./account";
import { imageUrlSchema } from "./imageUrl";
import { detectImageType, MAX_UPLOAD_IMAGE_BYTES, readImageDataUri, UPLOAD_IMAGE_ACCEPT } from "./uploadImage";
import { dataUri, NOT_PICTURES, PICTURES } from "./uploadImage.samples";

const png = Buffer.from(PICTURES["image/png"], "base64");
const pngOfSize = (size: number) =>
  dataUri("image/png", Buffer.concat([png, Buffer.alloc(size - png.length)]));

describe("detectImageType", () => {
  it.each(Object.entries(PICTURES))("knows %s", (type, base64) => {
    expect(detectImageType(Buffer.from(base64, "base64"))).toBe(type);
  });

  it("knows a JPEG with a comment and padding before the picture", () => {
    const jpeg = Buffer.from(PICTURES["image/jpeg"], "base64");
    const comment = Buffer.from([0xff, 0xff, 0xfe, 0x00, 0x04, 0x68, 0x69]);
    const withComment = Buffer.concat([jpeg.subarray(0, 2), comment, jpeg.subarray(2)]);
    expect(detectImageType(withComment)).toBe("image/jpeg");
  });

  it.each(NOT_PICTURES)("refuses %s", (_name, content) => {
    expect(detectImageType(Buffer.from(content as string))).toBeUndefined();
  });

  it.each(Object.entries(PICTURES))("refuses a %s cut off after its mark", (_type, base64) => {
    for (const length of [3, 6, 12]) {
      expect(detectImageType(Buffer.from(base64, "base64").subarray(0, length))).toBeUndefined();
    }
  });
});

describe("readImageDataUri", () => {
  it("takes the type from the content, not from the claim", () => {
    expect(readImageDataUri(`data:image/jpeg;base64,${PICTURES["image/png"]}`)).toMatchObject({
      ok: true,
      type: "image/png",
      extension: "png",
    });
  });

  it.each(["image/svg+xml", "image/bmp", "text/html"])("refuses the claim %s", (type) => {
    expect(readImageDataUri(`data:${type};base64,${PICTURES["image/png"]}`)).toEqual({ ok: false, reason: "type" });
  });

  it("allows exactly 2 MB", () => {
    expect(readImageDataUri(pngOfSize(MAX_UPLOAD_IMAGE_BYTES)).ok).toBe(true);
    expect(readImageDataUri(pngOfSize(MAX_UPLOAD_IMAGE_BYTES + 1))).toEqual({ ok: false, reason: "size" });
  });

  it("refuses content that is not base64", () => {
    expect(readImageDataUri("data:image/png;base64,%%%")).toEqual({ ok: false, reason: "type" });
  });
});

describe("the forms", () => {
  it("offer the same types in the file picker", () => {
    expect(UPLOAD_IMAGE_ACCEPT.split(",").sort()).toEqual(Object.keys(PICTURES).sort());
  });

  it.each(Object.entries(PICTURES))("accept %s", (type, base64) => {
    const imageUrl = `data:${type};base64,${base64}`;
    expect(imageUrlSchema.safeParse(imageUrl).success).toBe(true);
    expect(accountValidationSchema.safeParse({ imageUrl }).success).toBe(true);
  });

  it.each(NOT_PICTURES)("refuse %s, whatever it claims to be", (_name, content) => {
    for (const type of ["image/png", "image/svg+xml"]) {
      const imageUrl = dataUri(type, content);
      expect(imageUrlSchema.safeParse(imageUrl).error?.issues.map(({ message }) => message)).toEqual([
        "Image must be a valid JPEG, PNG, WebP, or GIF and not exceed 2MB",
      ]);
      expect(accountValidationSchema.safeParse({ imageUrl }).error?.issues.map(({ message }) => message)).toEqual([
        "Avatar must be a JPEG, PNG, WebP, or GIF image",
      ]);
    }
  });

  it("keep pictures that are already on IPFS", () => {
    const imageUrl = "https://ipfs.filebase.io/ipfs/bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku";
    expect(imageUrlSchema.safeParse(imageUrl).success).toBe(true);
    expect(accountValidationSchema.safeParse({ imageUrl }).success).toBe(true);
  });
});
