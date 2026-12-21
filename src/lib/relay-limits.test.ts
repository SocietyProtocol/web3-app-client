import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import { vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  DEFAULT_RELAY_DAILY_BUDGET_WEI,
  RELAY_BUDGET_EXHAUSTED_CODE,
  RELAY_RATE_LIMITED_CODE,
  RelayLimitStore,
  readRelayLimitConfig,
} from "@/lib/relay-limits";

const USER_A = getAddress("0x1111111111111111111111111111111111111111");
const USER_B = getAddress("0x2222222222222222222222222222222222222222");
const USER_C = getAddress("0x3333333333333333333333333333333333333333");
const INVITER = getAddress("0x4444444444444444444444444444444444444444");

const T0 = 1_800_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SEPOLIA = 11155111;

describe("readRelayLimitConfig", () => {
  it("uses secure defaults when env vars are unset", () => {
    const cfg = readRelayLimitConfig({});
    expect(cfg.dripPerUserDaily).toBe(1);
    expect(cfg.createPerIpDaily).toBe(3);
    expect(cfg.createAppCapacity).toBe(3);
    expect(cfg.inviterDailyCap).toBe(5);
    expect(cfg.acceptInvitePerIpDaily).toBe(3);
    expect(cfg.dailyBudgetWei).toBe(DEFAULT_RELAY_DAILY_BUDGET_WEI);
  });
});

