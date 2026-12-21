// Tests how the subgraph fake evaluates the hooked-badge discovery filter
// (`hookAddress_not` under `and`) on the persisted Badges document.
// Unit tests: they run with vitest (`yarn test`), not with Playwright.
import { describe, expect, it } from "vitest";
import { zeroAddress } from "viem";
import { PERSISTED_GRAPH_DOCUMENTS } from "@/lib/persisted-graphql.generated";
import { HOOKED_BADGES_WHERE } from "@/data/users/profileBadges";
import { gatewayRefusal } from "./gateway/policy.mjs";
import { createExecutor } from "./query.mjs";
import { EntityStore } from "./store.mjs";

const CREATOR = "0x0000000000000000000000000000000000000001";
const VIP_HOOK = "0x0000000000000000000000000000000000000bad";

function storeWithHookedAndRegularBadges() {
  const store = new EntityStore();
  store.write({ op: "upsert", type: "User", id: CREATOR, fields: {} });

  // Non-hooked badge with hookAddress omitted: defaults to "0x".
  store.write({
    op: "upsert",
    type: "Badge",
    id: "1",
    fields: { name: "Default Badge", creatorAddress: CREATOR, createdBy: CREATOR },
  });

  // Non-hooked badge with explicit empty bytes "0x".
  store.write({
    op: "upsert",
    type: "Badge",
    id: "2",
    fields: { name: "Empty Hook Badge", creatorAddress: CREATOR, createdBy: CREATOR, hookAddress: "0x" },
  });

  // Non-hooked badge whose hook was cleared back to zeroAddress.
  store.write({
    op: "upsert",
    type: "Badge",
    id: "3",
    fields: { name: "Cleared Hook Badge", creatorAddress: CREATOR, createdBy: CREATOR, hookAddress: zeroAddress },
  });

  // Hooked badges with a non-zero hook contract.
  store.write({
    op: "upsert",
    type: "Badge",
    id: "14",
    fields: { name: "Bronze VIP", isOfficial: true, creatorAddress: CREATOR, createdBy: CREATOR, hookAddress: VIP_HOOK },
  });
  store.write({
    op: "upsert",
    type: "Badge",
    id: "15",
    fields: { name: "Silver VIP", isOfficial: true, creatorAddress: CREATOR, createdBy: CREATOR, hookAddress: VIP_HOOK },
  });

  return store;
}

describe("the Badges document hookAddress_not filter", () => {
  it("passes gateway policy and returns only badges with a non-empty, non-zero hookAddress", async () => {
    const request = {
      query: PERSISTED_GRAPH_DOCUMENTS.get("Badges"),
      operationName: "Badges",
      variables: {
        first: 100,
        skip: 0,
        orderBy: "id",
        orderDirection: "asc",
        where: HOOKED_BADGES_WHERE,
      },
    };

    expect(gatewayRefusal(request)).toBeUndefined();

    const executor = createExecutor({ store: storeWithHookedAndRegularBadges() });
    const result = await executor.execute(request, { block: { number: 1 } });

    expect(result.errors).toBeUndefined();
    expect(result.data.badges.map((badge) => badge.id)).toEqual(["14", "15"]);
  });

  it("returns an empty list when every badge uses the default hookAddress", async () => {
    const store = new EntityStore();
    store.write({ op: "upsert", type: "User", id: CREATOR, fields: {} });
    store.write({
      op: "upsert",
      type: "Badge",
      id: "1",
      fields: { name: "Plain Badge", creatorAddress: CREATOR, createdBy: CREATOR },
    });

    const executor = createExecutor({ store });
    const result = await executor.execute(
      {
        query: PERSISTED_GRAPH_DOCUMENTS.get("Badges"),
        operationName: "Badges",
        variables: {
          first: 100,
          skip: 0,
          orderBy: "id",
          orderDirection: "asc",
          where: HOOKED_BADGES_WHERE,
        },
      },
      { block: { number: 1 } },
    );

    expect(result.errors).toBeUndefined();
    expect(result.data.badges).toEqual([]);
  });
});
