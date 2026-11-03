---
status: draft
stepsCompleted: [1, 2, 3, 4]
inputDocuments:
  - _bmad-output/planning-artifacts/prds/prd-campusdesk-2026-11-03/prd.md
  - _bmad-output/planning-artifacts/architecture/architecture-campusdesk-2026-11-03/ARCHITECTURE-SPINE.md
  - _bmad-output/planning-artifacts/ux-designs/ux-campusdesk-2026-11-03/DESIGN.md
  - _bmad-output/planning-artifacts/ux-designs/ux-campusdesk-2026-11-03/EXPERIENCE.md
note: Written unattended; the interactive menus of the workflow were not used. Owner to review before sprint planning.
---

# CampusDesk AI Chat - Epic Breakdown

## Overview

Epics and stories for the landing assistant and the in-school assistant, derived from the PRD (FR-1..FR-23, NFR-1..NFR-7), the architecture spine (AD-1..AD-12) and the UX spines. Stories are ordered so each epic leaves the app working. Everything in v1 is read-only.

## Requirements Inventory

### Functional Requirements

FR-1 multi-turn with replayed history · FR-2 streaming with Stop · FR-3 persistence and reopen · FR-4 history cap · FR-5 reply cap · FR-6 friendly failures, text preserved · FR-7 clear chat, 30-day anon expiry · FR-8 grounded landing answers · FR-9 up to 3 public tools · FR-10 on-topic · FR-11 AI notice · FR-12 school assistant only for signed-in members · FR-13 tools = catalogue ∩ role/permission · FR-14 tools run as the user, ~6 to 10 read-only tools · FR-15 links and honest "unavailable" · FR-16 tool calls audited · FR-17 school can turn it off · FR-18 no cross-student data · FR-19 per-actor limits · FR-20 global budget cap · FR-21 instant disable · FR-22 usage recorded and viewable · FR-23 anonymous abuse guards.

### NonFunctional Requirements

NFR-1 cost (small model, caching, under 5 USD/mo) · NFR-2 first token under 2 s · NFR-3 security · NFR-4 privacy · NFR-5 accessibility · NFR-6 quality and tests · NFR-7 resilience.

### Additional Requirements

AD-1 server-only SSE route per surface · AD-2 env model and hard caps · AD-3 surface profiles · AD-4 Postgres storage, anon rows server-only · AD-5 Postgres budget RPC before the model call · AD-6 layered kill switches · AD-7 full-text RAG over repo Markdown · AD-8 tools on user-session client · AD-9 self-gating tool registry · AD-10 untrusted text is data, no writes · AD-11 audit without payloads · AD-12 persist on completion and abort.

### UX Design Requirements

Launcher and panel per DESIGN.md (400px floating on landing, 420px sheet in app, full-screen on phone); state table per EXPERIENCE.md (empty, sending, streaming, tool running, denied, stopped, error, rate limited, cap or off, offline, low quota); role suggestions; `role="log"` announcements; reduced motion; no sparkle iconography.

### FR Coverage Map

| FR / NFR | Epic |
| --- | --- |
| FR-1..7, FR-19..21, FR-23, NFR-1, NFR-3, NFR-4 | 1 |
| FR-8..11 | 2 |
| FR-12..16, FR-18 | 3 |
| FR-17, FR-22, more of FR-14 | 4 |
| NFR-2, NFR-5, NFR-6, NFR-7 | 5 (and acceptance in every epic) |

## Epic List

1. **Chat foundation**: model port, storage, limits, streaming route, headless test harness.
2. **Landing assistant**: knowledge base, public tools, widget.
3. **School assistant**: panel, tool registry, the first tools.
4. **Roles, controls and usage**: remaining role tools, per-school toggle, owner usage and kill switch.
5. **Hardening and demo**: tests, accessibility, seed and README.

## Epic 1: Chat foundation

A working, safe, capped chat pipeline that any surface can plug into, verified without calling the real API.

### Story 1.1: Chat tables and policies

As the platform owner,
I want conversations, messages, usage, settings and knowledge tables with row-level security,
So that chat data is stored safely before any UI exists.

**Acceptance Criteria:**

**Given** the migration is applied
**When** a signed-in member reads `chat_conversations`
**Then** only their own rows in schools they belong to are returned
**And** rows with an anonymous session hash are unreachable to anon and authenticated roles (AD-4)
**And** pgTAP covers own, other-user, other-tenant and anon cases.

### Story 1.2: Budget and usage RPCs

As the platform owner,
I want an atomic limit and budget check that runs before every model call,
So that spend cannot exceed the cap even under concurrent requests.

**Acceptance Criteria:**

**Given** per-minute, per-day actor limits and daily and monthly global caps in `chat_settings`
**When** `chat_consume_budget` is called concurrently past a limit
**Then** exactly the allowed number succeed and the rest return `limit` or `cap` with `reset_at`
**And** the function is executable by the service role only
**And** `chat_record_usage` accumulates real input and output tokens per day and surface (AD-5).

### Story 1.3: Model port and Gemini adapter

As a developer,
I want the model behind a port with a scripted fake,
So that all routes can be tested without API spend.

