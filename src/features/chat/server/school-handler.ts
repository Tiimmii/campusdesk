import { bodyTooLarge } from "../core/guards.ts";
import { sseStream } from "../core/sse.ts";
import { runTurn } from "../core/turn.ts";
import { createSchoolProfile } from "../profiles/school.ts";
import {
  createSchoolTools,
  schoolSuggestions,
  type SchoolToolContext,
  type SchoolToolData,
  type ToolAuditEvent,
} from "../tools/school-tools.ts";
import { errorStream, parseChatBody, sseHeaders } from "./shared.ts";
import type { SchoolSessionStore } from "../adapters/school-session.ts";
import type { LimiterPort, ModelPort, StorePort } from "../ports/types.ts";

export interface SchoolIdentity {
  tenantId: string;
  tenantSlug: string;
  schoolName: string | null;
  profileId: string;
  role: string | null;
  permissions: string[];
  modules: string[];
  // False when the school (or the environment) has switched the assistant off.
  assistantEnabled?: boolean;
}

export interface SchoolDeps {
  // Resolves who is asking from the session. Null means not a member of this
  // school (including a Platform-only user): nothing is read or spent.
  identify: (tenantSlug: string) => Promise<SchoolIdentity | null>;
  model: () => ModelPort;
  store: (identity: SchoolIdentity) => StorePort;
  limiter: LimiterPort;
  session: (identity: SchoolIdentity) => SchoolSessionStore;
  toolData: (identity: SchoolIdentity) => SchoolToolData;
  audit: (
    identity: SchoolIdentity,
    event: ToolAuditEvent,
  ) => void | Promise<void>;
  env: Record<string, string | undefined>;
}

function toolContext(
  identity: SchoolIdentity,
  deps: SchoolDeps,
): SchoolToolContext {
  return {
    tenantSlug: identity.tenantSlug,
    role: identity.role,
    permissions: identity.permissions,
    modules: identity.modules,
    data: deps.toolData(identity),
  };
}

export async function handleSchoolPost(
  request: Request,
  tenantSlug: string,
  deps: SchoolDeps,
): Promise<Response> {
  const identity = await deps.identify(tenantSlug);
  if (!identity) return errorStream("unauthorised");
  if (identity.assistantEnabled === false) return errorStream("off");

  const raw = await request.text();
  if (bodyTooLarge(raw)) return errorStream("invalid");
  const body = parseChatBody(raw);
  if (!body) return errorStream("invalid");

  let model: ModelPort;
  try {
    model = deps.model();
  } catch {
    return errorStream("off");
  }

  const events = runTurn(
    {
      profile: createSchoolProfile({
        schoolName: identity.schoolName,
        role: identity.role,
      }),
      owner: {
        surface: "school",
        tenantId: identity.tenantId,
        userProfileId: identity.profileId,
      },
      actor: { key: identity.profileId, kind: "user" },
      conversationId: body.conversationId,
      clientMessageId: body.clientMessageId,
      text: body.message,
      env: deps.env,
    },
    {
      model,
      store: deps.store(identity),
      limiter: deps.limiter,
      tools: createSchoolTools(toolContext(identity, deps), (event) =>
        deps.audit(identity, event),
      ),
      signal: request.signal,
    },
  );
  return new Response(sseStream(events), {
    status: 200,
    headers: sseHeaders(),
  });
}

// GET: the conversation to show (latest, or ?conversationId), the recent list
// for the menu, and suggestions drawn from the tools this user is offered.
export async function handleSchoolGet(
  request: Request,
  tenantSlug: string,
  deps: SchoolDeps,
): Promise<Response> {
  const identity = await deps.identify(tenantSlug);
  if (!identity)
    return Response.json({ error: "unauthorised" }, { status: 401 });
  const session = deps.session(identity);
  const recent = await session.recent();
  const params = new URL(request.url).searchParams;
  // ?recent=1 refreshes only the menu, after each turn, without reloading
  // the conversation.
  if (params.get("recent") === "1") {
    return Response.json(
      { recent },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  const requested = params.get("conversationId");
  const wanted = requested ?? recent[0]?.id ?? null;
  const loaded = wanted ? await session.load(wanted) : null;
  return Response.json(
    {
      conversationId: loaded?.conversationId ?? null,
      messages: loaded?.messages ?? [],
      recent,
      suggestions: schoolSuggestions(toolContext(identity, deps)),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function handleSchoolDelete(
  request: Request,
  tenantSlug: string,
  deps: SchoolDeps,
): Promise<Response> {
  const identity = await deps.identify(tenantSlug);
  if (!identity)
    return Response.json({ error: "unauthorised" }, { status: 401 });
  const id = new URL(request.url).searchParams.get("conversationId");
  if (id) await deps.session(identity).remove(id);
  return Response.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store" } },
  );
}
