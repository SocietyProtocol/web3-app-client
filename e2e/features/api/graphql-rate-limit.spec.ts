import { expect, test } from "../../fixtures";
import { directoryMember } from "../../support/builders/accounts-directory";
import {
  GRAPHQL_TEST_BUDGET,
  graphqlBudgetEnv,
  neighbourOf,
  drainGraphqlAllowanceOnFirstRequest,
  watchGraphqlAnswers,
} from "../../support/graphql-limit";
import { ProfileDetails } from "../../support/pages/profile-details";

/**
 * The /api/graphql rate limit as a visitor meets it (the route's contract
 * is P8 in graphql-contract.api.spec.ts). The limit is a bucket per
 * Cloudflare visitor IP; by default it holds 600 requests and refills ten a
 * second, far more than these pages ask. These tests run on a second app
 * server with a tight budget from the environment (sixty, refilling one a
 * second: GRAPHQL_RATE_LIMIT_BURST, GRAPHQL_RATE_LIMIT_PER_SECOND), the same
 * code, so the allowance can be used up and watched refilling.
 *
 * The allowance is used up when the page sends its first request to
 * /api/graphql, which waits for that (drainGraphqlAllowanceOnFirstRequest):
 * used up before the page is opened, it refills while the browser loads the
 * page, by as many tokens as seconds pass, and the page's handful of queries
 * may find them all.
 *
 * The page is a public profile, /user/<address>, of a member pushed as an
 * overlay: it needs no wallet and asks /api/graphql for a handful of
 * queries, so a few refilled tokens are enough for it.
 */

test.describe("the /api/graphql rate limit in the browser", () => {
  test.use({ appEnv: graphqlBudgetEnv(GRAPHQL_TEST_BUDGET) });

  test(
    "P9: a visitor gets the page although a neighbour behind the same Cloudflare edge has used up their allowance",
    { tag: ["@core"] },
    async ({ page, api, pages, subgraph, testIp, nextAccount }) => {
      const member = nextAccount().address.toLowerCase();
      const name = `Limit Lena ${member.slice(2, 8)}`;
      await subgraph.overlay(...directoryMember({ address: member, profileBadgeId: 9_400_001, name, bio: "Read by a neighbour." }));

      // The neighbour arrives through the same edge, so with the same
      // x-forwarded-for hop as this visitor's browser (the network rules
      // send testIp in both headers); only cf-connecting-ip differs. Before
      // the route keyed on the visitor IP, this used up the browser's
      // allowance as well.
      // The neighbour's allowance runs out right before the page's first
      // request reaches the server, so a page keyed on the shared hop would
      // find no token, however long the browser took to load it.
      const neighbour = { "cf-connecting-ip": neighbourOf(testIp), "x-forwarded-for": testIp };
      const { usedUp } = await drainGraphqlAllowanceOnFirstRequest(page, api, neighbour);

      const answers = watchGraphqlAnswers(page);
      const profile = new ProfileDetails(page);
      await pages.profile.openUser(member);
      await expect(profile.heading(name)).toBeVisible();
      await expect(pages.profile.details).toContainText("Read by a neighbour.");

      expect(answers.served(), "the page asked /api/graphql").toBeGreaterThan(0);
      const { served } = await usedUp;
      expect(served, "the neighbour used up the whole burst").toBeGreaterThanOrEqual(GRAPHQL_TEST_BUDGET.burst);
      expect(answers.statuses().filter((status) => status !== 200), "no request of the page was refused").toEqual([]);
    },
  );

  test(
    "P10: a visitor who has used up the allowance gets the page a few seconds later, as tokens refill, not after a minute",
    { tag: ["@edge"] },
    async ({ page, api, pages, subgraph, nextAccount }) => {
      const member = nextAccount().address.toLowerCase();
      const name = `Limit Lars ${member.slice(2, 8)}`;
      await subgraph.overlay(...directoryMember({ address: member, profileBadgeId: 9_400_002, name, bio: "Read after a wait." }));

      // The browser and `api` are the same visitor (testIp). The allowance
      // runs out right before the page's first request reaches the server.
      const { usedUp } = await drainGraphqlAllowanceOnFirstRequest(page, api);

      const answers = watchGraphqlAnswers(page);
      const profile = new ProfileDetails(page);
      await pages.profile.openUser(member);
      // The page's first requests are refused...
      await expect.poll(() => answers.refused(), { message: "the page was refused at first" }).toBeGreaterThan(0);
      const { served, at: ranOut } = await usedUp;
      expect(served, "the visitor used up the whole burst").toBeGreaterThanOrEqual(GRAPHQL_TEST_BUDGET.burst);
      // ...and the app's own retries (after 1, 2 and 4 seconds) are served
      // from the tokens that refilled meanwhile: the profile is there well
      // inside the minute a fixed window would make it wait.
      await expect(profile.heading(name)).toBeVisible({ timeout: 20_000 });
      await expect(pages.profile.details).toContainText("Read after a wait.");
      expect(Date.now() - ranOut, "the page arrived well inside the minute").toBeLessThan(30_000);
      await expect(pages.profile.details.getByText(/something went wrong|is unavailable/i)).toHaveCount(0);
    },
  );
});
