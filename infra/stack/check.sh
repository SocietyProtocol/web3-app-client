#!/bin/bash
# Runs on the server once the services are up. Fails if this release does not work.
# A gateway that is away or busy only gives a warning: going back to the previous release would not help. One that
# refuses the query or the token does fail the release: the previous one still has its old settings.
set -euo pipefail
cd "$(dirname "$0")"
docker compose exec -T web node --input-type=module - <<'JS'
import { readdirSync } from "node:fs";

const ask = (path, options) =>
  fetch(`http://127.0.0.1:3000${path}`, { redirect: "manual", signal: AbortSignal.timeout(30_000), ...options });
let failed = false;
async function expect(what, status, answer) {
  const got = (await answer).status;
  if (got === status) return;
  failed = true;
  console.error(`${what}: expected ${status}, got ${got}`);
}

const [css] = readdirSync(".next/static", { recursive: true }).filter((name) => name.endsWith(".css"));
await expect("Home page", 200, ask("/"));
await expect("Style sheet", 200, ask(`/_next/static/${css}`));
await expect("Text", 200, ask("/api/copywriting/general-info"));
await expect("Picture", 200, ask("/api/copywriting/general-info-image.png"));
await expect("Upload without a signature", 401, ask("/api/upload-metadata", { method: "POST", body: "{}" }));
await expect("Post to a page", 405, ask("/", { method: "POST" }));

// Exactly as the app sends it: the gateway refuses every query it does not know.
const query = "query Status {\n  _meta {\n    block {\n      number\n    }\n  }\n}\n";
const post = {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ operationName: "Status", query, variables: {} }),
};
const { GRAPH_QUERY_GATEWAY_URL: url, GRAPH_QUERY_GATEWAY_TOKEN: token } = process.env;
// Asked directly, because the app answers 502 both for a gateway that is away and for one that refuses the token.
const gateway = await fetch(url, {
  ...post,
  headers: { ...post.headers, authorization: `Bearer ${token}` },
  redirect: "manual",
  signal: AbortSignal.timeout(30_000),
}).then(({ status }) => status, (error) => error.cause?.code ?? error.name);
if (typeof gateway === "string" || gateway === 429 || gateway >= 500) {
  console.error(`Warning: the gateway does not answer (${gateway})`);
} else {
  await expect("Gateway", 200, { status: gateway });
  await expect("Query", 200, ask("/api/graphql", post));
}
if (failed) process.exit(1);
JS
