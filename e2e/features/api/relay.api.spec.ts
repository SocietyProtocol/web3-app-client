import { bytesToHex, createWalletClient, encodeFunctionData, http, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { SocietyProtocolBadgesABI } from "../../../src/abis/SocietyProtocolBadges";
import { PREVIEW_METADATA_URI } from "../../../src/lib/payment-label";
import { buildGasDripTypedData } from "../../../src/lib/relay-typed-data";
import { BADGES_ADDRESS, CHAIN_ID, URLS } from "../../env/hermetic";
import { expect, test } from "../../fixtures";
import { signInvite } from "../../support/builders/referrals";
import { testAccount } from "../../support/wallet/keys";

const RELAYER_TEST_ACCOUNT = testAccount(0);
const RELAYER_TEST_PRIVATE_KEY = bytesToHex(RELAYER_TEST_ACCOUNT.getHdKey().privateKey!);

const ERC6492_MAGIC =
  "6492649264926492649264926492649264926492649264926492649264926492";

test.describe("/api/relay (sponsorship off by default)", () => {
  test("R1: GET /api/relay reports disabled health status with no-store", { tag: ["@smoke"] }, async ({ api }) => {
    const response = await api.get("/api/relay");
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(await response.json()).toEqual({
      enabled: false,
      chainId: CHAIN_ID,
      address: null,
      balanceWei: null,
      lowBalance: false,
    });
  });

  test("R2: POST /api/relay enforces envelope checks and kill switch", { tag: ["@core"] }, async ({ api, nextAccount }) => {
    const user = nextAccount();

    const wrongType = await api.post("/api/relay", {
      headers: { "content-type": "text/plain" },
      data: "not-json",
    });
    expect(wrongType.status()).toBe(415);

    const tooLarge = await api.post("/api/relay", {
      headers: { "content-type": "application/json" },
      data: JSON.stringify({ pad: "a".repeat(270 * 1024) }),
    });
    expect(tooLarge.status()).toBe(413);

    const disabled = await api.post("/api/relay?dryRun=1", {
      data: {
        action: "createProfile",
        args: { user: user.address, metadataURI: PREVIEW_METADATA_URI },
      },
    });
    expect(disabled.status()).toBe(503);

    const put = await api.put("/api/relay", { data: {} });
    expect(put.status()).toBe(405);
    expect(put.headers()["allow"]).toBe("GET, POST");
  });
});

test.describe("/api/relay (enabled in isolated app variant)", () => {
  test.use({
    appEnv: {
      SPONSORSHIP_ENABLED: "true",
      RELAY_REQUIRE_INVITE: "true",
      RELAY_INVITER_MIN_AGE_DAYS: "0",
      RELAY_DAILY_BUDGET_WEI: "500000000000000000", // 0.5 ETH for Anvil fork gas
    },
  });

  test("R3: GET /api/relay reports relayer address and balance without leaking key material", { tag: ["@core"] }, async ({ api }) => {
    const response = await api.get("/api/relay");
    expect(response.status()).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(RELAYER_TEST_PRIVATE_KEY.slice(2));

    const body = JSON.parse(text) as {
      enabled: boolean;
      chainId: number;
      address: string;
      balanceWei: string;
      lowBalance: boolean;
    };
    expect(body.enabled).toBe(true);
    expect(body.chainId).toBe(CHAIN_ID);
    expect(body.address.toLowerCase()).toBe(RELAYER_TEST_ACCOUNT.address.toLowerCase());
    expect(BigInt(body.balanceWei)).toBeGreaterThan(BigInt(0));
  });

  test("R4: POST /api/relay refuses raw tx fields, updateProfileURI, wrong chainId, disallowed URI, and ERC-6492 signatures", { tag: ["@core"] }, async ({ api, nextAccount }) => {
    const user = nextAccount();

    const rawCall = await api.post("/api/relay?dryRun=1", {
      data: {
        action: "createProfile",
        to: BADGES_ADDRESS,
        data: "0x1234",
        args: { user: user.address, metadataURI: PREVIEW_METADATA_URI },
      },
    });
    expect(rawCall.status()).toBe(400);

    const updateRejected = await api.post("/api/relay?dryRun=1", {
      data: {
        action: "updateProfileURI",
        args: { user: user.address, id: "1", newUri: PREVIEW_METADATA_URI },
      },
    });
    expect(updateRejected.status()).toBe(400);

    const wrongChain = await api.post("/api/relay?dryRun=1", {
      data: {
        action: "createProfile",
        chainId: 1,
        args: { user: user.address, metadataURI: PREVIEW_METADATA_URI },
      },
    });
    expect(wrongChain.status()).toBe(400);

    const badUri = await api.post("/api/relay?dryRun=1", {
      data: {
        action: "createProfile",
        args: { user: user.address, metadataURI: "https://evil.example/profile.json" },
      },
    });
    expect(badUri.status()).toBe(403);

    const counterfactual = await api.post("/api/relay", {
      data: {
        action: "createProfile",
        args: { user: user.address, metadataURI: PREVIEW_METADATA_URI },
        maxDripWei: "1000000000000000",
        nonce: "1",
        deadline: String(Math.floor(Date.now() / 1000) + 300),
        signature: `0x${"ab".repeat(65)}${ERC6492_MAGIC}`,
      },
    });
    expect(counterfactual.status()).toBe(403);
  });

  test("R5: full 0-ETH onboarding drip funds fresh wallet on-chain to execute audited V1 createProfile + acceptInvite", { tag: ["@core"] }, async ({ api, actor, nextAccount, chain }) => {
    const [inviter, freshUser] = await Promise.all([actor("member"), Promise.resolve(nextAccount())]);

    // Confirm fresh user starts with literally 0 ETH and no profile.
    expect(await chain.balance(freshUser.address)).toBe(BigInt(0));
    expect(await chain.profileBadgeId(freshUser.address)).toBe(BigInt(0));

    const invite = await signInvite(chain, {
      inviter: inviter.account,
      invitee: freshUser.address,
    });
    const invitePayload = {
      inviter: invite.inviter,
      inviteNonce: invite.nonce.toString(),
      inviteExpiry: invite.expiry.toString(),
      inviterSig: invite.signature,
    };

    // 1. Dry-run quotes combined createProfile + acceptInvite ETH drip.
    const dryRes = await api.post("/api/relay?dryRun=1", {
      data: {
        action: "createProfile",
        chainId: CHAIN_ID,
        args: { user: freshUser.address, metadataURI: PREVIEW_METADATA_URI },
        invite: invitePayload,
      },
    });
    const dryText = await dryRes.text();
    expect(dryRes.status(), dryText).toBe(200);
    const quote = JSON.parse(dryText) as {
      ok: true;
      chainId: number;
      dripWei: string;
      maxDripWei: string;
      nonce: string;
      deadlineMaxSeconds: number;
      includesAcceptInvite: boolean;
    };
    expect(quote.includesAcceptInvite).toBe(true);
    expect(BigInt(quote.dripWei)).toBeGreaterThan(BigInt(0));

    // 2. Fresh user signs free EIP-712 GasDrip claim and submits to /api/relay.
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);
    const signature = await freshUser.signTypedData(
      buildGasDripTypedData({
        chainId: CHAIN_ID,
        verifyingContract: BADGES_ADDRESS,
        recipient: freshUser.address,
        action: "createProfile",
        maxDripWei: BigInt(quote.maxDripWei),
        nonce: BigInt(quote.nonce),
        deadline,
      }),
    );

    const submitRes = await api.post("/api/relay", {
      data: {
        action: "createProfile",
        chainId: CHAIN_ID,
        args: { user: freshUser.address, metadataURI: PREVIEW_METADATA_URI },
        invite: invitePayload,
        maxDripWei: quote.maxDripWei,
        nonce: quote.nonce,
        deadline: deadline.toString(),
        signature,
      },
    });
    expect(submitRes.status()).toBe(200);
    const drip = (await submitRes.json()) as { hash: Hex; dripWei: string };
    expect(drip.hash).toMatch(/^0x[0-9a-fA-F]{64}$/);

    // 3. Wait for the ETH drip to mine and verify exact balance arrived in freshUser's EOA.
    const dripReceipt = await chain.public.waitForTransactionReceipt({ hash: drip.hash });
    expect(dripReceipt.status).toBe("success");
    expect(await chain.balance(freshUser.address)).toBe(BigInt(drip.dripWei));

    // 4. Duplicate drip request for same user/invite is refused (403/429).
    const dupDry = await api.post("/api/relay?dryRun=1", {
      data: {
        action: "createProfile",
        chainId: CHAIN_ID,
        args: { user: freshUser.address, metadataURI: PREVIEW_METADATA_URI },
        invite: invitePayload,
      },
    });
    expect([403, 429]).toContain(dupDry.status());

    // 5. Fresh user executes audited V1 createProfile + V1 acceptInvite directly using ONLY dripped ETH!
    const freshWallet = createWalletClient({
      account: freshUser,
      chain: sepolia,
      transport: http(URLS.anvil),
    });

    const createHash = await freshWallet.sendTransaction({
      to: BADGES_ADDRESS,
      data: encodeFunctionData({
        abi: SocietyProtocolBadgesABI,
        functionName: "createProfile",
        args: [PREVIEW_METADATA_URI],
      }),
    });
    const createReceipt = await chain.receipt(createHash);
    expect(createReceipt.status).toBe("success");
    expect(await chain.profileBadgeId(freshUser.address)).toBeGreaterThan(BigInt(0));

    const acceptHash = await freshWallet.sendTransaction({
      to: BADGES_ADDRESS,
      data: encodeFunctionData({
        abi: SocietyProtocolBadgesABI,
        functionName: "acceptInvite",
        args: [invite.inviter, invite.nonce, invite.expiry, invite.signature],
      }),
    });
    const acceptReceipt = await chain.receipt(acceptHash);
    expect(acceptReceipt.status).toBe("success");
    expect(await chain.read("hasInvited", [inviter.address, freshUser.address])).toBe(true);
  });
});