describe("RelayLimitStore (gas drip limits, dedup, and budget)", () => {
  it("enforces strict 1/day per-user limit on createProfile", () => {
    const store = new RelayLimitStore(
      readRelayLimitConfig({
        RELAY_CREATE_PER_USER_DAILY: "1",
        RELAY_CREATE_PER_IP_DAILY: "10",
        RELAY_CREATE_APP_CAPACITY: "10",
      }),
    );

    const first = store.consumeActionLimits({
      action: "createProfile",
      ip: "203.0.113.10",
      user: USER_A,
      inviter: INVITER,
      now: T0,
    });
    expect(first.ok).toBe(true);

    // Same user from a different IP is still refused!
    const second = store.checkActionLimits({
      action: "createProfile",
      ip: "198.51.100.77",
      user: USER_A,
      inviter: INVITER,
      now: T0 + 1000,
    });
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.status).toBe(429);
      expect(second.code).toBe(RELAY_RATE_LIMITED_CODE);
    }

    // Releasing on broadcast failure restores the user's token
    if (first.ok) first.release();
    expect(
      store.checkActionLimits({
        action: "createProfile",
        ip: "198.51.100.77",
        user: USER_A,
        inviter: INVITER,
        now: T0 + 1000,
      }).ok,
    ).toBe(true);
  });

  it("enforces per-IP /64 and per-inviter limits atomically without partial burn", () => {
    const store = new RelayLimitStore(
      readRelayLimitConfig({
        RELAY_CREATE_PER_USER_DAILY: "5",
        RELAY_CREATE_PER_IP_DAILY: "2",
        RELAY_CREATE_APP_CAPACITY: "10",
        RELAY_INVITER_DAILY_CAP: "1",
      }),
    );

    expect(
      store.consumeActionLimits({
        action: "createProfile",
        ip: "2001:db8:abcd:1234::1",
        user: USER_A,
        inviter: INVITER,
        now: T0,
      }).ok,
    ).toBe(true);

    // Second user hits inviter cap=1; IP /64 token must NOT be burned
    const denied = store.consumeActionLimits({
      action: "createProfile",
      ip: "2001:db8:abcd:1234::2",
      user: USER_B,
      inviter: INVITER,
      now: T0 + 100,
    });
    expect(denied.ok).toBe(false);

    // Third user without that inviter still has the 2nd IP token available
    expect(
      store.consumeActionLimits({
        action: "createProfile",
        ip: "2001:db8:abcd:1234::3",
        user: USER_C,
        now: T0 + 200,
      }).ok,
    ).toBe(true);
  });

  it("deduplicates (chainId, inviter, inviteNonce) across BOTH createProfile and acceptInvite with rollback on failure", () => {
    const store = new RelayLimitStore(readRelayLimitConfig({}));

    expect(
      store.hasDrippedInvite({
        chainId: SEPOLIA,
        inviter: INVITER,
        inviteNonce: BigInt(7),
        now: T0,
      }),
    ).toBe(false);

    const taken = store.consumeInviteDrip({
      chainId: SEPOLIA,
      inviter: INVITER,
      inviteNonce: BigInt(7),
      inviteExpiryMs: T0 + 10 * DAY_MS,
      now: T0,
    });
    expect(taken.ok).toBe(true);

    // Same invite nonce is blocked across ALL actions (blocks createProfile -> acceptInvite double-drip!)
    expect(
      store.consumeInviteDrip({
        chainId: SEPOLIA,
        inviter: INVITER,
        inviteNonce: BigInt(7),
        now: T0 + 1000,
      }).ok,
    ).toBe(false);

    // Dedup stays alive past 7d when inviteExpiryMs is further out
    expect(
      store.hasDrippedInvite({
        chainId: SEPOLIA,
        inviter: INVITER,
        inviteNonce: BigInt(7),
        now: T0 + 8 * DAY_MS,
      }),
    ).toBe(true);

    // Release on broadcast failure frees it cleanly
    if (taken.ok) taken.release();
    expect(
      store.hasDrippedInvite({
        chainId: SEPOLIA,
        inviter: INVITER,
        inviteNonce: BigInt(7),
        now: T0 + 2000,
      }),
    ).toBe(false);
  });

  it("shares inviter daily cap across createProfile and acceptInvite (no 2x bypass)", () => {
    const store = new RelayLimitStore(
      readRelayLimitConfig({
        RELAY_DRIP_PER_USER_DAILY: "5",
        RELAY_INVITER_DAILY_CAP: "1",
        RELAY_CREATE_PER_IP_DAILY: "5",
        RELAY_ACCEPT_INVITE_PER_IP_DAILY: "5",
      }),
    );

    expect(
      store.consumeActionLimits({
        action: "createProfile",
        ip: "203.0.113.10",
        user: USER_A,
        inviter: INVITER,
        now: T0,
      }).ok,
    ).toBe(true);

    // Same inviter cannot claim a second drip via acceptInvite either
    const second = store.checkActionLimits({
      action: "acceptInvite",
      ip: "198.51.100.10",
      user: USER_B,
      inviter: INVITER,
      now: T0 + 100,
    });
    expect(second.ok).toBe(false);
  });

  it("deduplicates signed claim nonces until deadline and supports rollback", () => {
    const store = new RelayLimitStore(readRelayLimitConfig({}));

    const consumed = store.consumeClaimNonce({
      chainId: SEPOLIA,
      recipient: USER_A,
      nonce: BigInt(12345),
      deadlineMs: T0 + 600_000,
      now: T0,
    });
    expect(consumed.ok).toBe(true);

    expect(
      store.hasConsumedClaimNonce({
        chainId: SEPOLIA,
        recipient: USER_A,
        nonce: BigInt(12345),
        now: T0 + 1000,
      }),
    ).toBe(true);

    // Expires after deadline + 1 minute
    expect(
      store.hasConsumedClaimNonce({
        chainId: SEPOLIA,
        recipient: USER_A,
        nonce: BigInt(12345),
        now: T0 + 700_000,
      }),
    ).toBe(false);
  });

  it("enforces rolling 24h daily wei budget with rollback", () => {
    const store = new RelayLimitStore(
      readRelayLimitConfig({ RELAY_DAILY_BUDGET_WEI: "1000" }),
    );

    const r1 = store.reserveDailyBudget(BigInt(600), T0);
    expect(r1.ok).toBe(true);
    expect(store.remainingBudgetWei(T0)).toBe(BigInt(400));

    const r2 = store.reserveDailyBudget(BigInt(500), T0 + 100);
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.status).toBe(429);
      expect(r2.code).toBe(RELAY_BUDGET_EXHAUSTED_CODE);
    }

    if (r1.ok) r1.release();
    expect(store.remainingBudgetWei(T0 + 200)).toBe(BigInt(1000));

    expect(store.reserveDailyBudget(BigInt(1000), T0 + 300).ok).toBe(true);
    // Rolls off after 24h
    expect(store.remainingBudgetWei(T0 + DAY_MS + 400)).toBe(BigInt(1000));
  });
});
