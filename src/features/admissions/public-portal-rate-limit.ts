import "server-only";

// Mirrors src/features/access-requests/rate-limit.ts's exact mechanism and
// constants - same known limitation applies: this is in-process memory, so
// it resets on server restart and is not shared across serverless instances.
// That is an accepted, already-precedented tradeoff in this codebase (the
// architecture doc leaves the exact rate-limiting mechanism open to
// implementation), not a new gap introduced here.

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
  "We could not accept this application right now. Please try again later.";

const submissionCounts = new Map<string, RateLimitRecord>();

// Keyed by tenant + IP + email - unlike request-access (platform-level, one
// global namespace), this endpoint is tenant-scoped, so the same applicant
// emailing two different schools must not share a rate-limit bucket.
function keyFor(tenantId: string, ipAddress: string | null, email: string) {
  return `${tenantId}:${ipAddress ?? "unknown"}:${email.toLowerCase()}`;
}

export function checkPublicAdmissionsRateLimit(input: {
  tenantId: string;
  ipAddress: string | null;
  email: string;
  honeypotValue: string;
  now?: number;
}): RateLimitResult {
  const now = input.now ?? Date.now();
  const honeypotFilled = Boolean(input.honeypotValue);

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

  const key = keyFor(input.tenantId, input.ipAddress, input.email);
  const current = submissionCounts.get(key);

  if (!current || current.resetAt <= now) {
    submissionCounts.set(key, {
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
  submissionCounts.set(key, current);

  return {
    ok: true,
    sourceMetadata: {
      rate_guard: "allowed",
      honeypot: false,
    },
  };
}
