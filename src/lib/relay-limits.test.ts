import { describe, expect, it, vi } from "vitest";
import { getAddress } from "viem";

vi.mock("server-only", () => ({}));

import {
  RELAY_BUDGET_EXHAUSTED_CODE,
  RELAY_RATE_LIMITED_CODE,
  RelayLimitStore,
} from "@/lib/relay-limits";

const USER_A = getAddress("0x1111111111111111111111111111111111111111");
const USER_B = getAddress("0x2222222222222222222222222222222222222222");
const USER_C = getAddress("0x5555555555555555555555555555555555555555");
const INVITER_1 = getAddress("0x3333333333333333333333333333333333333333");
const INVITER_2 = getAddress("0x4444444444444444444444444444444444444444");

function makeStore(
  overrides?: Partial<ConstructorParameters<typeof RelayLimitStore>[0]>,
) {
  return new RelayLimitStore({
    requestsPerIpPerMinute: 60,
    createPerIpDaily: 2,
    createAppCapacity: 5,
    createAppWindowMs: 60_000,
    inviterDailyCap: 2,
    updatePerUserDaily: 2,
    acceptInvitePerUserDaily: 2,
    acceptInvitePerIpDaily: 5,
    acceptInviteAppCapacity: 5,
    acceptInviteAppWindowMs: 60_000,
    dailyBudgetWei: BigInt(1_000),
    ...overrides,
  });
}