**Acceptance Criteria:**

**Given** `CHAT_PROVIDER`, `CHAT_MODEL` and `GEMINI_API_KEY` env vars
**When** the adapter streams a request
**Then** it emits text deltas, tool_use blocks and final usage, with the static system prompt and tool definitions placed first (AD-2)
**And** the key is read only inside the adapter, and `.env.example` lists both variables
**And** a scripted fake implements the same port for tests.

### Story 1.4: Turn loop, history trimming and SSE encoder

As a visitor or user,
I want my conversation to keep its context and stream back,
So that follow-up questions work.

**Acceptance Criteria:**

**Given** a stored conversation of more than 12 messages
**When** a turn runs
**Then** at most 12 messages and about 6,000 input tokens are sent, trimmed oldest-first on turn boundaries
**And** the loop stops after 4 tool rounds and caps `max_tokens` per profile
**And** the SSE events are exactly `meta`, `delta`, `tool`, `done`, `error` (AD-1, AD-3).

### Story 1.5: Persistence, abort and retry

As a user,
I want a stopped or failed reply to be handled gracefully,
So that I never lose my message or get duplicates.

**Acceptance Criteria:**

**Given** the user message is saved before the model call
**When** the client aborts mid-stream
**Then** the partial reply is saved and marked stopped
**And** a retry with the same client message id does not insert a second user message (AD-12)
**And** a model failure returns an `error` event and leaves the message recoverable (FR-6).

### Story 1.6: Kill switches and request guards

As the platform owner,
I want to disable either assistant instantly and reject oversize input,
So that I can stop cost or abuse without a code change.

**Acceptance Criteria:**

**Given** `CHAT_LANDING_ENABLED=false` or `chat_settings.enabled=false`
**When** a request arrives
**Then** the route returns `off` without calling the model (AD-6)
**And** bodies over 4 KB and messages over 1,000 characters are rejected before the budget RPC (FR-23).

## Epic 2: Landing assistant

An anonymous visitor can ask about CampusDesk and is steered to request access.

### Story 2.1: Knowledge base and full-text retriever

As a visitor,
I want answers grounded in real product content,
So that the bot does not make things up.

**Acceptance Criteria:**

**Given** Markdown in `content/chat-knowledge/` covering admissions, exams, fees, attendance, messaging, roles, request-access and the demo
**When** the load script runs
**Then** chunks of under 250 words are stored with a `tsvector`
**And** a query returns up to 3 chunks above a minimum rank, or none (AD-7)
**And** the content states only facts that exist in the product; no invented metrics, customers or prices.

### Story 2.2: Landing profile and public tools

As a visitor,
I want clear, on-topic answers and a path to get started,
So that I can decide whether CampusDesk fits.

**Acceptance Criteria:**

**Given** the landing profile
**When** a question is asked
**Then** retrieved chunks are injected as a delimited reference in the user turn, with the chunk titles returned as sources (AD-7, FR-8)
**And** only `list_modules`, `describe_module` and `request_access_path` are offered and none touch the database (FR-9, AD-9)
**And** off-topic requests get a brief decline and "I don't have that" points to request-access (FR-10).

### Story 2.3: Landing route with anonymous session

As a visitor,
I want one continuous conversation per browser session,
So that reloading does not reset my chat.

**Acceptance Criteria:**

**Given** a first visit
**When** the first message is sent
**Then** a signed HttpOnly SameSite=Lax cookie is set and only its hash is stored (AD-4)
**And** the actor key for limits is hash(cookie, IP) (AD-5)
**And** an Inngest job purges conversations past `expires_at` (FR-7).

### Story 2.4: Launcher and panel on the landing page

As a visitor,
I want a small launcher that opens a chat panel,
So that I can ask without leaving the page.

**Acceptance Criteria:**

**Given** the landing page at 1280x800
**When** the page loads
**Then** the launcher appears after the hero settles and never covers the primary action
**And** the panel streams answers, shows source chips, suggested prompts, the AI disclosure and a Clear chat control (FR-2, FR-7, FR-11)
**And** it follows DESIGN.md and EXPERIENCE.md, including full-screen on a 390px phone and reduced-motion behaviour.

### Story 2.5: Landing limit, cap and error states

As a visitor,
I want clear messages when I hit a limit,
So that I know what to do next.

**Acceptance Criteria:**

**Given** the daily limit, global cap, off or an error
**When** the state occurs
**Then** the copy from EXPERIENCE.md shows, the conversation stays readable, the composer is disabled where required and the request-access link remains (FR-6, FR-19, FR-20).

## Epic 3: School assistant

A signed-in user can open the assistant and get answers drawn only from what their role can see.

### Story 3.1: School profile and route

As a school user,
I want the assistant to know which school I am in and who I am,
So that answers are about my school only.

**Acceptance Criteria:**

**Given** `POST /api/chat/school/[tenantSlug]`
**When** called by a non-member, a Platform-only user or without a session
**Then** it returns `unauthorised` without calling the model (FR-12)
**And** tenant and user come from the session and membership, never from the request body (AD-8).

### Story 3.2: Tool registry with self-gating

As a developer,
I want tools to declare their module, permission and role gates,
So that a user is only ever offered tools they can use.

