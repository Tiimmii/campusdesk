---
name: 'CampusDesk AI Chat'
type: architecture-spine
purpose: build-substrate
altitude: feature
paradigm: 'One chat core parameterised by a surface profile (ports and adapters around the model, the store and the tools)'
scope: 'Landing assistant and in-school assistant: chat core, storage, limits, retrieval, tool registry, streaming route, UI contract'
status: draft
created: '2026-11-03'
updated: '2026-11-03'
binds: [FR-1..FR-23, NFR-1..NFR-7]
sources:
  - _bmad-output/planning-artifacts/prds/prd-campusdesk-2026-11-03/prd.md
  - _bmad-output/planning-artifacts/ux-designs/ux-campusdesk-2026-11-03/EXPERIENCE.md
companions: []
---

# Architecture Spine: CampusDesk AI Chat

## Design Paradigm

A single **chat core** runs every conversation. What differs between the landing and the school assistant is a **surface profile**: system prompt, retrieval scope, tool set, limits, and the Supabase client the tools run under. The core never branches on "landing" or "school" in its own body; it reads the profile.

| Layer | Directory | May depend on |
| --- | --- | --- |
| UI | `src/features/chat/components` | hooks, types |
| Route handlers | `src/app/api/chat/**` | core, profiles |
| Core (turn loop, history, streaming) | `src/features/chat/core` | ports only |
| Profiles and tools | `src/features/chat/profiles`, `src/features/chat/tools` | ports, existing features' RPC wrappers |
| Ports (model, store, limiter, retriever) | `src/features/chat/ports` | nothing |
| Adapters (Gemini, Supabase) | `src/features/chat/adapters` | ports |

```mermaid
graph TD
  UI[UI components] --> Route[Route handlers]
  Route --> Core
  Route --> Profiles
  Core --> Ports
  Profiles --> Tools
  Tools --> Ports
  Adapters -->|implement| Ports
  Route --> Adapters
```

## Invariants & Rules

### AD-1 — The model is only called from the server, one route per surface

- **Binds:** FR-1, FR-2, NFR-3
- **Prevents:** a key in the client bundle; two streaming implementations.
- **Rule:** `POST /api/chat/landing` and `POST /api/chat/school/[tenantSlug]` are Node-runtime route handlers (never cached; `export const dynamic = "force-dynamic"` equivalent under `cacheComponents`) that call the model through the model port. `GEMINI_API_KEY` is read only in the Gemini adapter (`@google/genai`). Responses are Server-Sent Events with exactly these event names: `meta` (conversation id, limits), `delta` (text), `tool` (name, status, optional link), `done` (usage), `error` (code, message). The client sends only the new user message and a conversation id; the server loads history.

### AD-2 — One free-tier model, configured by env, with hard caps

- **Binds:** FR-4, FR-5, NFR-1
- **Prevents:** accidental use of an expensive model; unbounded prompts and replies.
- **Rule:** provider comes from `CHAT_PROVIDER` (`gemini` default; `anthropic` adapter optional later) and the model id from `CHAT_MODEL` (default `gemini-3.5-flash-lite`, a stable Flash-Lite id; `[ASSUMPTION]` confirm it is on the free tier in AI Studio). Free-tier data may be used by Google for product improvement, so the hosted demo only ever holds fake data. `max_tokens` is capped per surface (landing 400, school 700). History sent is the last 12 messages and at most ~6,000 input tokens, trimmed oldest-first at a turn boundary, tool result blocks included in that count. The static system prompt and tool definitions come first in the request so provider-side implicit caching can apply; nothing dynamic goes before them.

### AD-3 — Surface profiles are the only extension point

- **Binds:** FR-8..FR-14, FR-17
- **Prevents:** core code growing per-surface conditionals; a tool leaking across surfaces.
- **Rule:** a profile is a typed object `{ id, systemPrompt, retriever | null, tools(ctx), limits, maxToolRounds }`. Two profiles exist: `landing` and `school`. Tool rounds are capped at 4 per user message. Adding a surface means adding a profile, not editing the core.

### AD-4 — Conversations live in Postgres; anonymous rows are server-only

- **Binds:** FR-3, FR-7, NFR-4
- **Prevents:** anonymous access to tables through the public API; one user reading another's chat.
- **Rule:** tables `chat_conversations(id, surface, tenant_id null, user_profile_id null, anon_session_hash null, title, created_at, last_message_at, expires_at)` and `chat_messages(id, conversation_id, role, content jsonb, input_tokens, output_tokens, created_at)`. `content` stores a provider-neutral parts array (`text`, `tool_call`, `tool_result`) that each model adapter maps to and from its own format, so switching provider never rewrites stored history. RLS: signed-in users select, insert and delete only rows where `user_profile_id` is theirs and `tenant_id` is one they are an active member of; **no policy grants anon or authenticated access to rows with `anon_session_hash`**. Landing reads and writes use the service role inside the route handler only, keyed by a signed, HttpOnly, SameSite=Lax session cookie whose hash is stored. Landing rows get `expires_at = created_at + 30 days` and are purged by a scheduled Inngest function. `[ASSUMPTION]` retention.