describe("RelayLimitStore", () => {
  it("enforces per-IP HTTP request rate limit via takeIpRequest", () => {
    const store = makeStore({ requestsPerIpPerMinute: 2 });
    const t0 = 1_700_000_000_000;

    expect(store.takeIpRequest("2001:db8:abcd:0012::1", t0).ok).toBe(true);
    expect(store.takeIpRequest("2001:db8:abcd:12::ffff", t0).ok).toBe(true);
    const blocked = store.takeIpRequest("2001:db8:abcd:12::2", t0);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.status).toBe(429);
      expect(blocked.code).toBe(RELAY_RATE_LIMITED_CODE);
    }

    // Different IP still allowed
    expect(store.takeIpRequest("198.51.100.5", t0).ok).toBe(true);
  });

  it("enforces per-IP /64 daily limit for createProfile and collapses IPv6 addresses in the same /64", () => {
    const store = makeStore({
      createPerIpDaily: 2,
      createAppCapacity: 10,
      inviterDailyCap: 10,
    });
    const t0 = 1_700_000_000_000;

    expect(
      store.consumeActionLimits({
        action: "createProfile",
        ip: "2001:db8:abcd:0012::1",
        user: USER_A,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(true);

    expect(
      store.consumeActionLimits({
        action: "createProfile",
        ip: "2001:db8:abcd:12::ffff",
        user: USER_B,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(true);

    const third = store.consumeActionLimits({
      action: "createProfile",
      ip: "2001:db8:abcd:12::9999",
      user: USER_A,
      inviter: INVITER_1,
      now: t0,
    });
    expect(third.ok).toBe(false);
    if (!third.ok) {
      expect(third.status).toBe(429);
      expect(third.code).toBe(RELAY_RATE_LIMITED_CODE);
      expect(third.message).toMatch(/Daily sponsored profile limit reached/i);
    }
  });

  it("enforces per-inviter daily cap independently of visitor IP", () => {
    const store = makeStore({
      createPerIpDaily: 10,
      createAppCapacity: 10,
      inviterDailyCap: 2,
    });
    const t0 = 1_700_000_000_000;

    expect(
      store.consumeActionLimits({
        action: "createProfile",
        ip: "198.51.100.1",
        user: USER_A,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(true);

    expect(
      store.consumeActionLimits({
        action: "createProfile",
        ip: "198.51.100.2",
        user: USER_B,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(true);

    const blocked = store.consumeActionLimits({
      action: "createProfile",
      ip: "198.51.100.3",
      user: USER_A,
      inviter: INVITER_1,
      now: t0,
    });
    expect(blocked.ok).toBe(false);

    // Different inviter still allowed
    expect(
      store.consumeActionLimits({
        action: "createProfile",
        ip: "198.51.100.3",
        user: USER_A,
        inviter: INVITER_2,
        now: t0,
      }).ok,
    ).toBe(true);
  });

  it("enforces layered per-user, per-IP /64, per-inviter, and app-wide limits on acceptInvite", () => {
    const t0 = 1_700_000_000_000;

    // 1. Per-IP /64 cap blocks rotating users from the same IPv6 /64
    const ipStore = makeStore({
      acceptInvitePerUserDaily: 10,
      acceptInvitePerIpDaily: 1,
      inviterDailyCap: 10,
      acceptInviteAppCapacity: 10,
    });
    expect(
      ipStore.consumeActionLimits({
        action: "acceptInvite",
        ip: "2001:db8:abcd:0001::1",
        user: USER_A,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(true);
    expect(
      ipStore.consumeActionLimits({
        action: "acceptInvite",
        ip: "2001:db8:abcd:0001::2",
        user: USER_B,
        inviter: INVITER_2,
        now: t0,
      }).ok,
    ).toBe(false);

    // 2. Per-inviter cap blocks one inviter across distinct IPs and invitees
    const inviterStore = makeStore({
      acceptInvitePerUserDaily: 10,
      acceptInvitePerIpDaily: 10,
      inviterDailyCap: 1,
      acceptInviteAppCapacity: 10,
    });
    expect(
      inviterStore.consumeActionLimits({
        action: "acceptInvite",
        ip: "198.51.100.1",
        user: USER_A,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(true);
    expect(
      inviterStore.consumeActionLimits({
        action: "acceptInvite",
        ip: "198.51.100.2",
        user: USER_B,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(false);

    // 3. App-wide cap blocks across distinct users, IPs, and inviters
    const appStore = makeStore({
      acceptInvitePerUserDaily: 10,
      acceptInvitePerIpDaily: 10,
      inviterDailyCap: 10,
      acceptInviteAppCapacity: 2,
      acceptInviteAppWindowMs: 60_000,
    });
    expect(
      appStore.consumeActionLimits({
        action: "acceptInvite",
        ip: "198.51.100.1",
        user: USER_A,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(true);
    expect(
      appStore.consumeActionLimits({
        action: "acceptInvite",
        ip: "198.51.100.2",
        user: USER_B,
        inviter: INVITER_2,
        now: t0,
      }).ok,
    ).toBe(true);
    expect(
      appStore.consumeActionLimits({
        action: "acceptInvite",
        ip: "198.51.100.3",
        user: USER_C,
        inviter: INVITER_2,
        now: t0,
      }).ok,
    ).toBe(false);
  });

  it("rolls back earlier buckets atomically if the app-wide create bucket refuses", () => {
    const store = makeStore({
      createPerIpDaily: 1,
      inviterDailyCap: 1,
      createAppCapacity: 1,
      createAppWindowMs: 60_000,
    });
    const t0 = 1_700_000_000_000;

    // First user fills app-wide bucket
    expect(
      store.consumeActionLimits({
        action: "createProfile",
        ip: "198.51.100.1",
        user: USER_A,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(true);

    // Second user is blocked by app-wide bucket -> their IP and INVITER_2 must NOT be burned
    const blocked = store.consumeActionLimits({
      action: "createProfile",
      ip: "198.51.100.2",
      user: USER_B,
      inviter: INVITER_2,
      now: t0,
    });
    expect(blocked.ok).toBe(false);

    // After app-wide window refills, second user's IP and INVITER_2 still have their full quota!
    expect(
      store.consumeActionLimits({
        action: "createProfile",
        ip: "198.51.100.2",
        user: USER_B,
        inviter: INVITER_2,
        now: t0 + 60_001,
      }).ok,
    ).toBe(true);
  });

  it("keys updateProfileURI and acceptInvite by verified user address and never spends on checkActionLimits", () => {
    const store = makeStore({
      updatePerUserDaily: 1,
      acceptInvitePerUserDaily: 1,
    });
    const t0 = 1_700_000_000_000;

    // Dry-run checks never consume tokens
    for (let i = 0; i < 5; i += 1) {
      expect(
        store.checkActionLimits({
          action: "updateProfileURI",
          ip: "198.51.100.1",
          user: USER_A,
          now: t0,
        }).ok,
      ).toBe(true);
    }

    const consumed = store.consumeActionLimits({
      action: "updateProfileURI",
      ip: "198.51.100.1",
      user: USER_A,
      now: t0,
    });
    expect(consumed.ok).toBe(true);

    expect(
      store.checkActionLimits({
        action: "updateProfileURI",
        ip: "198.51.100.99",
        user: USER_A,
        now: t0,
      }).ok,
    ).toBe(false);

    // User B is unaffected
    expect(
      store.consumeActionLimits({
        action: "updateProfileURI",
        ip: "198.51.100.1",
        user: USER_B,
        now: t0,
      }).ok,
    ).toBe(true);

    // Releasing refunds USER_A
    if (consumed.ok) consumed.release();
    expect(
      store.checkActionLimits({
        action: "updateProfileURI",
        ip: "198.51.100.1",
        user: USER_A,
        now: t0,
      }).ok,
    ).toBe(true);

    // acceptInvite is tracked per user separately from updateProfileURI
    expect(
      store.consumeActionLimits({
        action: "acceptInvite",
        ip: "198.51.100.1",
        user: USER_A,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(true);
    expect(
      store.consumeActionLimits({
        action: "acceptInvite",
        ip: "198.51.100.1",
        user: USER_A,
        inviter: INVITER_1,
        now: t0,
      }).ok,
    ).toBe(false);
  });

  it("tracks rolling 24h daily wei budget, supports refund on broadcast failure, and expires after 24h", () => {
    const store = makeStore({ dailyBudgetWei: BigInt(1_000) });
    const t0 = 1_700_000_000_000;

    const r1 = store.reserveDailyBudget(BigInt(600), t0);
    expect(r1.ok).toBe(true);
    expect(store.remainingBudgetWei(t0)).toBe(BigInt(400));

    const r2 = store.reserveDailyBudget(BigInt(500), t0);
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.code).toBe(RELAY_BUDGET_EXHAUSTED_CODE);
      expect(r2.message).toMatch(/spending limit reached/i);
    }

    // Refund r1 -> budget restored
    if (r1.ok) r1.release();
    expect(store.remainingBudgetWei(t0)).toBe(BigInt(1_000));

    const r3 = store.reserveDailyBudget(BigInt(900), t0);
    expect(r3.ok).toBe(true);
    expect(store.remainingBudgetWei(t0)).toBe(BigInt(100));

    // After 24 hours, budget resets
    const tAfterDay = t0 + 24 * 60 * 60 * 1000 + 1;
    expect(store.remainingBudgetWei(tAfterDay)).toBe(BigInt(1_000));
  });
});
