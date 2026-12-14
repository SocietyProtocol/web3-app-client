import type { AaAnswer } from "./traffic";

/**
 * Reusable refusal payloads for sponsorship / relayer endpoint fault
 * injection (`AaTraffic.answer(...)`). Kept decoupled so the upcoming
 * `/api/relay` sponsorship route can retarget them directly.
 */

/** Rate-limit error code used by sponsorship endpoints. */
export const RATE_LIMITED = -32005;

/** Refusals that make a sponsored write unavailable before signing. */
export const REFUSALS = {
  /** Global spending budget is exhausted. */
  policyExhausted: {
    status: 429,
    error: {
      code: -32000,
      message: "Sponsorship spending limit reached",
    },
  },
  /** Per-user allowance reached for this sender. */
  perUserLimit: {
    status: 429,
    error: {
      code: -32000,
      message: "Per-user sponsorship limit reached for this sender",
    },
  },
  /** Visitor IP rate limit. */
  visitorRateLimit: {
    status: 429,
    error: { code: RATE_LIMITED, message: "Too many requests" },
  },
  /** Per-sender rate limit. */
  senderRateLimit: {
    status: 429,
    error: { code: RATE_LIMITED, message: "Too many sponsorship requests" },
  },
  /** Daily sponsored profile update limit. */
  dailyProfileUpdateLimit: {
    status: 429,
    error: { code: RATE_LIMITED, message: "Daily sponsored profile update limit reached" },
  },
  /** Daily sponsored profile creation limit per visitor IP. */
  dailyProfileCreateLimit: {
    status: 429,
    error: { code: RATE_LIMITED, message: "Daily sponsored profile limit reached" },
  },
  /** App-wide sponsored profile creation interval limit. */
  appProfileCreateLimit: {
    status: 429,
    error: { code: RATE_LIMITED, message: "Sponsored profile limit reached, try again in a few minutes" },
  },
  /** Sponsorship disabled / not configured on the server. */
  notConfigured: {
    status: 503,
    error: { code: -32603, message: "Sponsorship is not configured" },
  },
  /** A gateway in front of the app (Cloudflare) rate-limits the visitor: not JSON at all. */
  gatewayRateLimit: {
    status: 429,
    body: "error code: 1015",
  },
} as const satisfies Record<string, AaAnswer>;
