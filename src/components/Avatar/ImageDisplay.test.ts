import { describe, expect, it } from "vitest";
import { resolveImageSrc } from "./ImageDisplay";

describe("resolveImageSrc", () => {
  it("loads gateway photo URLs through the app's own /ipfs route", () => {
    expect(
      resolveImageSrc("https://ipfs.io/ipfs/Qmf6wEu7G53TCwfb4buUWuLE1dZ4fxV36NaVkgKBbsb78A"),
    ).toBe("/ipfs/Qmf6wEu7G53TCwfb4buUWuLE1dZ4fxV36NaVkgKBbsb78A");
    expect(
      resolveImageSrc("https://ipfs.filebase.io/ipfs/bafytestcid?filename=a.png"),
    ).toBe("/ipfs/bafytestcid");
  });

  it("loads ipfs:// CIDs through the app's own /ipfs route", () => {
    expect(resolveImageSrc("ipfs://bafytestcid")).toBe("/ipfs/bafytestcid");
  });

  it("never sends the browser to a public IPFS gateway", () => {
    for (const src of [
      "ipfs://bafytestcid",
      "https://ipfs.filebase.io/ipfs/bafytestcid",
      "https://gateway.pinata.cloud/ipfs/bafytestcid",
    ]) {
      expect(resolveImageSrc(src)).not.toMatch(/^https?:/);
    }
  });

  it("leaves a non-IPFS image URL alone", () => {
    expect(resolveImageSrc("https://example.com/a.png")).toBe("https://example.com/a.png");
  });

  it("keeps a data-URI image, such as a file just chosen for a preview", () => {
    expect(resolveImageSrc("data:image/png;base64,abc")).toBe(
      "data:image/png;base64,abc",
    );
  });

  it("does not rewrite a data-URI image whose base64 contains /ipfs/", () => {
    const src = "data:image/png;base64,iVBORw0/ipfs/QmNotACid";
    expect(resolveImageSrc(src)).toBe(src);
  });

  it("returns undefined for an empty reference", () => {
    expect(resolveImageSrc(undefined)).toBeUndefined();
    expect(resolveImageSrc(null)).toBeUndefined();
    expect(resolveImageSrc("")).toBeUndefined();
  });
});