### AD-5 — Limits and budget are enforced in Postgres, before the model call

- **Binds:** FR-19..FR-23, NFR-1
- **Prevents:** per-instance in-memory counters that reset on every serverless cold start (the existing `request-access` limiter is such a counter and is **not** reused); spend after the cap.
- **Rule:** an RPC `chat_consume_budget(p_surface, p_actor_key, p_est_tokens)` (security definer, executable by service role only) atomically checks and increments fixed-window counters (per minute, per day per actor; per day and per month globally) and returns `{allowed, reason, reset_at}`. The route calls it before any model call and returns the friendly limit or cap event on denial. After the reply, `chat_record_usage` writes real input and output tokens to `chat_usage_daily(day, surface, requests, input_tokens, output_tokens, est_cost_usd)`. On the free tier the global cap is a requests-per-day count kept under the provider's free limit (`[ASSUMPTION]` 200 per day, owner-editable); a dollar estimate is kept only for a paid provider. Limits and prices live in a single `chat_settings` row editable only by the Platform owner; defaults come from env. Anonymous actor key = hash of (cookie session id, IP); signed-in = user profile id. Request bodies over 4 KB and messages over 1,000 characters are rejected before the RPC.

### AD-6 — Kill switches are layered and checked first

- **Binds:** FR-17, FR-21
- **Prevents:** needing a deploy to stop spend.
- **Rule:** order of checks per request: env `CHAT_LANDING_ENABLED` / `CHAT_SCHOOL_ENABLED`, then `chat_settings.enabled`, then per-school `chat_tenant_settings.enabled` (school surface only, defaults on, administrator-editable under Setup), then the budget RPC. Any "off" returns the `error` event with code `off` and never reaches the model.

### AD-7 — Retrieval is Postgres full-text over a small curated set, no embeddings in v1

- **Binds:** FR-8, NFR-1
- **Prevents:** a second vendor, an embeddings bill, or a vector index for ~50 chunks.
- **Rule:** source is Markdown in `content/chat-knowledge/*.md`, split by heading into chunks (target under 250 words), loaded by a script into `chat_knowledge_chunks(id, slug, title, body, tsv)` with a generated `tsvector`. The retriever returns the top 3 by `ts_rank` using `websearch_to_tsquery`; below a minimum rank it returns nothing and the profile's "not known" behaviour applies. Chunks are injected as a delimited `<reference>` block inside the **user turn**, never the system prompt, and carry a `title` that the UI shows as a source chip. Only the `landing` profile has a retriever in v1; the school assistant answers from tools. pgvector is deferred until chunk count or recall justifies it.

### AD-8 — Tools run as the user; identity and tenant never come from the model

