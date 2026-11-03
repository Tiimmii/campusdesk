import { hashKey } from "../core/hash.ts";
import { bodyTooLarge } from "../core/guards.ts";
import { sseStream } from "../core/sse.ts";
import { runTurn } from "../core/turn.ts";
import { createLandingProfile } from "../profiles/landing.ts";
import { createLandingTools } from "../tools/landing-tools.ts";
import type { LandingSessionStore } from "../adapters/landing-session.ts";
import type {
  LimiterPort,
  ModelPort,
  RetrievedChunk,
  StorePort,
} from "../ports/types.ts";
import { errorStream, parseChatBody, sseHeaders } from "./shared.ts";
import {
  landingSetCookie,
  newLandingSession,
  readLandingSession,
} from "./landing-session-cookie.ts";

export interface LandingDeps {
  model: () => ModelPort;
  store: StorePort;
  limiter: LimiterPort;
  session: LandingSessionStore;
  retrieve: (query: string) => Promise<RetrievedChunk[]>;
  secret: string;
  env: Record<string, string | undefined>;
  secureCookie: boolean;
  now?: () => number;
}

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function clientIp(request: Request) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

function identify(request: Request, deps: LandingDeps) {
  const existing = readLandingSession(
    request.headers.get("cookie"),
    deps.secret,
  );
  if (existing) return { id: existing, setCookie: undefined };
  const fresh = newLandingSession(deps.secret);
  return {
    id: fresh.id,
    setCookie: landingSetCookie(fresh.value, deps.secureCookie),
  };
}

// POST: one visitor message in, an SSE reply out. Every failure is also an
// SSE `error` event so the client has a single path to handle.
export async function handleLandingPost(
  request: Request,
  deps: LandingDeps,
): Promise<Response> {
  const raw = await request.text();
  if (bodyTooLarge(raw)) return errorStream("invalid");

  const body = parseChatBody(raw);
  if (!body) return errorStream("invalid");
  const session = identify(request, deps);

  let model: ModelPort;
  try {
    model = deps.model();
  } catch {
    // No key configured: the assistant is simply unavailable, never a 500.
    return errorStream("off", session.setCookie);
  }

  const now = (deps.now ?? Date.now)();
  const events = runTurn(
    {
      profile: createLandingProfile(deps.retrieve),
      owner: {
        surface: "landing",
        anonSessionHash: hashKey("session", session.id),
      },
      // Keyed on the network address, not the cookie: a script that drops its
      // cookie on every request must not get a fresh allowance each time.
      actor: { key: hashKey("anon", clientIp(request)), kind: "anon" },
      conversationId: body.conversationId,
      clientMessageId: body.clientMessageId,
      text: body.message,
      expiresAt: new Date(now + RETENTION_MS).toISOString(),
      env: deps.env,
    },
    {
      model,
      store: deps.store,
      limiter: deps.limiter,
      tools: createLandingTools(),
      signal: request.signal,
    },
  );

  return new Response(sseStream(events), {
    status: 200,
    headers: sseHeaders(session.setCookie),
  });
}

// GET: the visitor's current conversation, so a reload keeps the chat (FR-3).
export async function handleLandingGet(
  request: Request,
  deps: LandingDeps,
): Promise<Response> {
  const id = readLandingSession(request.headers.get("cookie"), deps.secret);
  const found = id ? await deps.session.latest(hashKey("session", id)) : null;
  return Response.json(found ?? { conversationId: null, messages: [] }, {
    headers: { "Cache-Control": "no-store" },
  });
}

// DELETE: clear this visitor's chat (FR-7).
export async function handleLandingDelete(
  request: Request,
  deps: LandingDeps,
): Promise<Response> {
  const id = readLandingSession(request.headers.get("cookie"), deps.secret);
  if (id) await deps.session.clear(hashKey("session", id));
  return Response.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store" } },
  );
}
