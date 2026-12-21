import "server-only";

import { type Address } from "viem";
import { TokenBucketLimiter, ipSubnetKey } from "@/lib/rate-limit";
import { type RelayAction } from "@/lib/relay-typed-data";

export const RELAY_RATE_LIMITED_CODE = -32005;
export const RELAY_BUDGET_EXHAUSTED_CODE = -32000;

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const INVITE_DEDUP_TTL_MS = 7 * DAY_MS;
const MAX_DEDUP_ENTRIES = 50_000;
const APP_CREATE_KEY = "app:createProfile";
const APP_ACCEPT_INVITE_KEY = "app:acceptInvite";

export type RelayLimitConfig = {
  requestsPerIpPerMinute: number;
  dripPerUserDaily: number;
  createPerIpDaily: number;
  createAppCapacity: number;
  createAppWindowMs: number;
  inviterDailyCap: number;
  acceptInvitePerIpDaily: number;
  acceptInviteAppCapacity: number;
  acceptInviteAppWindowMs: number;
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
    requestsPerIpPerMinute: parsePositiveInt(
      env.RELAY_IP_REQUESTS_PER_MINUTE,
      60,
    ),
    dripPerUserDaily: parsePositiveInt(
      env.RELAY_DRIP_PER_USER_DAILY ?? env.RELAY_CREATE_PER_USER_DAILY,
      1,
    ),
    createPerIpDaily: parsePositiveInt(env.RELAY_CREATE_PER_IP_DAILY, 3),
    createAppCapacity: parsePositiveInt(env.RELAY_CREATE_APP_CAPACITY, 3),
    createAppWindowMs: parsePositiveInt(
      env.RELAY_CREATE_APP_WINDOW_MS,
      15 * 60 * 1000,
      { min: 1_000, max: DAY_MS },
    ),
    inviterDailyCap: parsePositiveInt(env.RELAY_INVITER_DAILY_CAP, 5),
    acceptInvitePerIpDaily: parsePositiveInt(
      env.RELAY_ACCEPT_INVITE_PER_IP_DAILY,
      3,
    ),
    acceptInviteAppCapacity: parsePositiveInt(
      env.RELAY_ACCEPT_INVITE_APP_CAPACITY,
      5,
    ),
    acceptInviteAppWindowMs: parsePositiveInt(
      env.RELAY_ACCEPT_INVITE_APP_WINDOW_MS,
      15 * 60 * 1000,
      { min: 1_000, max: DAY_MS },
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
  | { ok: true; release: (releaseAt?: number) => void }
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

function pruneExpiryMap(map: Map<string, number>, now: number): void {
  for (const [key, expiresAt] of map) {
    if (expiresAt <= now) {
      map.delete(key);
    }
  }
  while (map.size >= MAX_DEDUP_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/**
 * In-memory rate limits, dedup maps, and rolling 24h wei budget.
 * Production precondition: run as a single Node.js replica (matching the
 * single EC2 container deployment); multi-replica scaling requires moving
 * these maps/buckets to an atomic shared store (e.g. Redis).
 */
export class RelayLimitStore {
  private readonly requestsByIp: TokenBucketLimiter;
  private readonly dripByUser: TokenBucketLimiter;
  private readonly dripByInviter: TokenBucketLimiter;
  private readonly createByIp: TokenBucketLimiter;
  private readonly createAppWide: TokenBucketLimiter;
  private readonly acceptInviteByIp: TokenBucketLimiter;
  private readonly acceptInviteAppWide: TokenBucketLimiter;
  private readonly drippedInvites = new Map<string, number>();
  private readonly consumedClaimNonces = new Map<string, number>();
  private readonly budgetEntries: BudgetEntry[] = [];
  private nextBudgetId = 1;

  constructor(private readonly config: RelayLimitConfig) {
    this.requestsByIp = new TokenBucketLimiter(
      config.requestsPerIpPerMinute,
      MINUTE_MS,
    );
    // Shared across createProfile & acceptInvite so a wallet cannot double-claim
    // across actions and an inviter cannot bypass RELAY_INVITER_DAILY_CAP (2x).
    this.dripByUser = new TokenBucketLimiter(config.dripPerUserDaily, DAY_MS);
    this.dripByInviter = new TokenBucketLimiter(config.inviterDailyCap, DAY_MS);
    this.createByIp = new TokenBucketLimiter(config.createPerIpDaily, DAY_MS);
    this.createAppWide = new TokenBucketLimiter(
      config.createAppCapacity,
      config.createAppWindowMs,
    );
    this.acceptInviteByIp = new TokenBucketLimiter(
      config.acceptInvitePerIpDaily,
      DAY_MS,
    );
    this.acceptInviteAppWide = new TokenBucketLimiter(
      config.acceptInviteAppCapacity,
      config.acceptInviteAppWindowMs,
    );
  }

  /**
   * Lightweight per-IP HTTP request rate limit applied at the top of
   * `POST /api/relay` (both dryRun and submit) to bound RPC/GraphQL amplification.
   */
  takeIpRequest(ip: string, now = Date.now()): LimitCheckResult {
    const key = ipSubnetKey(ip);
    if (!key) return { ok: true };
    if (this.requestsByIp.take(key, now)) return { ok: true };
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(this.requestsByIp.msUntilToken(key, now) / 1000),
    );
    return {
      ok: false,
      status: 429,
      code: RELAY_RATE_LIMITED_CODE,
      message: "Too many requests",
      retryAfterSeconds,
    };
  }

  private bucketPlan(input: RelayLimitInput): Array<{
    limiter: TokenBucketLimiter;
    key: string;
    message: string;
  }> {
    const userKey = input.user.toLowerCase();
    const subnet = ipSubnetKey(input.ip);

    const plan: Array<{
      limiter: TokenBucketLimiter;
      key: string;
      message: string;
    }> = [
      {
        limiter: this.dripByUser,
        key: userKey,
        message: "Sponsored gas has already been claimed for this wallet",
      },
    ];

    if (input.inviter) {
      plan.push({
        limiter: this.dripByInviter,
        key: input.inviter.toLowerCase(),
        message: "Daily sponsored referral limit reached for this inviter",
      });
    }

    if (input.action === "createProfile") {
      if (subnet) {
        plan.push({
          limiter: this.createByIp,
          key: subnet,
          message: "Daily sponsored profile limit reached",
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

    if (subnet) {
      plan.push({
        limiter: this.acceptInviteByIp,
        key: subnet,
        message: "Daily sponsored invitation limit reached",
      });
    }
    plan.push({
      limiter: this.acceptInviteAppWide,
      key: APP_ACCEPT_INVITE_KEY,
      message:
        "Sponsored invitation limit reached, try again in a few minutes",
    });
    return plan;
  }

  /**
   * Read-only availability check (used by `?dryRun=1` and pre-simulation check).
   * Never spends tokens.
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
   * Must ONLY be called after the user's EIP-712 signature AND simulation pass!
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

  /**
   * Action-independent invite dedup key so an `(inviter, inviteNonce)` pair
   * can trigger AT MOST ONE ETH gas drip total across `createProfile` and
   * `acceptInvite` (since `createProfile` with an invite already drips combined
   * gas for both calls).
   */
  private inviteDripKey(
    chainId: number,
    inviter: Address,
    inviteNonce: bigint,
  ): string {
    return `${chainId}:${inviter.toLowerCase()}:${inviteNonce.toString()}`;
  }

  hasDrippedInvite(params: {
    chainId: number;
    inviter: Address;
    inviteNonce: bigint;
    now?: number;
  }): boolean {
    const now = params.now ?? Date.now();
    const key = this.inviteDripKey(
      params.chainId,
      params.inviter,
      params.inviteNonce,
    );
    const expiresAt = this.drippedInvites.get(key);
    if (expiresAt === undefined) return false;
    if (expiresAt <= now) {
      this.drippedInvites.delete(key);
      return false;
    }
    return true;
  }

  /**
   * Atomically marks `(chainId, inviter, inviteNonce)` as dripped until at
   * least `max(now + 7d, inviteExpiryMs + 1m)` so an invite can never be
   * re-used for a second ETH drip while still valid on-chain.
   */
  consumeInviteDrip(params: {
    chainId: number;
    inviter: Address;
    inviteNonce: bigint;
    inviteExpiryMs?: number;
    now?: number;
  }): { ok: true; release: () => void } | { ok: false } {
    const now = params.now ?? Date.now();
    if (this.hasDrippedInvite({ ...params, now })) {
      return { ok: false };
    }
    if (this.drippedInvites.size >= MAX_DEDUP_ENTRIES) {
      pruneExpiryMap(this.drippedInvites, now);
    }
    const key = this.inviteDripKey(
      params.chainId,
      params.inviter,
      params.inviteNonce,
    );
    const expiryFloor =
      params.inviteExpiryMs !== undefined &&
      Number.isFinite(params.inviteExpiryMs)
        ? params.inviteExpiryMs + MINUTE_MS
        : 0;
    const expiresAt = Math.max(now + INVITE_DEDUP_TTL_MS, expiryFloor);
    this.drippedInvites.set(key, expiresAt);
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        this.drippedInvites.delete(key);
      },
    };
  }

  private claimNonceKey(
    chainId: number,
    recipient: Address,
    nonce: bigint,
  ): string {
    return `${chainId}:${recipient.toLowerCase()}:${nonce.toString()}`;
  }

  hasConsumedClaimNonce(params: {
    chainId: number;
    recipient: Address;
    nonce: bigint;
    now?: number;
  }): boolean {
    const now = params.now ?? Date.now();
    const key = this.claimNonceKey(
      params.chainId,
      params.recipient,
      params.nonce,
    );
    const expiresAt = this.consumedClaimNonces.get(key);
    if (expiresAt === undefined) return false;
    if (expiresAt <= now) {
      this.consumedClaimNonces.delete(key);
      return false;
    }
    return true;
  }

  consumeClaimNonce(params: {
    chainId: number;
    recipient: Address;
    nonce: bigint;
    deadlineMs: number;
    now?: number;
  }): { ok: true; release: () => void } | { ok: false } {
    const now = params.now ?? Date.now();
    if (this.hasConsumedClaimNonce({ ...params, now })) {
      return { ok: false };
    }
    if (this.consumedClaimNonces.size >= MAX_DEDUP_ENTRIES) {
      pruneExpiryMap(this.consumedClaimNonces, now);
    }
    const key = this.claimNonceKey(
      params.chainId,
      params.recipient,
      params.nonce,
    );
    const expiresAt = Math.max(now + MINUTE_MS, params.deadlineMs + MINUTE_MS);
    this.consumedClaimNonces.set(key, expiresAt);
    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        this.consumedClaimNonces.delete(key);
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
    this.requestsByIp.reset();
    this.dripByUser.reset();
    this.dripByInviter.reset();
    this.createByIp.reset();
    this.createAppWide.reset();
    this.acceptInviteByIp.reset();
    this.acceptInviteAppWide.reset();
    this.drippedInvites.clear();
    this.consumedClaimNonces.clear();
    this.budgetEntries.length = 0;
  }
}

let defaultStore: RelayLimitStore | null = null;
let defaultStoreSignature: string | null = null;

function configSignature(config: RelayLimitConfig): string {
  return [
    config.requestsPerIpPerMinute,
    config.dripPerUserDaily,
    config.createPerIpDaily,
    config.createAppCapacity,
    config.createAppWindowMs,
    config.inviterDailyCap,
    config.acceptInvitePerIpDaily,
    config.acceptInviteAppCapacity,
    config.acceptInviteAppWindowMs,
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