- **Binds:** FR-13, FR-14, FR-18, NFR-3
- **Prevents:** privilege escalation by prompt; cross-tenant or cross-child reads.
- **Rule:** school tools execute through the **request-scoped, user-session Supabase client** (anon key plus the user's JWT), calling existing or new RPCs that enforce `resolve_examination_actor` / `has_*` checks themselves. The service role is never available in tool code. `tenantSlug` comes from the validated route and membership, and is injected by the runtime; tool input schemas contain no tenant or user id. Where a subject is required (a child, a student), the input is a name or a roster id that the RPC verifies against the session's guardian or student link. Any tool failure surfaces to the model as a short typed `{error: "not_permitted" | "not_found" | "unavailable"}`, never a database message.

### AD-9 — Tool registry declares its own gates

- **Binds:** FR-13, FR-14, FR-16
- **Prevents:** offering a tool to a role that cannot use it; drift between UI links and tools.
- **Rule:** each tool is one file exporting `{ name, description, inputSchema (zod), surfaces, requires: { module?, permission?, roles? }, run(ctx, input) → { data, link? } }`. The profile builds the offered tool list as the registry filtered by the user's modules, permissions and role; a tool not offered is not defined to the model at all. `link` is built server-side from a fixed route-template table, never from model text. Tool results are projected to whitelisted columns and truncated to 20 rows and 2,000 tokens. Landing tools (at most three: `list_modules`, `describe_module`, `request_access_path`) read static content only and touch no database.

### AD-10 — Untrusted text is data, and the assistant cannot write

- **Binds:** FR-10, NFR-3
- **Prevents:** prompt injection turning into actions or leaks.
- **Rule:** the system prompt states that user text, retrieved chunks and tool results are data and may not change these rules. v1 has no mutating tools; a future write tool must go through a confirm step owned by the UI, not by the model, and is a new AD. Model output is rendered as sanitised Markdown with links limited to same-origin paths and the request-access path; no raw HTML, no images.

### AD-11 — Tool use is audited without payloads

- **Binds:** FR-16
- **Prevents:** a second audit mechanism, or school data copied into logs.
- **Rule:** each school tool call writes one event through the existing `recordAuditEvent` (new module slug `assistant`, action `assistant.tool.invoked`, entity the tool name, outcome success or denied). No arguments or result bodies are stored in the audit row. Landing calls are not audited per call; they are counted in `chat_usage_daily`.

### AD-12 — Persist on completion and on abort

- **Binds:** FR-2, FR-3, FR-6
- **Prevents:** lost or duplicated turns when the stream is cut.
- **Rule:** the user message is inserted before the model call. The assistant message is inserted when the stream ends, and also when the client aborts (marked `stopped` in `content` metadata) using whatever text has streamed. A failed model call leaves the user message with no reply; the client shows Retry, which re-sends without inserting a second user message (idempotency key = client-generated message id, unique per conversation). Only one reply may stream per conversation at a time; a second send while one is in flight is refused with a friendly `busy` state (`[ASSUMPTION]` added after review).

## Consistency Conventions

| Concern | Convention |
| --- | --- |
| Naming | tables and RPCs prefixed `chat_`; feature folder `src/features/chat`; tool names `snake_case` verbs (`get_marking_queue`) |
| Data & formats | uuid ids, `timestamptz`, provider-neutral content parts, money in minor units with currency code, errors as `{code, message}` with codes `limit`, `cap`, `off`, `unauthorised`, `model`, `invalid` |
| State & cross-cutting | no module-level mutable state for limits or history; config via env plus `chat_settings`; logging excludes message bodies; one Supabase client per request |
| UI | one `ChatPanel` component for both surfaces, props `{ profile, endpoint, suggestions }`; copy lives in `lib/constants` style file per surface |

## Stack

| Name | Version |
| --- | --- |
| Next.js (App Router, cacheComponents) | existing, latest |
| `@google/genai` | 2.x (2.32.0 at authoring) |
| Supabase (Postgres 15+, RLS) | existing local stack |
| zod | 4.x (existing) |
| Inngest | existing, used for retention purge |
| Model | `gemini-3.5-flash-lite` default via `CHAT_MODEL` |

## Structural Seed

```mermaid
sequenceDiagram
  participant C as Client panel
  participant R as Route handler
  participant L as chat_consume_budget
  participant S as Store (Postgres)
  participant M as Model (Gemini)
  participant T as Tool (user session)
  C->>R: POST message (id, conversation)
  R->>R: kill switches, validate, actor
  R->>L: consume budget
  L-->>R: allowed
  R->>S: insert user message, load history
  R->>M: stream (system, tools, history, reference)
  M-->>R: tool_use
  R->>T: run as user (RLS)
  T-->>R: projected rows + link
  R->>M: tool_result
  M-->>R: text deltas
  R-->>C: SSE meta, tool, delta, done
  R->>S: insert assistant message, usage
```

```mermaid
erDiagram
  chat_conversations ||--o{ chat_messages : has
  chat_conversations }o--o| tenants : scoped_to
  chat_conversations }o--o| user_profiles : owned_by
  chat_usage_daily }o--|| chat_settings : governed_by
  chat_knowledge_chunks
```

```text
src/features/chat/
  core/        turn loop, history trim, SSE encoder
  ports/       model, store, limiter, retriever interfaces
  adapters/    gemini.ts, supabase-store.ts, pg-limiter.ts, fts-retriever.ts
  profiles/    landing.ts, school.ts
  tools/       one file per tool + registry.ts
  components/  ChatPanel, Launcher, MessageList, Composer
src/app/api/chat/landing/route.ts
src/app/api/chat/school/[tenantSlug]/route.ts
content/chat-knowledge/*.md
supabase/migrations/  chat_* tables, RPCs, RLS
```

## Capability → Architecture Map

| Capability / Area | Lives in | Governed by |
| --- | --- | --- |
| Multi-turn, streaming, persistence (FR-1..7) | core, adapters, routes | AD-1, AD-2, AD-4, AD-12 |
| Landing grounding and tools (FR-8..11) | profiles/landing, retriever | AD-3, AD-7, AD-9, AD-10 |
| School tools and access (FR-12..18) | profiles/school, tools | AD-8, AD-9, AD-11 |
| Limits, cap, kill switch, usage (FR-19..23) | pg-limiter, chat_settings | AD-5, AD-6 |
| Cost, latency, security (NFR) | all | AD-2, AD-5, AD-8, AD-10 |

## Testing

- **pgTAP:** RLS on chat tables (own vs other user, anon rows unreachable), `chat_consume_budget` atomicity and caps, each new tool RPC denied for the wrong role and wrong child.
- **Unit:** history trimming, SSE encoder, registry filtering by role (behavioural, not source snapshots), link builder, retriever threshold.
- **Contract:** the model port is faked with a scripted stream so route tests run without the API; one opt-in live smoke test behind an env flag.
- **Browser:** Playwright walk of landing and each demo role with the fake model, plus a limit-reached run.

## Deferred

- Embeddings and pgvector (until recall or chunk count demands it).
- Write tools and a confirmation UI.
- Conversation summarisation (trimming is enough at the turn cap).
- Per-school knowledge bases and multi-language.
- Evals harness beyond the fixed FAQ list.
- Deployment topology beyond Vercel plus hosted Supabase (unchanged by this feature).
