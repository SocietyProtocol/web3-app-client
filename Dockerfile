# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS deps

WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ git ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable \
  && corepack prepare yarn@1.22.22 --activate

COPY package.json yarn.lock ./
RUN --mount=type=cache,target=/usr/local/share/.cache/yarn \
  yarn config set network-timeout 600000 \
  && ok=0 \
  && for i in 1 2 3 4 5; do \
       if yarn install --frozen-lockfile --network-timeout 600000; then ok=1; break; fi; \
       echo "yarn install retry ${i}"; \
       sleep 20; \
     done \
  && test "$ok" = 1

FROM deps AS builder

COPY . .
COPY .env.production .env.production
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXT_OUTPUT_STANDALONE=1
ENV NODE_OPTIONS=--max-old-space-size=4096

# graphclient build reads the process environment. Next loads .env.production
# on its own, so load it explicitly for codegen + build. BuildKit's cache mount
# reuses incremental Next/webpack caches across deploys without baking
# .next/cache into the final image.
RUN --mount=type=cache,target=/app/.next/cache \
  node --input-type=module -e 'import { readFileSync } from "node:fs"; import { spawnSync } from "node:child_process"; const text = readFileSync(".env.production","utf8"); for (const line of text.split(/\n/)) { if (!line || line.startsWith("#")) continue; const eq = line.indexOf("="); if (eq < 1) continue; const key = line.slice(0, eq); let value = line.slice(eq + 1); if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("\x27") && value.endsWith("\x27"))) value = value.slice(1, -1); process.env[key] = value; } if (!process.env.NEXT_PUBLIC_GRAPH_URL) { console.error("NEXT_PUBLIC_GRAPH_URL missing"); process.exit(1); } const result = spawnSync("yarn", ["build"], { stdio: "inherit", env: process.env }); process.exit(result.status ?? 1);'

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Minimal Next.js standalone server + static assets + runtime copywriting files
# read from process.cwd() by /api/copywriting/[slug].
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/src/copywriting ./src/copywriting

# The server runs without root rights and cannot change its own code. The only
# place it may write to is the cache of resized images.
RUN mkdir -p .next/cache && chown node:node .next/cache
USER node

EXPOSE 3000
CMD ["node", "server.js"]