**Acceptance Criteria:**

**Given** the registry and a user context
**When** the profile builds the tool list
**Then** tools the user cannot use are absent from the model request (FR-13, AD-9)
**And** results are projected to whitelisted columns, truncated to 20 rows and 2,000 tokens, with server-built links
**And** failures reach the model only as `not_permitted`, `not_found` or `unavailable`.

### Story 3.3: First tools, administrator and teacher

As an administrator or teacher,
I want to ask about marking and fees,
So that I get status without opening several pages.

**Acceptance Criteria:**

**Given** the demo school
**When** Adaeze asks "anything waiting to mark?" and "who owes fees in JSS 1?"
**Then** `get_marking_queue` (reusing `list_desk_marking_queue`) and `get_unpaid_fees` run as her and return real counts with links
**And** Mr. Bello sees only his own marking queue and is told plainly when asking beyond it (FR-14, FR-15, FR-18).

### Story 3.4: Student and parent tools

As a student or parent,
I want my own results, assessments and fees explained,
So that I do not have to hunt for them.

**Acceptance Criteria:**

**Given** Chidi and his parent Tayo
**When** they ask about results, the next exam or fees
**Then** `get_my_results`, `get_upcoming_assessments` and `get_my_fees` return only the signed-in student's or the guardian's linked children's data
**And** asking about an unlinked student returns `not_permitted` (FR-18, AD-8)
**And** pgTAP tests cover wrong child and wrong role.

### Story 3.5: Assistant panel in the app shell

As a school user,
I want to open the assistant from the top bar, the palette or `/`,
So that it is one keystroke away.

**Acceptance Criteria:**

**Given** the top-bar shell
**When** the user opens it
**Then** a 420px sheet (full-screen on phone) shows the conversation, the tool chips and recent conversations with New chat
**And** the "Ask the assistant" entry exists in the command palette
**And** it is hidden on the Platform console and when the school has it off (FR-3, FR-12).

### Story 3.6: Tool audit events

As a school administrator,
I want assistant tool use in the activity log,
So that access to school data is traceable.

**Acceptance Criteria:**

**Given** any school tool call
**When** it completes or is denied
**Then** one `assistant.tool.invoked` event is recorded with tool name, actor and outcome and no arguments or result body (FR-16, AD-11).

## Epic 4: Roles, controls and usage

### Story 4.1: Remaining role tools

As a school user,
I want the rest of the useful read-only lookups,
So that the assistant covers common questions.

**Acceptance Criteria:**

**Given** the catalogue
**When** implemented
**Then** attendance summary, school calendar, person lookup (staff, per role limits) and assessment status exist, each with pgTAP denial tests, bringing the total to 6 to 10 tools (FR-14, NFR-6).

### Story 4.2: Per-school toggle

As a school administrator,
I want to turn the assistant off for my school,
So that it fits our policy.

**Acceptance Criteria:**

**Given** a setting under Setup
**When** an administrator switches it off
**Then** the panel is hidden and the route returns `off` for every member of that school (FR-17, AD-6).

### Story 4.3: Owner usage and controls

As the platform owner,
I want to see usage and cost and set limits,
So that I control spend.

**Acceptance Criteria:**

**Given** the Platform console, owner only
**When** I open the usage page
**Then** I see requests, tokens and estimated cost by day and surface, can edit limits and caps, and can flip either assistant off (FR-20..22)
**And** no other account can reach or call it.

## Epic 5: Hardening and demo

### Story 5.1: Security and role matrix tests

As a developer,
I want the role-by-tool matrix and injection cases tested,
So that leaks are caught automatically.

**Acceptance Criteria:**

**Given** the fake model
**When** the suite runs
**Then** every tool is called as every demo role and denial is asserted
**And** an injected instruction inside a retrieved chunk and inside a tool result does not change behaviour or reveal other data (NFR-3, NFR-6, AD-10).

### Story 5.2: Accessibility and browser walk

As a user of assistive technology,
I want the panels to be usable,
So that the feature is inclusive.

**Acceptance Criteria:**

**Given** both surfaces
**When** walked at 1440x900 and 390x844 including a reduced-motion run
**Then** focus management, Esc, `role="log"`, 44px targets and no overflow pass
**And** first token arrives within 2 s against the fake model with realistic delay (NFR-2, NFR-5).

### Story 5.3: Seed, README and demo notes

As the owner showing the site,
I want the assistants to work on the demo and be documented,
So that visitors can try them safely.

**Acceptance Criteria:**

**Given** the seeded Northfield data
**When** the README is read
**Then** it lists the env vars, the cost controls, how to load the knowledge base and what each demo role can ask
**And** the shared-demo warning covers chat storage
**And** `npm run lint`, `typecheck`, `build`, unit tests and pgTAP pass.

## Final validation

- Every FR and NFR maps to a story above; AD-1..AD-12 each bind at least one story.
- Epics 1 and 2 ship a working landing assistant; Epic 3 a working school assistant; no story depends on a later one.
- Open decisions inherited from the PRD (cap, model id check, retention, keyboard shortcut) are confirmed before Story 1.3.
