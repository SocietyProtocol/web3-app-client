import { afterEach, describe, expect, it, vi } from "vitest";
import { hydrateMetadata } from "./graph-response";
import { stripDataUriImages } from "./strip-data-uri";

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

  describe("for a badge that once had a data-URI picture", () => {
    // What the UI shows: the server's strip, then the browser's hydrate.
    const shown = (metadata: object | null) => {
      vi.stubEnv("NEXT_PUBLIC_ENVIRONMENT", "production");
      return hydrateMetadata(
        stripDataUriImages({ badge: { id: "17", imageUrl: null, metadata } }),
      ).badge.imageUrl;
    };

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("shows the picture of the metadata", () => {
      const picture = "https://ipfs.example/ipfs/bafypicture";
      expect(shown({ imageUrl: picture })).toBe(picture);
    });

    it("shows none when the metadata has none", () => {
      expect(shown({ imageUrl: null })).toBeNull();
      expect(shown({ imageUrl: "" })).toBeNull();
      expect(shown(null)).toBeNull();
    });
  });
});
