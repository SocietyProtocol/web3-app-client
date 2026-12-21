import { isAddressEqual } from "viem";
import { CommunityRegistryAbi } from "../../../src/abis/CommunityRegistry";
import { BADGES_ADDRESS, CHAIN_ID, COMMUNITY_REGISTRY_ADDRESS } from "../../env/hermetic";
import { expect, test } from "../../fixtures";
import { cidOf } from "../../support/backends/s3";
import { badge } from "../../support/builders/entities";
import { BadgeCreateForm } from "../../support/pages/badge-create-form";
import { expectOwnerSentDirectly } from "../../support/write-route";
import { indexAfter } from "../community-detail/steps";
import { PNG, badgeCreatedIn, uploads } from "./steps";

/**
 * Creating a badge as a connected wallet.
 * createBadge sends directly to BADGES_ADDRESS; createCommunityBadge sends
 * directly to COMMUNITY_REGISTRY_ADDRESS.
 */

const CREATED = "Badge created successfully";

test.describe("badge creation", () => {
  test(
    "I1: /create-badge asks a visitor to connect, and a member on the wrong network to switch, before it shows the wizard",
    { tag: ["@core"] },
    async ({ persona, pages, page, wallet }) => {
      await persona("member");
      const form = new BadgeCreateForm(page);

      // Logged out: the prompt, and nothing of the wizard.
      await form.open();
      await expect(pages.shell.connectPrompt).toBeVisible();
      await expect(pages.shell.connectPrompt).toContainText("Please connect your wallet to create a badge.");
      await expect(form.heading).toBeHidden();
      await expect(form.nameInput).toBeHidden();

      // Connected on Sepolia: the wizard.
      await pages.shell.connect();
      await expect(form.heading).toBeVisible();
      await expect(form.nameInput).toBeVisible();
      await expect(pages.shell.connectPrompt).toBeHidden();
      await expect(pages.shell.wrongNetworkPrompt).toBeHidden();

      // The user changes network in the wallet (mainnet; the app runs on Sepolia).
      wallet.clearRequests();
      await wallet.setChainId(1);
      await expect(pages.shell.wrongNetworkPrompt).toBeVisible();
      await expect(pages.shell.wrongNetworkPrompt).toContainText("You are connected to the wrong network.");
      await expect(pages.shell.wrongNetworkPrompt).toContainText("Please switch to Sepolia to continue.");
      await expect(pages.shell.switchNetworkButton).toHaveText("Switch to Sepolia");
      await expect(form.heading).toBeHidden();
      await expect(form.nameInput).toBeHidden();
      await expect(form.nextButton).toBeHidden();

      // Switching back from the prompt brings the wizard back.
      await pages.shell.switchNetworkButton.click();
      await expect(pages.shell.wrongNetworkPrompt).toBeHidden();
      await expect(form.heading).toBeVisible();
      await expect(form.nameInput).toBeVisible();
      expect(
        wallet.requestsOf("wallet_switchEthereumChain").map((request) => [
          Number((request.params as [{ chainId: string }])[0].chainId),
          request.outcome,
        ]),
      ).toEqual([[CHAIN_ID, "ok"]]);
      expect(wallet.reportedChainId).toBe(CHAIN_ID);

      // None of this signed or sent anything.
      expect(wallet.signatureRequests()).toHaveLength(0);
      expect(wallet.sendTransactionRequests()).toHaveLength(0);
    },
  );

  test(
    "I2: a member creates a badge with an image, metadata, permissions and managers, and lands on the new badge",
    { tag: ["@smoke", "@owner-tx"] },
    async ({ persona, nextAccount, pages, page, wallet, chain, s3, subgraph }) => {
      const me = await persona("fundedMember");
      const suffix = me.address.slice(2, 8);
      const name = `E2E Created ${suffix}`;
      const description = `Created by the browser test ${suffix}.`;
      const gateName = `E2E Gate ${suffix}`;
      const gate = await chain.createBadge({ creator: me.address, name: gateName, uri: "" });
      await subgraph.sync();
      const coManager = nextAccount().address;
      const stranger = nextAccount().address;

      const form = new BadgeCreateForm(page);
      await form.open();
      await pages.shell.connect();

      // Badge Info: picture, name and metadata.
      await form.chooseImage({ name: "badge.png", mimeType: "image/png", buffer: PNG });
      await expect(form.imagePreview).toHaveAttribute("data-has-image", "true");
      await form.nameInput.fill(name);
      await form.metadataInput.fill(JSON.stringify({ description }));
      await expect(form.imageMessage).toBeHidden();
      await form.nextButton.click();
      await form.finishButton.waitFor();

      // Permissions: holders of the gate badge may mint and burn, nobody may
      // transfer, and two accounts may manage.
      await form.pickPermissionBadge("minters", gateName);
      await form.pickPermissionBadge("burners", gateName);
      await form.addEditor(me.address);
      await form.addEditor(coManager);

      const balanceBefore = await chain.balance(me.address);
      const uploadsBefore = uploads(await s3.requests()).length;
      wallet.clearRequests();
      await form.finishButton.click();

      await expect(pages.shell.toast("success").filter({ hasText: CREATED })).toBeVisible({ timeout: 60_000 });
      await expect(pages.shell.toast("error")).toHaveCount(0);

      const receipt = await expectOwnerSentDirectly(
        { wallet, chain },
        { persona: me, to: BADGES_ADDRESS, balanceBefore, signatures: 1 },
      );

      // The badge on chain: created by the wallet, with the rules and managers chosen.
      const created = badgeCreatedIn(receipt);
      expect(created.name).toBe(name);
      expect(created.isOfficial).toBe(false);
      expect(created.isCommunityBadge).toBe(false);
      expect(isAddressEqual(created.creator, me.address)).toBe(true);
      expect(await chain.read("getBadgeMinters", [created.id])).toEqual([gate]);
      expect(await chain.read("getBadgeBurners", [created.id])).toEqual([gate]);
      expect(await chain.read("getBadgeTransferers", [created.id])).toEqual([]);
      expect(await chain.read("canEdit", [created.id, me.address]), "the creator may manage").toBe(true);
      expect(await chain.read("canEdit", [created.id, coManager]), "the second manager may manage").toBe(true);
      expect(await chain.read("canEdit", [created.id, stranger]), "nobody else may").toBe(false);

      // Its metadata: what was typed, and the picture pinned by itself.
      const metadata = await s3.getJson<{ description: string; imageUrl: string }>(
        cidOf(await chain.read("uri", [created.id])),
      );
      expect(metadata).toMatchObject({ description });
      expect(metadata!.imageUrl).toMatch(/^https:\/\/.+\/ipfs\/[a-z0-9]+$/);
      expect((await s3.get(cidOf(metadata!.imageUrl)))?.equals(PNG), "the pinned image is the chosen file").toBe(true);
      expect(uploads(await s3.requests()).length - uploadsBefore, "the image and the metadata were pinned").toBe(2);

      // The subgraph fake has followed the chain.
      const indexed = await subgraph.entity("Badge", created.id.toString());
      expect(indexed).toMatchObject({
        name,
        isOfficial: false,
        isCommunity: false,
        creatorAddress: me.address.toLowerCase(),
        minters: [gate.toString()],
        burners: [gate.toString()],
        transferers: [],
      });
      expect((await subgraph.entity("User", coManager))?.managedBadges).toContain(created.id.toString());

      // After "Badge created successfully" the wizard goes to the new badge.
      await expect(page).toHaveURL(new RegExp(`/badges/${created.id}$`));
      await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
      await expect(page.getByText(description, { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: `View badge “${gateName}” (ID #${gate})` })).toHaveCount(2);
      await expect(page.getByRole("button", { name: "Manage", exact: true })).toBeVisible();
    },
  );

  test(
    "I4: a member without the official-badge role is not offered \"Official Badge\"",
    { tag: ["@core"] },
    async ({ persona, pages, page, chain }) => {
      const me = await persona("member");
      const role = await chain.read("OFFICIAL_BADGE_CREATOR_ROLE");
      expect(await chain.read("hasRole", [role, me.address])).toBe(false);

      const form = new BadgeCreateForm(page);
      await form.open();
      await pages.shell.connect();
      await expect(pages.shell.accountButton).toContainText(me.profile!.name);
      await expect(form.nameInput).toBeEnabled();
      await form.nameInput.fill("Not Official");
      await expect(form.metadataInput).toBeEnabled();
      await expect(form.officialCheckbox).toHaveCount(0);
      await expect(form.preview).toContainText("INDIVIDUAL");
      await expect(form.preview).not.toContainText("OFFICIAL");
    },
  );

  test(
    "I4: a holder of the official-badge role creates an official badge",
    { tag: ["@core", "@owner-tx"] },
    async ({ persona, pages, page, wallet, chain }) => {
      const me = await persona("officialBadgeCreator");
      const name = `E2E Official ${me.address.slice(2, 8)}`;

      const form = new BadgeCreateForm(page);
      await form.open();
      await pages.shell.connect();
      await expect(form.officialCheckbox).toBeVisible();
      await expect(form.officialCheckbox).not.toBeChecked();
      await form.nameInput.fill(name);
      await expect(form.preview).toContainText("INDIVIDUAL");

      await form.officialCheckbox.check();
      await expect(form.preview).toContainText("OFFICIAL");
      await expect(form.preview).not.toContainText("INDIVIDUAL");
      await form.nextButton.click();
      await form.finishButton.waitFor();

      const balanceBefore = await chain.balance(me.address);
      wallet.clearRequests();
      await form.finishButton.click();
      await expect(pages.shell.transactionToast("success")).toHaveText(CREATED, { timeout: 60_000 });
      await expect(pages.shell.toast("error")).toHaveCount(0);

      const receipt = await expectOwnerSentDirectly(
        { wallet, chain },
        { persona: me, to: BADGES_ADDRESS, balanceBefore },
      );
      const created = badgeCreatedIn(receipt);
      expect(created.name).toBe(name);
      expect(created.isOfficial, "official in the event").toBe(true);
      expect(isAddressEqual(created.creator, me.address)).toBe(true);
      const [, , isOfficial] = await chain.read("badges", [created.id]);
      expect(isOfficial, "official on chain").toBe(true);

      await pages.badge.open(created.id);
      await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
      await expect(pages.badge.officialLabel).toBeVisible();
    },
  );

  test(
    "I5: a community manager creates a community badge from /communities/<id>/create-badge and lands on the community's Badges tab",
    { tag: ["@core", "@owner-tx"] },
    async ({ persona, pages, page, wallet, chain, subgraph }) => {
      const me = await persona("communityManager");
      const community = me.community!;
      const name = `E2E Community Badge ${me.address.slice(2, 8)}`;
      const registryRead = <T>(functionName: "getCommunityBadges" | "isManager", args: readonly unknown[]) =>
        chain.public.readContract({
          address: COMMUNITY_REGISTRY_ADDRESS,
          abi: CommunityRegistryAbi,
          functionName,
          args,
        } as never) as Promise<T>;
      expect(await registryRead<boolean>("isManager", [community.id, me.address]), "the persona manages it").toBe(true);
      const badgesBefore = await registryRead<readonly bigint[]>("getCommunityBadges", [community.id]);

      const form = new BadgeCreateForm(page);
      await form.openForCommunity(community.id);
      await pages.shell.connect();
      await expect(form.heading).toBeVisible();
      await form.nameInput.fill(name);
      await expect(form.preview).toContainText("COMMUNITY");
      await form.nextButton.click();
      await form.finishButton.waitFor();
      await expect(form.permissionLabel("Who can Mint:")).toBeVisible();
      await expect(form.permissionLabel("Who can Manage:")).toHaveCount(0);
      await expect(form.editorsInput).toHaveCount(0);

      const balanceBefore = await chain.balance(me.address);
      wallet.clearRequests();
      await indexAfter(
        { subgraph, wallet, chain },
        () => form.finishButton.click(),
        async (mined) => {
          await subgraph.sync();
          return [badge(badgeCreatedIn(mined).id, { community: community.id.toString() })];
        },
      );
      await expect(pages.shell.transactionToast("success")).toHaveText(CREATED, { timeout: 60_000 });
      await expect(pages.shell.toast("error")).toHaveCount(0);

      const receipt = await expectOwnerSentDirectly(
        { wallet, chain },
        { persona: me, to: COMMUNITY_REGISTRY_ADDRESS, balanceBefore },
      );
      const created = badgeCreatedIn(receipt);
      expect(created.name).toBe(name);
      expect(created.isCommunityBadge, "a community badge in the event").toBe(true);
      const [, , , isCommunityBadge] = await chain.read("badges", [created.id]);
      expect(isCommunityBadge, "a community badge on chain").toBe(true);
      const badgesAfter = await registryRead<readonly bigint[]>("getCommunityBadges", [community.id]);
      expect(badgesAfter, "the community's badges").toEqual([...badgesBefore, created.id]);

      await expect(page).toHaveURL(new RegExp(`/communities/${community.id}\\?tab=badges$`));
      await expect(pages.communityDetail.badgeCard(created.id)).toContainText(name);
    },
  );
});
