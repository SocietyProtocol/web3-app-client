import { expect, test } from "../../fixtures";

// `images.unoptimized` in next.config.ts. The server passes pictures on as
// they are; it never decodes or resizes one.
test(
  "P14: /_next/image is switched off, for files of the app and for pictures from IPFS",
  { tag: ["@smoke"] },
  async ({ api }) => {
    const pictures = [
      "/images/community.png",
      "/ipfs/bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy",
    ];
    for (const url of pictures) {
      const response = await api.get("/_next/image", { params: { url, w: 64, q: 75 } });
      expect(response.status(), url).toBe(404);
    }
    // The picture itself is still served.
    expect((await api.get(pictures[0])).status()).toBe(200);
  },
);
