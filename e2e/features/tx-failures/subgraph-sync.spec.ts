import { decodeFunctionData } from "viem";
import { SocietyProtocolBadgesABI } from "../../../src/abis/SocietyProtocolBadges";
import { BADGES_ADDRESS } from "../../env/hermetic";
import { expect, test } from "../../fixtures";
import { asked, expectOwnerSentDirectly } from "../../support/write-route";
import { reachProfileSave } from "./steps";

/**
 * The wait for the subgraph after a write (useWaitForSubgraphSync). Each
 * poll is a Status query to /api/graphql, which counts against the
 * visitor's budget. While the poll failed, the wait used to ignore its own
 * two-minute limit and asked once a second until the page was closed,
 * keeping the visitor's budget empty for every other query of the page.
 */
test.describe("the wait for the subgraph", () => {
  test(
    "O20: while /api/graphql refuses the Status poll with 429, the wait honours Retry-After and gives up after two minutes; the write still ends in success",
    { tag: ["@edge", "@owner-tx"] },
    async ({ page, persona, pages, wallet, chain }) => {
      // The page's clock is ours from the start; until it is moved, time runs as usual.
      await page.clock.install();
      const { me, newName } = await reachProfileSave({ persona, pages }, "fundedMember");

      // The visitor's budget is used up for Status, as the route answers
      // then. Every other query goes through.
      const statusPolls: number[] = [];
      await page.route("**/api/graphql", async (route) => {
        let operationName: unknown;
        try {
          operationName = route.request().postDataJSON()?.operationName;
        } catch {
          operationName = undefined;
        }
        if (operationName !== "Status") return route.fallback();
        statusPolls.push(Date.now());
        return route.fulfill({
          status: 429,
          headers: { "retry-after": "3", "cache-control": "no-store" },
          contentType: "application/json",
          body: JSON.stringify({ errors: [{ message: "Too many GraphQL requests" }] }),
        });
      });

      const balanceBefore = await chain.balance(me.address);
      wallet.clearRequests();
      await pages.profile.saveButton.click();

      // The wait starts once the transaction has its receipt. The second poll
      // comes no sooner than Retry-After says, not after the usual interval
      // (500 ms in the suite's build).
      await expect.poll(() => statusPolls.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
      expect(statusPolls[1] - statusPolls[0], "the second poll waited for Retry-After").toBeGreaterThanOrEqual(2_900);
      await expect(pages.shell.transactionToast("success")).toHaveCount(0);

      // Two minutes later the wait gives up, and the write is reported as
      // done: the page refetches its queries without waiting any longer.
      await page.clock.fastForward(120_000);
      await expect(pages.shell.transactionToast("success")).toBeVisible({ timeout: 30_000 });
      await expect(pages.profile.details).toContainText(newName);
      const pollsWhenDone = statusPolls.length;
      expect(pollsWhenDone, "one poll per Retry-After, not one a second").toBeLessThanOrEqual(4);

      // And it stays stopped: another minute passes without a single poll.
      // The request below makes one round trip through the page's routes, so
      // a poll sent during that minute would have been counted by now.
      await page.clock.fastForward(60_000);
      await page.evaluate(() => fetch("/api/graphql", { method: "POST" }).then(() => undefined));
      expect(statusPolls).toHaveLength(pollsWhenDone);

      // The write itself: direct updateProfileURI from the wallet, and on chain.
      await expectOwnerSentDirectly(
        { wallet, chain },
        { persona: me, to: BADGES_ADDRESS, balanceBefore, signatures: 1 },
      );
      const call = decodeFunctionData({
        abi: SocietyProtocolBadgesABI,
        data: asked(wallet.sendTransactionRequests()[0]).data!,
      });
      expect(call.functionName).toBe("updateProfileURI");
      expect(await chain.read("uri", [me.profile!.badgeId])).not.toBe(me.profile!.uri);
    },
  );
});
