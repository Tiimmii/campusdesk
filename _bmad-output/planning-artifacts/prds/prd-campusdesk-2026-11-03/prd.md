---
title: "PRD: CampusDesk AI Chat"
status: draft
created: 2026-11-03
updated: 2026-11-03
source: _bmad-output/planning-artifacts/briefs/brief-campusdesk-2026-11-03/brief.md
---

# PRD: CampusDesk AI Chat

Written unattended from the brief. `[ASSUMPTION]` marks anything inferred; the owner confirms before build. Stakes: portfolio feature on a personal API key, so rigor goes into cost control and data safety, not breadth.

## 1. Overview

Two assistants on one chat core, both web, both inside the existing Next.js app.

| | Landing assistant | School assistant |
| --- | --- | --- |
| Who | Anonymous visitors | Signed-in school users (admin, teacher, accountant, student, parent, other staff) |
| Knows | Product and FAQ content (small RAG) | The user's school, through role-gated tools |
| Data access | Public tools only, no tenant data | Read-only tools run as the user, so RLS applies |
| Entry | Bubble on the landing page | Panel opened from the top bar and the command palette |

## 2. Goals and Non-goals

**Goals**
- Answer product questions and move visitors to request access.
- Answer "what is the state of X at my school" questions in one turn, with a link to the page.
- Keep spend predictable and bounded, and degrade gracefully at the cap.

**Non-goals (v1)**: any write action; voice, uploads, images; memory across conversations; a separate vector service; a Platform-console assistant; training on user data.

## 3. Personas and journeys

- **UJ-1 Ngozi, school owner (anonymous).** Opens the landing page, asks "can parents see their children's results?", then "how do I get my school on this?". Gets streamed answers from FAQ content, follows up with a pronoun ("and fees?") and the bot keeps context. Told how to request access, with a link.
- **UJ-2 Adaeze, school administrator.** On Today, opens the assistant and asks "who still owes fees in JSS 1?". Receives a short list and a link to the ledger. Asks "any scripts waiting?" and gets the marking count and link.
- **UJ-3 Mr. Bello, teacher.** Asks "what is waiting for me to mark?". Sees only his own assessments. Asks about another teacher's class and is told, plainly, he does not have access.
- **UJ-4 Tayo, parent.** Asks "how did Chidi do in Mathematics?". Gets the published result for his own child only.
- **UJ-5 Chidi, student.** Asks "when is my next exam?" and gets the scheduled assessment he is eligible for.
- **UJ-6 The owner.** Sets the monthly cap, sees usage, flips the kill switch if costs or abuse spike.

## 4. Functional requirements

### 4.1 Chat core (both assistants)
- **FR-1** A user can hold a multi-turn conversation; prior turns are saved and sent back to the model each turn so context is kept.
- **FR-2** Replies stream to the UI as they are generated, with a visible stop control.
- **FR-3** Conversations and messages persist. Signed-in users can reopen recent conversations and start a new one. Anonymous visitors keep one conversation per browser session.
- **FR-4** The history sent to the model is capped by turn count and size; older turns are dropped or condensed, never silently over the cap.
- **FR-5** A single reply has a hard output length cap.
- **FR-6** Failures (model error, timeout, limit reached, feature off) show a clear, friendly message and never lose the user's typed text.
- **FR-7** Users can clear their conversation. `[ASSUMPTION]` Anonymous conversations expire after 30 days.

### 4.2 Landing assistant
- **FR-8** Answers are grounded in a curated set of product and FAQ chunks retrieved per question; when nothing relevant is found the bot says it does not know and points to request-access or contact.
- **FR-9** The bot has at most three public read-only tools (for example list feature areas, explain a module, give the request-access path). It cannot reach any tenant data.
- **FR-10** The bot stays on topic: product, pricing-as-published, demo and onboarding. It declines unrelated requests briefly.
- **FR-11** A visible notice states that it is an AI assistant, that chats are stored, and what the demo logins page offers.

