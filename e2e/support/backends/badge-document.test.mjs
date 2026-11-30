// The app's persisted Badge document, run against the subgraph fake (which
// applies graph-node's default of 100 rows to a list without `first`).
// Unit tests: they run with vitest (`yarn test`), not with Playwright.
import { describe, expect, it } from "vitest";
import { PERSISTED_GRAPH_DOCUMENTS } from "@/lib/persisted-graphql.generated";
import { badgeCreatorTag } from "@/components/Badges/badgeCreator";
import { getBadgePermissions } from "@/data/badges/utils";
import { createExecutor } from "./query.mjs";
import { EntityStore } from "./store.mjs";

const address = (index) => `0x${index.toString(16).padStart(40, "0")}`;
const CREATOR = address(1);
const BADGE = "500";
const MINTER_BADGE = "501";
const HOLDERS = Array.from({ length: 150 }, (_, index) => address(1000 + index));

function storeWithManyHolders() {
  const store = new EntityStore();
  store.write({
    op: "upsert",
    type: "User",
    id: CREATOR,
    fields: { name: "Badge Maker", bio: "Makes badges", imageUrl: "ipfs://bafycreator" },
  });
  for (const id of [BADGE, MINTER_BADGE]) {
    store.write({
      op: "upsert",
      type: "Badge",
      id,
      fields: {
        name: `Badge ${id}`,
        creatorAddress: CREATOR,
        createdBy: CREATOR,
        holdersCount: String(HOLDERS.length),
        ...(id === BADGE ? { minters: [MINTER_BADGE] } : {}),
      },
    });
  }
  for (const holder of HOLDERS) {
    store.write({
      op: "upsert",
      type: "User",
      id: holder,
      fields: { badges: [BADGE, MINTER_BADGE], managedBadges: [BADGE] },
    });
  }
  return store;
}

async function badgeQuery(id) {
  const executor = createExecutor({ store: storeWithManyHolders() });
  const result = await executor.execute(
    { query: PERSISTED_GRAPH_DOCUMENTS.get("Badge"), operationName: "Badge", variables: { id } },
    { block: { number: 1 } },
  );
  expect(result.errors).toBeUndefined();
  return result.data.badge;
}

describe("the Badge document", () => {
  it("brings the creator's name, bio and image, so the page needs no User request", async () => {
    const badge = await badgeQuery(BADGE);
    expect(badge.createdBy).toEqual({
      id: CREATOR,
      name: "Badge Maker",
      bio: "Makes badges",
      imageUrl: "ipfs://bafycreator",
    });
    expect(badgeCreatorTag(badge)).toEqual({
      id: CREATOR,
      name: "Badge Maker",
      bio: "Makes badges",
      imageUrl: "ipfs://bafycreator",
    });
  });

  it("lists every holder and manager past graph-node's default of 100", async () => {
    const badge = await badgeQuery(BADGE);
    expect(badge.holders).toHaveLength(HOLDERS.length);
    expect(badge.managers).toHaveLength(HOLDERS.length);
  });

  it("keeps the mint right of a minter-badge holder past the 100th", async () => {
    const badge = await badgeQuery(BADGE);
    const last = [...HOLDERS].sort().at(-1);
    expect(badge.minters[0].holders).toHaveLength(HOLDERS.length);
    expect(getBadgePermissions(badge, last).canMint).toBe(true);
  });
});
