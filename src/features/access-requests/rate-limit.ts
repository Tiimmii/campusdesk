import "server-only";

import type { RequestAccessInput } from "@/features/access-requests/schemas";

type RateLimitRecord = {
  count: number;
  resetAt: number;
};

type RateLimitResult =
  | { ok: true; sourceMetadata: Record<string, unknown> }
  | { ok: false; message: string; sourceMetadata: Record<string, unknown> };

const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 3;
const GENERIC_LIMIT_MESSAGE =
  "We could not accept this request right now. Please try again later.";

const requestCounts = new Map<string, RateLimitRecord>();

function keyFor(ipAddress: string | null, email: string) {
  return `${ipAddress ?? "unknown"}:${email.toLowerCase()}`;
}

export function checkRequestAccessRateLimit(input: {
  ipAddress: string | null;
  payload: Pick<RequestAccessInput, "email" | "website">;
  now?: number;
}): RateLimitResult {
  const now = input.now ?? Date.now();
  const honeypotFilled = Boolean(input.payload.website);

  if (honeypotFilled) {
    return {
      ok: false,
      message: GENERIC_LIMIT_MESSAGE,
      sourceMetadata: {
        rate_guard: "honeypot",
        honeypot: true,
      },
    };
  }

  const key = keyFor(input.ipAddress, input.payload.email);
  const current = requestCounts.get(key);

  if (!current || current.resetAt <= now) {
    requestCounts.set(key, {
      count: 1,
      resetAt: now + WINDOW_MS,
    });

    return {
      ok: true,
      sourceMetadata: {
        rate_guard: "allowed",
        honeypot: false,
      },
    };
  }

  if (current.count >= MAX_REQUESTS_PER_WINDOW) {
    return {
      ok: false,
      message: GENERIC_LIMIT_MESSAGE,
      sourceMetadata: {
        rate_guard: "limited",
        honeypot: false,
      },
    };
  }

  current.count += 1;
  requestCounts.set(key, current);

  return {
    ok: true,
    sourceMetadata: {
      rate_guard: "allowed",
      honeypot: false,
    },
  };
}
