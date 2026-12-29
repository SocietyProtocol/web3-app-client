import { afterEach, describe, expect, it, vi } from "vitest";
import { hydrateMetadata } from "./graph-response";
import { dataUriKey, stripDataUriImages } from "./strip-data-uri";
import imageEntityCids from "./image-entity-cids.generated.json";

describe("stripDataUriImages", () => {
  it("replaces data-URI strings with null and keeps HTTP URLs", () => {
    const stripped = stripDataUriImages({
      users: [
        {
          name: "Ada",
          imageUrl: "data:image/png;base64,abc",
          metadata: {
            imageUrl: "https://ipfs.io/ipfs/bafytest",
          },
        },
      ],
    });

    expect(stripped.users[0]?.imageUrl).toBeNull();
    // unmapped data URIs stay dropped so list payloads cannot grow again
    expect(stripped.users[0]?.metadata.imageUrl).toBe(
      "https://ipfs.io/ipfs/bafytest",
    );
    expect(stripped.users[0]?.name).toBe("Ada");
  });

  it("fills null photos from the entity id map and copies them onto metadata", () => {
    const entityId = Object.keys(imageEntityCids).find((key) =>
      key.startsWith("0x"),
    );
    expect(entityId).toBeDefined();
    const mapped = imageEntityCids[entityId as keyof typeof imageEntityCids];

    const stripped = stripDataUriImages({
      users: [
        {
          id: entityId,
          name: "Ada",
          imageUrl: null,
          metadata: { name: "Ada", imageUrl: null },
          profile: { id: "48" },
        },
      ],
    });

    expect(stripped.users[0]?.imageUrl).toBe(mapped);
    expect(stripped.users[0]?.metadata.imageUrl).toBe(mapped);
    expect(stripped.users[0]?.profile).toEqual({ id: "48" });
  });

  describe("for a member in the id map", () => {
    const [id, mapped] = Object.entries(imageEntityCids).find(([key]) =>
      key.startsWith("0x"),
    )!;
    const current = "https://ipfs.example/ipfs/bafycurrent";
    // What the UI shows: the server's strip, then the browser's hydrate.
    const shown = (imageUrl: string | null, metadata: object | null) =>
      hydrateMetadata(
        stripDataUriImages({ user: { id, imageUrl, metadata } }),
      ).user.imageUrl;

    it("shows the current metadata picture instead of the mapped one", () => {
      expect(shown(null, { imageUrl: current })).toBe(current);
    });

    it("shows the current metadata picture when the gateway already filled in the mapped one", () => {
      expect(shown(mapped, { imageUrl: current })).toBe(current);
    });

    it("keeps the entity's own picture", () => {
      const own = "https://ipfs.example/ipfs/bafyown";
      expect(shown(own, { imageUrl: current })).toBe(own);
    });

    it("falls back to the mapped picture when the metadata has none", () => {
      expect(shown(null, null)).toBe(mapped);
      expect(shown(null, { imageUrl: null })).toBe(mapped);
      expect(shown(null, { imageUrl: "" })).toBe(mapped);
      expect(shown(null, { imageUrl: "data:image/png;base64,abc" })).toBe(
        mapped,
      );
    });
  });

  describe("for a badge number in the id map", () => {
    const [id, mapped] = Object.entries(imageEntityCids).find(([key]) =>
      /^\d+$/.test(key),
    )!;
    const current = "https://ipfs.example/ipfs/bafycurrent";
    const shown = (imageUrl: string | null, metadata: object | null) =>
      hydrateMetadata(
        stripDataUriImages({ badge: { id, imageUrl, metadata } }),
      ).badge;

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("fills in the mapped picture on mainnet", () => {
      vi.stubEnv("NEXT_PUBLIC_ENVIRONMENT", "production");
      expect(shown(null, null).imageUrl).toBe(mapped);
      expect(shown(null, { imageUrl: null }).imageUrl).toBe(mapped);
      expect(shown(mapped, { imageUrl: mapped }).imageUrl).toBe(mapped);
    });

    it("does not show the picture of another network's badge", () => {
      vi.stubEnv("NEXT_PUBLIC_ENVIRONMENT", "development");
      expect(shown(null, null).imageUrl).toBeNull();
      expect(shown(null, { imageUrl: null }).imageUrl).toBeNull();
      expect(shown(null, { imageUrl: current }).imageUrl).toBe(current);
    });

    it("removes that picture when the gateway already filled it in", () => {
      vi.stubEnv("NEXT_PUBLIC_ENVIRONMENT", "development");
      expect(shown(mapped, null).imageUrl).toBeNull();
      expect(shown(mapped, { imageUrl: mapped })).toEqual({
        id,
        imageUrl: null,
        metadata: { imageUrl: null },
      });
      expect(shown(mapped, { imageUrl: current }).imageUrl).toBe(current);
    });
  });
});
