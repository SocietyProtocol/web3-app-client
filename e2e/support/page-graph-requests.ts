import type { Page } from "@playwright/test";

export interface BrowserGraphRequest {
  operationName?: string;
  variables: Record<string, unknown>;
}

/**
 * Who asked the subgraph for a page's data: the browser, through
 * /api/graphql, or the app's server, once per render of the page.
 *
 * The server renders a page for every request of its address, not only
 * the navigation: the Base Account SDK sends a HEAD of the current address
 * when it loads (its Cross-Origin-Opener-Policy check), and the router may
 * ask for the page's RSC payload. `renders()` counts those requests, so a
 * test can say "one query per server render, none from the browser"
 * whatever else runs on the page.
 *
 * Start it before opening the page.
 *
 * @param page The test's page
 * @param pathname The page's address, without query: "/badges/12"
 */
export function watchPageGraphRequests(page: Page, pathname: string) {
  const browser: BrowserGraphRequest[] = [];
  let renders = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/graphql" && request.method() === "POST") {
      let body: { operationName?: unknown; variables?: unknown } = {};
      try {
        body = request.postDataJSON() ?? {};
      } catch {
        // Not JSON: no operation to count.
      }
      browser.push({
        operationName: typeof body.operationName === "string" ? body.operationName : undefined,
        variables: (body.variables as Record<string, unknown> | undefined) ?? {},
      });
      return;
    }
    if (url.pathname === pathname && (request.method() === "GET" || request.method() === "HEAD")) {
      renders += 1;
    }
  });
  return {
    /** The browser's /api/graphql requests of one operation. */
    browser: (operationName: string) => browser.filter((request) => request.operationName === operationName),
    /** The requests of the page's address so far: each one is a server render. */
    renders: () => renders,
  };
}
