---
title: "Product Brief: CampusDesk AI Chat"
status: draft
created: 2026-11-03
updated: 2026-11-03
---

# Product Brief: CampusDesk AI Chat

Fast-path draft. Items tagged `[ASSUMPTION]` were inferred from the request and the repo and need the owner's confirmation.

## Executive Summary

CampusDesk is a multi-tenant school platform. This brief adds two small AI assistants that share one chat core and run on the owner's Claude API key: a public chatbot on the landing page that answers questions about CampusDesk, and an assistant inside the signed-in school app that answers questions about the user's own school, within what their role may already see.

Both are deliberately small. The cost ceiling is the first design constraint, not an afterthought: every request is rate-limited, history and output are capped, answers come from a tiny retrieval set, and Claude gets only a short whitelist of read-only tools. The in-app assistant runs every tool as the signed-in user, so row-level security stays the real boundary and the model can never see more than the person asking.

It also works as a portfolio piece: a visitor can try the landing bot, then sign in to the demo school and see the same engine do real work.

## The Problem

- **Visitors** (school owners, administrators) land on the page with specific questions: how admissions, exams and fees work, whether it suits their school, how to request access. Today they read a static page or leave.
- **School staff, students and parents** must hunt through modules to answer simple questions such as who owes fees, which scripts are unmarked, when an exam is, or what a child's result was.
- The owner cannot fund an open-ended chatbot. An unprotected LLM endpoint on a personal API key is a billing and abuse risk.

## The Solution

**Landing assistant (public, anonymous).** A chat bubble on the landing page. Multi-turn: the conversation is saved and replayed to Claude each turn so it keeps context. Replies stream token by token. A small retrieval set of product and FAQ chunks grounds answers. Claude may call a few read-only public tools, such as listing plans or features, or pointing to the request-access flow. It cannot see any tenant data.

**School assistant (signed-in).** A panel in the app shell, opened from the top bar or command palette. Same chat core, with tools unlocked by role and permission (for example, an administrator sees overdue fees and marking queues, a teacher sees their own classes and scripts, a parent sees their children). Tools are existing or new security-invoker RPCs executed under the user's session. The assistant answers and links to the right page; it does not write data in v1.

## What Makes This Different

- Tool access is the user's own access: permissions are enforced by the database, not by prompt wording.
- Small by design: tight quotas, short context, a tiny RAG, a short tool list. The owner can predict the bill.
- It sits on a real, seeded product (Northfield Academy), so the demo is end to end. The honest moat is execution and the existing permission model, not the model.

## Who This Serves

- **Prospective schools (anonymous):** want quick, accurate answers and a nudge to request access.
- **School administrators:** want status answers without opening four modules.
- **Teachers:** want their marking and class status. **Students and parents:** want results, fees and attendance explained.
- **The owner (Timmi):** wants a credible AI feature without runaway cost or abuse.

## Success Criteria

`[ASSUMPTION]` All numbers are starting targets for the owner to adjust.

- Cost: total Claude spend stays under a monthly cap the owner sets (suggested 5 USD) and the feature degrades gracefully when it is reached.
- A landing answer starts streaming within 2 seconds on a normal connection.
- Zero cross-tenant or cross-role data in a tool result, proven by tests that call each tool as the wrong role.
- Anonymous abuse: per-visitor and global limits hold under a scripted burst; the limit message is friendly.
- A seeded demo conversation for each of the four demo roles works with real Northfield data.

## Scope

**In for v1**
- Shared chat core: conversation and message storage, history replay with a turn and token cap, streaming API route, per-actor quotas, a global daily kill switch.
- Landing chatbot with a small RAG over a curated set of product and FAQ chunks, and 2 to 3 public read-only tools.
- In-school assistant with a role-gated tool set of roughly 6 to 10 read-only RPCs, plus citations or links to the relevant page.
- Quota, usage and error states in the UI; audit of tool calls for signed-in use; prompt-injection-safe tool design.

**Out for v1**
- Any write action by the assistant (marking, payments, messaging).
- Voice, file upload, images, long-term memory across conversations, custom fine-tuning.
- A large knowledge base or a separate vector service.
- Platform-console assistant.

## Open Assumptions

- `[ASSUMPTION]` Model: a small, cheap Claude model by default, one configurable env var. The architecture step confirms the choice.
- `[ASSUMPTION]` Anonymous conversations are stored for a short retention window (for example 30 days) keyed to an anonymous session id, with a visible notice. School conversations are scoped to the user and tenant.
- `[ASSUMPTION]` RAG uses Postgres full-text or pgvector inside Supabase, whichever is lighter; no new service.
- `[ASSUMPTION]` Rate limiting is stored in Postgres (no Redis exists in the stack today).
- `[ASSUMPTION]` The assistant may be switched off per school by an administrator.

## Vision

A single assistant surface across the product that explains the school to the people in it and can later take safe, confirmed actions, with the same permission and quota model throughout.
