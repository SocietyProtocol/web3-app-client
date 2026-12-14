import "server-only";

import { type Address } from "viem";
import { TokenBucketLimiter, ipSubnetKey } from "@/lib/rate-limit";
import { type RelayAction } from "@/lib/relay-typed-data";

export const RELAY_RATE_LIMITED_CODE = -32005;
export const RELAY_BUDGET_EXHAUSTED_CODE = -32000;

const DAY_MS = 24 * 60 * 60 * 1000;
const APP_CREATE_KEY = "app:createProfile";

export type RelayLimitConfig = {
  createPerIpDaily: number;
  createAppCapacity: number;
  createAppWindowMs: number;
  inviterDailyCap: number;
  updatePerUserDaily: number;
  acceptInvitePerUserDaily: number;
  dailyBudgetWei: bigint;
};

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  { min = 1, max = 1_000_000 } = {},
): number {
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < min || n > max) return fallback;
  return n;
}

function parseNonNegativeBigInt(
  raw: string | undefined,
  fallback: bigint,
): bigint {
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  try {
    return BigInt(trimmed);
  } catch {
    return fallback;
  }
}

/** Default daily budget: 0.005 ETH (5e15 wei). */
export const DEFAULT_RELAY_DAILY_BUDGET_WEI = BigInt("5000000000000000");

export function readRelayLimitConfig(
  env: Record<string, string | undefined> = process.env,
): RelayLimitConfig {
  return {
    createPerIpDaily: parsePositiveInt(env.RELAY_CREATE_PER_IP_DAILY, 3),
    createAppCapacity: parsePositiveInt(env.RELAY_CREATE_APP_CAPACITY, 3),
    createAppWindowMs: parsePositiveInt(
      env.RELAY_CREATE_APP_WINDOW_MS,
      15 * 60 * 1000,
      { min: 1_000, max: DAY_MS },
    ),
    inviterDailyCap: parsePositiveInt(env.RELAY_INVITER_DAILY_CAP, 5),
    updatePerUserDaily: parsePositiveInt(env.RELAY_UPDATE_PER_USER_DAILY, 10),
    acceptInvitePerUserDaily: parsePositiveInt(
      env.RELAY_ACCEPT_INVITE_PER_USER_DAILY,
      5,
    ),
    dailyBudgetWei: parseNonNegativeBigInt(
      env.RELAY_DAILY_BUDGET_WEI,
      DEFAULT_RELAY_DAILY_BUDGET_WEI,
    ),
  };
}

export type LimitRefusal = {
  ok: false;
  status: 429;
  code: number;
  message: string;
  retryAfterSeconds: number;
};

export type LimitCheckResult = { ok: true } | LimitRefusal;

export type LimitConsumeResult =
  | { ok: true; release: () => void }
  | LimitRefusal;

export type BudgetReserveResult =
  | { ok: true; release: () => void }
  | LimitRefusal;

export type RelayLimitInput = {
  action: RelayAction;
  ip: string;
  user: Address;
  inviter?: Address;
  now?: number;
};

type BudgetEntry = {
  id: number;
  at: number;
  wei: bigint;
};

export class RelayLimitStore {
  private readonly createByIp: TokenBucketLimiter;
  private readonly createAppWide: TokenBucketLimiter;
  private readonly createByInviter: TokenBucketLimiter;
  private readonly updateByUser: TokenBucketLimiter;
  private readonly acceptInviteByUser: TokenBucketLimiter;
  private readonly budgetEntries: BudgetEntry[] = [];
  private nextBudgetId = 1;

  constructor(private readonly config: RelayLimitConfig) {
    this.createByIp = new TokenBucketLimiter(config.createPerIpDaily, DAY_MS);
    this.createAppWide = new TokenBucketLimiter(
      config.createAppCapacity,
      config.createAppWindowMs,
    );
    this.createByInviter = new TokenBucketLimiter(
      config.inviterDailyCap,
      DAY_MS,
    );
    this.updateByUser = new TokenBucketLimiter(
      config.updatePerUserDaily,
      DAY_MS,
    );
    this.acceptInviteByUser = new TokenBucketLimiter(
      config.acceptInvitePerUserDaily,
      DAY_MS,
    );
  }

  private bucketPlan(input: RelayLimitInput): Array<{
    limiter: TokenBucketLimiter;
    key: string;
    message: string;
  }> {
    const userKey = input.user.toLowerCase();
    const subnet = ipSubnetKey(input.ip);

    if (input.action === "createProfile") {
      const plan: Array<{
        limiter: TokenBucketLimiter;
        key: string;
        message: string;
      }> = [];
      if (subnet) {
        plan.push({
          limiter: this.createByIp,
          key: subnet,
          message: "Daily sponsored profile limit reached",
        });
      }
      if (input.inviter) {
        plan.push({
          limiter: this.createByInviter,
          key: input.inviter.toLowerCase(),
          message: "Daily sponsored referral limit reached for this inviter",
        });
      }
      plan.push({
        limiter: this.createAppWide,
        key: APP_CREATE_KEY,
        message:
          "Sponsored profile limit reached, try again in a few minutes",
      });
      return plan;
    }

    if (input.action === "updateProfileURI") {
      return [
        {
          limiter: this.updateByUser,
          key: userKey,
          message: "Daily sponsored profile update limit reached",
        },
      ];
    }

    return [
      {
        limiter: this.acceptInviteByUser,
        key: userKey,
        message: "Daily sponsored invitation limit reached",
      },
    ];
  }

