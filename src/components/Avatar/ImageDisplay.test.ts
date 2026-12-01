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

  it("drops inlined data-URI photos", () => {
    expect(resolveImageSrc("data:image/png;base64,abc")).toBeUndefined();
  });
});