### 4.3 School assistant
- **FR-12** The assistant is available only to signed-in members of an active school, inside that school's shell.
- **FR-13** Tools available to a user are the intersection of the tool catalogue and that user's role and permissions; a tool the user cannot use is not offered to the model.
- **FR-14** Every tool runs under the user's own session so database access control, not the prompt, decides what returns. `[ASSUMPTION]` ~6 to 10 read-only tools at launch: marking queue, unpaid fees summary, attendance summary, upcoming and open assessments, a student's published results (own or own child), a person lookup, and school calendar.
- **FR-15** Answers that reference school data link to the relevant page, and say when data is unavailable to the user rather than guessing.
- **FR-16** Tool calls made on behalf of a signed-in user are recorded in the school's activity log (tool name, user, time; no result payloads).
- **FR-17** A school administrator can turn the assistant off for the school; a student or parent sees only what their own role's tools return.
- **FR-18** Student and parent conversations never include another student's data; tools take the subject from the session, never from model-supplied identifiers alone. `[ASSUMPTION]` Where a model-supplied id is needed (a child), the tool verifies the guardian link.

### 4.4 Limits, cost and abuse
- **FR-19** Per-actor limits: anonymous visitors by session and IP hash; signed-in users by account. Limits cover messages per minute and per day.
- **FR-20** A global daily and monthly token or spend budget exists. At the cap the assistants show a friendly "back tomorrow" state without calling the model.
- **FR-21** The owner can disable either assistant instantly through configuration, without a deploy of code changes. `[ASSUMPTION]` An environment flag or a settings row.
- **FR-22** Usage (requests, input and output tokens, estimated cost) is recorded per assistant and per day and viewable by the owner. `[ASSUMPTION]` In the Platform console, owner only.
- **FR-23** Anonymous input is length-limited and basic abuse is blocked (bots, repeated identical prompts, oversized bodies).

## 5. Non-functional requirements

- **NFR-1 Cost.** Default provider is the Google Gemini API free tier with a Flash-Lite model, set by env vars (provider and model are swappable). Target spend is 0 USD; a daily request cap keeps usage under the free limits (owner-editable). `[ASSUMPTION]`
- **NFR-2 Latency.** First token within 2 s p50 on a normal connection.
- **NFR-3 Security.** The Anthropic key lives only on the server. Untrusted text (user messages, retrieved chunks, tool results) is treated as data, never instructions. Tools never accept free-form SQL or a tenant id from the model.
- **NFR-4 Privacy.** Conversations are tenant-scoped and visible only to their owner (plus service role for support). No chat content is sent anywhere but the model provider. A notice explains this.
- **NFR-5 Accessibility.** Keyboard operable, focus managed on open and close, Escape closes, streamed text announced politely to screen readers, reduced motion honoured.
- **NFR-6 Quality.** Tool boundaries are covered by tests that call each tool as every role and assert denial; quota logic is tested; the landing bot is checked against a fixed list of FAQ questions.
- **NFR-7 Resilience.** If the model or retrieval is down the rest of the app is unaffected.

## 6. Success metrics and counter-metrics

- Spend stays within the monthly cap; the cap state is reached gracefully in testing.
- 0 cross-role or cross-tenant leaks across the role-by-tool test matrix.
- First token under 2 s p50. A scripted burst is rate-limited without errors.
- Landing: at least 80 percent of the fixed FAQ set answered correctly and grounded in a chunk. `[ASSUMPTION]`
- Counter-metrics: no rise in sign-in or request-access failures; the assistant does not replace or slow existing pages; no hallucinated school data (answers with data must come from a tool call).

## 7. Out of scope and later

Writes with confirmation (for example "send a broadcast"), per-school knowledge bases, multi-language, voice, a Platform assistant, evals dashboards.

## 8. Open questions

- Owner to confirm monthly cap, default model, and retention for anonymous chats. (Defaults above.)
- Whether the school assistant should be available to students and parents in v1 or admin and teacher first. `[ASSUMPTION]` all roles, with narrow tool sets.
- Whether the owner usage view lives in Platform or stays a SQL view in v1. `[ASSUMPTION]` small Platform page.