  /**
   * Read-only availability check (used by `?dryRun=1`). Never spends tokens.
   */
  checkActionLimits(input: RelayLimitInput): LimitCheckResult {
    const now = input.now ?? Date.now();
    for (const step of this.bucketPlan(input)) {
      if (!step.limiter.has(step.key, now)) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil(step.limiter.msUntilToken(step.key, now) / 1000),
        );
        return {
          ok: false,
          status: 429,
          code: RELAY_RATE_LIMITED_CODE,
          message: step.message,
          retryAfterSeconds,
        };
      }
    }
    return { ok: true };
  }

  /**
   * Atomically consumes one token from every bucket required for `input`.
   * Must ONLY be called after the user's EIP-712 signature has been verified!
   * If any bucket refuses, tokens taken earlier in this call are returned.
   */
  consumeActionLimits(input: RelayLimitInput): LimitConsumeResult {
    const now = input.now ?? Date.now();
    const taken: Array<{ limiter: TokenBucketLimiter; key: string }> = [];

    for (const step of this.bucketPlan(input)) {
      if (!step.limiter.take(step.key, now)) {
        for (const item of taken) {
          item.limiter.give(item.key, now);
        }
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil(step.limiter.msUntilToken(step.key, now) / 1000),
        );
        return {
          ok: false,
          status: 429,
          code: RELAY_RATE_LIMITED_CODE,
          message: step.message,
          retryAfterSeconds,
        };
      }
      taken.push({ limiter: step.limiter, key: step.key });
    }

    let released = false;
    return {
      ok: true,
      release: (releaseAt?: number) => {
        if (released) return;
        released = true;
        const at =
          releaseAt ?? (input.now !== undefined ? input.now : Date.now());
        for (const item of taken) {
          item.limiter.give(item.key, at);
        }
      },
    };
  }

  private pruneBudget(now: number): void {
    const cutoff = now - DAY_MS;
    while (
      this.budgetEntries.length > 0 &&
      this.budgetEntries[0].at <= cutoff
    ) {
      this.budgetEntries.shift();
    }
  }

  spentBudgetWei(now = Date.now()): bigint {
    this.pruneBudget(now);
    let total = BigInt(0);
    for (const entry of this.budgetEntries) {
      total += entry.wei;
    }
    return total;
  }

  remainingBudgetWei(now = Date.now()): bigint {
    const spent = this.spentBudgetWei(now);
    if (spent >= this.config.dailyBudgetWei) return BigInt(0);
    return this.config.dailyBudgetWei - spent;
  }

  /** Read-only check that the daily wei budget has room for `estimatedWei`. */
  checkDailyBudget(estimatedWei: bigint, now = Date.now()): LimitCheckResult {
    const remaining = this.remainingBudgetWei(now);
    if (
      this.config.dailyBudgetWei === BigInt(0) ||
      estimatedWei > remaining
    ) {
      const oldest = this.budgetEntries[0];
      const retryAfterSeconds = oldest
        ? Math.max(1, Math.ceil((oldest.at + DAY_MS - now) / 1000))
        : 3600;
      return {
        ok: false,
        status: 429,
        code: RELAY_BUDGET_EXHAUSTED_CODE,
        message: "Sponsorship spending limit reached",
        retryAfterSeconds,
      };
    }
    return { ok: true };
  }

  /**
   * Reserves `estimatedWei` from the rolling 24h wei budget. Returns a
   * `release()` handle to refund the reservation if tx broadcast fails.
   */
  reserveDailyBudget(
    estimatedWei: bigint,
    now = Date.now(),
  ): BudgetReserveResult {
    const check = this.checkDailyBudget(estimatedWei, now);
    if (!check.ok) return check;

    const id = this.nextBudgetId++;
    this.budgetEntries.push({ id, at: now, wei: estimatedWei });

    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        const idx = this.budgetEntries.findIndex((entry) => entry.id === id);
        if (idx !== -1) {
          this.budgetEntries.splice(idx, 1);
        }
      },
    };
  }

  reset(): void {
    this.createByIp.reset();
    this.createAppWide.reset();
    this.createByInviter.reset();
    this.updateByUser.reset();
    this.acceptInviteByUser.reset();
    this.budgetEntries.length = 0;
  }
}

let defaultStore: RelayLimitStore | null = null;
let defaultStoreSignature: string | null = null;

function configSignature(config: RelayLimitConfig): string {
  return [
    config.createPerIpDaily,
    config.createAppCapacity,
    config.createAppWindowMs,
    config.inviterDailyCap,
    config.updatePerUserDaily,
    config.acceptInvitePerUserDaily,
    config.dailyBudgetWei.toString(),
  ].join(":");
}

export function getRelayLimitStore(): RelayLimitStore {
  const config = readRelayLimitConfig();
  const sig = configSignature(config);
  if (!defaultStore || defaultStoreSignature !== sig) {
    defaultStore = new RelayLimitStore(config);
    defaultStoreSignature = sig;
  }
  return defaultStore;
}

export function resetRelayLimitStore(): void {
  defaultStore?.reset();
  defaultStore = null;
  defaultStoreSignature = null;
}
