import { readFile } from "node:fs/promises";
import { join } from "node:path";

function stripFrontmatter(content: string) {
  if (!content.startsWith("---\n")) {
    return content;
  }

  const endIndex = content.indexOf("\n---\n", 4);

  if (endIndex === -1) {
    return content;
  }

  return content.slice(endIndex + 5);
}

const SLUG_MAP: Record<
  string,
  { file: string; contentType: string; encoding?: BufferEncoding }
> = {
  "general-info": {
    file: "General Information.md",
    contentType: "text/markdown; charset=utf-8",
    encoding: "utf8",
  },
  "home-faqs": {
    file: "Home FAQs.md",
    contentType: "text/markdown; charset=utf-8",
    encoding: "utf8",
  },
  "communities-faqs": {
    file: "Communities FAQs.md",
    contentType: "text/markdown; charset=utf-8",
    encoding: "utf8",
  },
  "badges-faq": {
    file: "Badges FAQ.md",
    contentType: "text/markdown; charset=utf-8",
    encoding: "utf8",
  },
  governance: {
    file: "Governance.md",
    contentType: "text/markdown; charset=utf-8",
    encoding: "utf8",
  },
  ico: {
    file: "ICO.md",
    contentType: "text/markdown; charset=utf-8",
    encoding: "utf8",
  },
  "spec-token": {
    file: "SPEC Token.md",
    contentType: "text/markdown; charset=utf-8",
    encoding: "utf8",
  },
  "referral-program-intro": {
    file: "Referral Program Intro.md",
    contentType: "text/markdown; charset=utf-8",
    encoding: "utf8",
  },
  "referral-program-faq": {
    file: "Referral Program FAQ.md",
    contentType: "text/markdown; charset=utf-8",
    encoding: "utf8",
  },
  "general-info-image.png": {
    file: "general-information.png",
    contentType: "image/png",
  },
  "spec-token-distribution.png": {
    file: "spec-token-distribution.png",
    contentType: "image/png",
  },
};

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  // Own keys only: "constructor", "toString" and other names an object
  // inherits are unknown slugs too.
  const entry = Object.hasOwn(SLUG_MAP, slug) ? SLUG_MAP[slug] : undefined;

  if (!entry) {
    return new Response("Not Found", { status: 404 });
  }

  // The folder is written out here so that the build packs only this folder with the server.
  const filePath = join(process.cwd(), "src/copywriting", entry.file);
  const data = await readFile(filePath, entry.encoding);
  const responseBody =
    typeof data === "string" && entry.contentType.startsWith("text/markdown")
      ? stripFrontmatter(data)
      : data;

  const headers: Record<string, string> = { "content-type": entry.contentType };
  if (!entry.encoding) {
    headers["cache-control"] = "public, max-age=3600";
  }

  return new Response(responseBody as BodyInit, { headers });
}
