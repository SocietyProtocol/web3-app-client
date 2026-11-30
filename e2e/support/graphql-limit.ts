import type { APIRequestContext, Page } from "@playwright/test";

/**
 * The /api/graphql rate limit (src/app/api/graphql/route.ts and
 * src/lib/graphql-rate-limit-budget.ts): a token bucket per visitor IP that
 * holds `burst` requests and refills `perSecond` of them a second. The
 * visitor is the Cloudflare visitor IP (`cf-connecting-ip`, see clientIp in
 * src/lib/aa/rate-limit.ts), not the x-forwarded-for hop. Every test has its
 * own IP in both headers (`testIp`).
 */
export type GraphqlBudget = { burst: number; perSecond: number };

/**
 * The production default, which the stack's own app runs with (it sets no
 * GRAPHQL_RATE_LIMIT_* values): 600 at once, then ten a second.
 */
export const GRAPHQL_DEFAULT_BUDGET: GraphqlBudget = { burst: 600, perSecond: 10 };

/**
 * A tight budget for the tests of the limit itself: sixty at once, then one
 * a second. They run on a second app server started with it (`appEnv`, see
 * "Server settings of one test" in e2e/README.md), so they can use it up in
 * a few hundred milliseconds and watch it refill one token at a time.
 */
export const GRAPHQL_TEST_BUDGET: GraphqlBudget = { burst: 60, perSecond: 1 };

/** `test.use({ appEnv: graphqlBudgetEnv(GRAPHQL_TEST_BUDGET) })` */
export function graphqlBudgetEnv({ burst, perSecond }: GraphqlBudget) {
  return { GRAPHQL_RATE_LIMIT_BURST: String(burst), GRAPHQL_RATE_LIMIT_PER_SECOND: String(perSecond) };
}

/**
 * What one page view may ask of /api/graphql: a tenth of the default. Pages
 * are checked against it (`overBudget` of `watchGraphqlAnswers`), so a page
 * that starts asking one query per card, say, fails its test long before a
 * real visitor would meet the limit.
 */
export const PAGE_VIEW_BUDGET: GraphqlBudget = { burst: 60, perSecond: 1 };

/**
 * A request that the route refuses with 415 right after the rate-limit
 * check: it takes a token like any other, and never reaches the subgraph.
 */
export function cheapGraphqlRequest(api: APIRequestContext, headers: Record<string, string> = {}) {
  return api.post("/api/graphql", { headers: { "content-type": "text/plain", ...headers }, data: "x" });
}

/**
 * Sends cheap requests as the visitor `headers` names (the `api` context's
 * own IP when empty) until one is refused with 429, and says how many were
 * served before it and how long that took. Every answer before the 429 must
 * be the 415 of a served request. `budget` is the one the server runs with.
 */
export async function useUpGraphqlAllowance(
  api: APIRequestContext,
  headers: Record<string, string> = {},
  budget: GraphqlBudget = GRAPHQL_TEST_BUDGET,
) {
  const started = Date.now();
  // The bucket refills while the loop runs, so a slow machine is served
  // more than the burst; twice the burst is far more than a loop can earn.
  for (let served = 0; served <= 2 * budget.burst; served += 1) {
    const response = await cheapGraphqlRequest(api, headers);
    if (response.status() === 429) return { served, elapsedMs: Date.now() - started, refused: response };
    if (response.status() !== 415) {
      throw new Error(`request ${served + 1} was answered ${response.status()}, not 415 or 429`);
    }
  }
  throw new Error(`/api/graphql served ${2 * budget.burst + 1} requests without a 429`);
}

/** The most requests a bucket can serve in a row that took `elapsedMs`: the burst and what refilled meanwhile. */
export function mostServedIn(elapsedMs: number, budget: GraphqlBudget = GRAPHQL_TEST_BUDGET) {
  return budget.burst + Math.ceil((elapsedMs * budget.perSecond) / 1_000);
}

/**
 * Records the status of every /api/graphql answer the page gets, and the
 * time of every request it sends, from now on. `refused()` counts the 429s;
 * `overBudget(budget)` says how many of the page's requests a bucket of that
 * budget, started full, would have refused (0 when the page stays inside it).
 */
export function watchGraphqlAnswers(page: Page) {
  const statuses: number[] = [];
  const sentAt: number[] = [];
  const isGraphql = (url: string) => new URL(url).pathname === "/api/graphql";
  page.on("request", (request) => {
    if (isGraphql(request.url())) sentAt.push(Date.now());
  });
  page.on("response", (response) => {
    if (isGraphql(response.url())) statuses.push(response.status());
  });
  return {
    statuses: () => [...statuses],
    sent: () => sentAt.length,
    refused: () => statuses.filter((status) => status === 429).length,
    served: () => statuses.filter((status) => status === 200).length,
    overBudget: (budget: GraphqlBudget) => overBudget(sentAt, budget),
  };
}

/** How many of the requests sent at `times` a token bucket of `budget`, started full, would refuse. */
export function overBudget(times: readonly number[], { burst, perSecond }: GraphqlBudget) {
  let tokens = burst;
  let last = times[0] ?? 0;
  let refused = 0;
  for (const at of times) {
    tokens = Math.min(burst, tokens + ((at - last) * perSecond) / 1_000);
    last = at;
    if (tokens < 1) refused += 1;
    else tokens -= 1;
  }
  return refused;
}

/**
 * Another visitor next to `ip` (the last number changed). Test IPs are
 * spread over 10.0.0.0/8 by a hash, so no other test of the run has it.
 */
export function neighbourOf(ip: string) {
  const parts = ip.split(".");
  parts[3] = String(1 + (Number(parts[3]) % 254));
  return parts.join(".");
}
