import { bytesToHex } from "viem";
import { PREVIEW_METADATA_URI } from "../../../src/lib/payment-label";
import { BADGES_ADDRESS, CHAIN_ID } from "../../env/hermetic";
import { expect, test } from "../../fixtures";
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
      E2E_RELAYER_PRIVATE_KEY: RELAYER_TEST_PRIVATE_KEY,
      RELAY_REQUIRE_INVITE: "true",
      RELAY_INVITER_MIN_AGE_DAYS: "0",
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

  test("R4: POST /api/relay refuses raw calldata, wrong chainId, disallowed URI, and ERC-6492 signatures", { tag: ["@core"] }, async ({ api, nextAccount }) => {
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
        deadline: String(Math.floor(Date.now() / 1000) + 300),
        signature: `0x${"ab".repeat(65)}${ERC6492_MAGIC}`,
      },
    });
    expect(counterfactual.status()).toBe(403);
  });
});
