# CampusDesk

A multi-tenant school management platform: one deployment serves many schools, each with its own branding, roles, data and modules, kept apart by Postgres row-level security.

## Highlights

- **Multi-tenancy and isolation**: tenant-scoped data enforced in the database with RLS, plus a platform-admin layer for onboarding and managing schools.
- **Role-based access**: built-in and custom roles with granular permissions, and a "Today" queue built from what the signed-in person's permissions let them act on (staff, teachers, students and guardians each see their own work).
- **Academic operations**: academic structure, student and staff records, bulk import, attendance.
- **Admissions**: public application flows and online entrance exams.
- **Examinations**: question banks, timed assessments with autosave and recovery, grading, gated result publishing.
- **Finance**: fee structures, balances, manual and online payments (Paystack), receipts, summaries with charts.
- **Communication**: broadcasts, notifications, branded transactional email.
- **Auditability**: scoped audit logs across the platform.
- **AI assistant**: a landing-page chatbot and an in-app assistant that streams, uses a tiny RAG and read-only tools that run as the signed-in user, with database-enforced limits and kill switches.

## Design

The interface is built around one idea: the school day as a bell timetable.

- **Landing** (`src/app/page.tsx`, `src/components/landing/`): a highlighter-yellow hero with a hoverable timetable, a pinned "day" section where scrolling moves a clock through six modules (GSAP ScrollTrigger), a per-school branding switcher, a try-it exam autosave demo, and a role accordion. All people, schools and amounts shown are samples.
- **Tokens** (`src/app/globals.css`): ink navy, paper, one highlighter accent. Display face Rethink Sans, body Onest, figures Geist Mono, all through `next/font`.
- **App shell**: a top bar instead of a sidebar. The school's name opens a school menu (setup pages, your role and scope), section links sit beside it (Today, People, Intake, Assessments, Ledger, plus More), and a command palette (⌘K) jumps to pages and finds people by name. The Platform console keeps an ink rail. Tenant branding overrides still apply on top: a school's accent colour fills the top bar.
- **Today** (`src/features/desk/`): replaces per-role dashboards with one numbered queue (scripts to mark, approvals, applications, unpaid fees; a student's open quiz and fees owing; a parent's children).
- **Auth and request-access** share the timetable motif.

## Try the demo

A demo school, **Northfield Academy**, is loaded with sample data: 60 students and their guardians, staff, six question banks (70 questions), nine exams in every state (draft, awaiting approval, scheduled, open, completed with published results), admission intakes with 26 applicants, five weeks of registers, fee schedules and payments, and sent messages. Every name, score and amount is synthetic.

Sign in at `/sign-in` with any of these. All four use the same password.

| Role                                   | Email                       | Password            |
| -------------------------------------- | --------------------------- | ------------------- |
| School administrator                   | `admin@northfield.test`     | `Desk-School-2026!` |
| Teacher                                | `teacher@northfield.test`   | `Desk-School-2026!` |
| Parent (two children, JSS 1 and JSS 3) | `guardian1@northfield.test` | `Desk-School-2026!` |
| Student (JSS 1)                        | `student@northfield.test`   | `Desk-School-2026!` |

What to look at:

- **Administrator**: Today shows an assessment awaiting approval, six scripts to mark, and unpaid fees. Try People, Intake (26 applicants), Assessments, Ledger and the Setup pages in the school menu.
- **Teacher**: marking queue and registers for the classes they teach.
- **Student**: an English quiz that is open right now (the timed runtime saves as you go), a published Mathematics result, and fees owing.
- **Parent**: both children's results, fees and attendance in one place.

These are shared demo accounts: anyone with this page can sign in and change the data. The Platform console (onboarding and managing schools) is private and has no demo login.

### Loading the demo data

```bash
npx supabase start            # local stack
npm run bootstrap:platform    # once; creates your own Platform admin
PLATFORM_ADMIN_EMAIL=<that admin's email> npm run seed:demo
```

`npm run seed:demo` provisions the school, then fills it. It is safe to rerun: it only adds what is missing. To change the shared password, set `SEED_SCHOOL_PASSWORD` before running it.

The seed refuses to run against anything but a local database. To fill a hosted demo project on purpose, set `NEXT_PUBLIC_SUPABASE_URL` and the service-role key for that project in `.env.local` and add `SEED_ALLOW_REMOTE=1`. Only do this for a project that holds nothing but demo data.

## AI assistant

Two small assistants share one chat core ([src/features/chat/](src/features/chat/)):

- **Landing assistant**: a chat bubble on the public page. It keeps a multi-turn conversation per browser session, streams answers, and is grounded in a small knowledge base ([content/chat-knowledge/](content/chat-knowledge/), 25 chunks searched with Postgres full-text search). It has three read-only tools that touch no data and cannot see any school.
- **School assistant**: a side panel in the signed-in app (top-bar button, command palette, or `/`). It looks things up through read-only tools that run as the signed-in user, so row-level security still decides what comes back: a parent sees their own children, a teacher their own marking. Tools a person's role and permissions don't allow are never shown to the model. Every lookup is written to the activity log (tool name and outcome, no data).

It is read-only by design: it cannot change anything or send anything.

### Cost and abuse controls

Every request is counted in Postgres **before** the model is called, so a cap stops spending immediately.

- Per-visitor (by network address) and per-user limits (per minute and per day), a daily and monthly cap for each assistant, and one per-minute cap across both. Defaults: 30 a day per visitor, 80 a day per signed-in user, 200 a day and 4,000 a month per assistant, and 5 a minute overall. The per-minute cap exists because Gemini's free tier allows only about ten model requests a minute (a lookup can use two or three); when the provider or this cap is reached, people see "busy, try again in a minute" instead of an error. Keep the daily total under your provider's free allowance.
- Replies are capped at 400 tokens (landing) or 700 (school); only the last 12 messages are sent back to the model.
- Switches, fastest first: `CHAT_LANDING_ENABLED=false` / `CHAT_SCHOOL_ENABLED=false` in the environment, the owner page at `/platform/assistant` (usage, limits, kill switches; Platform super administrator only), and a per-school switch under Setup, Assistant.

### Setup

```bash
GEMINI_API_KEY=...            # free-tier key from https://aistudio.google.com/apikey
CHAT_PROVIDER=gemini          # default
CHAT_MODEL=gemini-3.5-flash-lite   # check it is on your tier in Google AI Studio
CHAT_COOKIE_SECRET=...        # optional; signs the visitor cookie (falls back to the service-role key)
CHAT_LANDING_ENABLED=true     # set to false to switch an assistant off
CHAT_SCHOOL_ENABLED=true
```

1. Apply the migrations (`000180` to `000183`: chat tables, search, per-school switch, owner controls).
2. Load the knowledge base: `npm run chat:knowledge`. On a hosted project add `SEED_ALLOW_REMOTE=1`.
3. Check retrieval: `npm run chat:faq` runs a fixed list of 24 questions (and 3 off-topic ones) against it.

Without a key, `CHAT_PROVIDER=fake` runs a local stand-in that answers from the retrieved text and calls tools by keyword. It is refused in production and exists so the UI and permissions can be walked with no API key.

On Google's free tier, prompts may be used to improve their products, so the hosted demo should only ever hold the synthetic Northfield data. Chats are stored: landing chats for 30 days, school chats until the person clears them. The demo accounts are shared, so treat anything typed into them as public.

### What each demo role can ask

| Account        | Try asking                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------- |
| Administrator  | "Anything waiting to mark?", "Who owes fees?", "How is attendance this month?", "Find Adeyemi" |
| Teacher        | "Anything waiting to mark?", "What exams are scheduled?"                                       |
| Student        | "Do I owe fees?", "Do I have an exam open?", "How did I do in my results?"                     |
| Parent         | "Do my children owe fees?", "How are my children doing in exams?"                              |
| Visitor (home) | "How do admissions work?", "Can parents see results?", "How do I request access?"              |

### Tests

`node --test tests/unit/chat-*.test.mjs` covers the turn loop, limits, the landing and school handlers, a role-by-tool matrix, prompt-injection cases and source guards (the service role and provider key stay where they belong; tools are read-only). Database checks are in `supabase/tests/chat_*.sql`.

## Stack

Next.js (App Router) · TypeScript · Tailwind CSS · shadcn/ui · Supabase (Postgres, Auth, RLS, Edge Functions) · Inngest · Resend · Paystack

All data in this repository is synthetic. No real customer data, credentials or third-party accounts are included.

## Setup

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`.

## Environment Variables

Public browser-safe values:

```bash
NEXT_PUBLIC_APP_URL=
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
```

Server-only values:

```bash
APP_URL=
SUPABASE_SECRET_KEY=
SUPABASE_SERVICE_ROLE_KEY=
```

Server-only values must never be prefixed with `NEXT_PUBLIC_*` or imported from Client Components.

Set `NEXT_PUBLIC_APP_URL` or `APP_URL` to the canonical app origin, for example `http://localhost:3000` in local development or `https://<deployment-host>` in production. Password recovery redirects are built from this configured origin, not request headers.

Supabase Auth redirect URLs should include the local and deployed callback route:

```text
http://localhost:3000/auth/callback
https://<deployment-host>/auth/callback
```

## Vercel Environment Setup

Set the Supabase values in Vercel Project Settings -> Environment Variables for
each environment you deploy, usually Production and Preview:

```bash
NEXT_PUBLIC_APP_URL=https://<deployment-host>
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable-or-anon-key>
APP_URL=https://<deployment-host>
SUPABASE_SERVICE_ROLE_KEY=<service-role key>
```

`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are
required at runtime by the Supabase browser, server, and proxy clients. Missing
either value causes deployed requests to fail before the app can resolve the
current user. After adding or changing Vercel environment variables, redeploy
the project so the new values are available to the serverless/edge runtime.

Keep `SUPABASE_SERVICE_ROLE_KEY` server-only. Do not prefix it with
`NEXT_PUBLIC_`, and rotate it immediately if it is ever pasted into logs, chat,
or committed files.

## Initial School Administrator Invitations

Sprint 2.4 sends and retries the initial school administrator invitation through
Supabase Auth. It does not introduce Resend or Inngest. The service-role key is
used only by narrow server-side helpers such as invitation delivery, audit
recording, access-request capture, and provisioning. It must never be exposed
to the browser.

Add the canonical callback URL to the hosted Supabase Auth redirect allow list:

```text
http://localhost:3000/auth/callback
https://<deployment-host>/auth/callback
```

Supabase Auth owns invitation and account-recovery email delivery. Configure the
project's Auth email templates and SMTP settings for reliable staging or
production delivery. The application records only safe invitation state and
attempt metadata; it does not store invitation links, recovery tokens,
passwords, or raw provider errors.

An Platform operator can send or retry the initial administrator invitation from a
provisioned access request. `Pending` and `Accepted` invitations cannot be sent
again through the normal action. If a delivery process stops before its outcome
is confirmed, the request detail shows the uncertain attempt and enables an
explicit recovery action after a 15-minute safety wait. Operators should first
confirm that the administrator does not already have a usable link. A
provider-confirmed invitation becomes recoverable after a 24-hour expiry
window. Password setup and membership activation are owned by the deferred
invitation-completion story, not Sprint 2.4.

## Background Jobs (Inngest)

Staff bulk import, student bulk import, and the internal email-pipeline smoke
test run as Inngest functions (`src/lib/inngest/functions/`), registered at
`/api/inngest`. `next dev` alone does **not** process these jobs - it only
exposes the endpoint. A job created through the UI (e.g. uploading a bulk
import spreadsheet) will sit in `queued` status forever unless something is
actually polling and executing `/api/inngest`.

For local development, run the Inngest Dev Server in a second terminal
alongside `npm run dev`:

```bash
npm run dev
npm run dev:inngest
```

`dev:inngest` runs `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest`,
which discovers the registered functions and executes them as events arrive.
Open `http://localhost:8288` to inspect runs, retries, and step output while
testing. This requires `INNGEST_DEV=1`, which `.env.development.local` already
sets for `next dev` - do not add it to `.env.local` (see that file's comment;
it would also apply to production builds run locally and trip the
production-mode signature-verification guard in `src/lib/inngest/client.ts`).

There is currently no `INNGEST_EVENT_KEY`/`INNGEST_SIGNING_KEY` configured
anywhere in this repository, and the app has not been registered with
Inngest Cloud. This means a deployed (non-dev) environment has no consumer
for these events either - deploying Inngest-driven features to
staging/production requires provisioning an Inngest Cloud app and setting
those keys first. Until then, bulk import and the email-pipeline smoke test
only work when a developer runs the Inngest Dev Server locally.

## Scripts

```bash
npm run dev
npm run dev:inngest
npm run lint
npm run typecheck
npm run test
npm run seed:demo
npm run db:verify
npm run build
npm start
```

## Architecture Overview

- `src/app/` contains App Router routes and route groups.
- `src/components/ui/` contains shadcn/ui primitives.
- `src/lib/supabase/` contains browser, server, and server-only Supabase client helpers.
- `src/lib/auth/` contains server-only current-user, current-profile, guard, and redirect helpers.
- `src/lib/tenant/` contains server-only tenant context resolution helpers.
- `src/lib/authorization/` contains server-only membership, permission, role-template, and module activation helpers.
- `src/lib/audit/` contains server-only shared audit constants, redaction, and event recording helpers.
- `src/features/auth/` contains authentication schemas and Server Actions.
- `src/features/` is reserved for domain modules.
- `src/proxy.ts` refreshes Supabase auth cookies using the Next.js Proxy convention.
- `supabase/` contains local Supabase config, migrations, seeds, and RLS tests.
- `tests/` contains unit, integration, e2e, and fixture locations.

Sprint 1 foundation currently implements authentication/profile, server-side authorization, and shared audit foundations only. It intentionally does not implement public sign-up, request access, tenant provisioning UI, records, admissions, finance, examinations, dashboards, Inngest workflows, Resend workflows, Paystack, service worker install behavior, or a dedicated Exam PWA.

## Public Landing Page

- `/` presents the public CampusDesk marketing landing page.
- The page explains the core value proposition, Product V1 capability areas, coming-soon modules, pricing/subscription preview, contact details, and a static request-access CTA.
- `/request-access` presents the public request-access form.
- `/api/request-access` validates public intake, applies a Sprint 1 no-dependency rate/spam placeholder, records pending access requests, and writes the platform intake audit event when available.
- Request access does not create tenants, memberships, Supabase Auth users, invitations, or school dashboards automatically. Platform review and tenant provisioning belong to later stories.
- The page uses the existing shadcn/Tailwind foundation, supports light and dark tokens, and includes reduced-motion-friendly transition behavior.

## Authentication Routes

- `/sign-in` provides invited-user email/password sign-in with generic failure messaging.
- `/recovery` requests Supabase password recovery without revealing whether an account exists.
- `/update-password` updates the password after Supabase establishes a recovery session.
- `/auth/callback` establishes cookie-based sessions from Supabase invite/recovery links (hash-fragment tokens) and, if ever used, a PKCE `code` exchange.
- `/sign-out` clears the Supabase session and returns to `/sign-in`.
- `/platform` and `/:tenantSlug` are protected tenant/platform surfaces. Domain workflows are later stories.

## Tenant Status Controls

Sprint 2.7 allows Platform Super Admins to suspend and reactivate school tenants
from `/platform/tenants/[tenantSlug]`. Status changes are server-authorized,
persisted through a constrained database function, and audited with actor,
tenant, reason, previous status, and new status.

Suspended school tenants cannot access protected tenant application areas. A
school user with membership on a suspended tenant sees a suspended workspace
state at `/:tenantSlug`; unknown tenants, cross-tenant attempts, and users
without membership still receive the generic access-unavailable state.

Module-disabled workflow guards remain future extension points only. Records,
admissions, finance, examinations, parent/student portals, invitation
completion, Resend, Inngest, and Paystack are still out of scope.

## Development/Staging Platform Admin Bootstrap

For development or staging only, bootstrap a Platform Super Admin login against a
hosted Supabase project configured through environment variables. This does not
require local Supabase, Docker, `supabase start`, or the Supabase CLI. It is not production invitation or user management.

Set these values in `.env.local`:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<your-dev-or-staging-project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service-role key from Supabase project settings>
PLATFORM_ADMIN_BOOTSTRAP_ENV=development
PLATFORM_ADMIN_EMAIL=superadmin@example.test
PLATFORM_ADMIN_PASSWORD=<choose a development/staging password with at least 12 characters>
```

The service-role key and admin password must stay server-side, must not be
exposed with `NEXT_PUBLIC_*`, and must not be committed. The bootstrap script
refuses placeholder passwords, `NODE_ENV=production`, `VERCEL_ENV=production`,
and any `PLATFORM_ADMIN_BOOTSTRAP_ENV` other than `development` or `staging`.
Production admin provisioning must use a controlled process, not this bootstrap
command.

Run:

```bash
npm run bootstrap:platform
```

Then start the app and log in:

```bash
npm run dev
```

1. Open `http://localhost:3000/sign-in`.
2. Sign in with `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD`.
3. Open `http://localhost:3000/platform/access-requests`.

The script creates or safely reuses the hosted development/staging Auth user,
platform tenant, user profile, and active platform membership with the
`platform_super_admin` role. Platform authority still comes only from an active
membership on a `platform` tenant.

## Authorization Foundation

- Tenant context helpers verify route/input tenant identity against active membership or explicit Platform platform authority.
- Permission helpers check active membership, role-template permission codes, optional module activation, and scope.
- Module helpers treat `active` and `trial` tenant modules as enabled and return `MODULE_DISABLED` for unavailable module workflows.
- Suspended tenants are blocked server-side after membership/platform authority is established, so status-specific messaging is shown only to authorized tenant members or Platform actors.
- Authorization denials use the shared `ActionResult<T>` shape with safe error codes and non-revealing messages.

## Audit Foundation

- Shared audit constants live in `src/lib/audit/events.ts` for foundation event families only.
- `recordAuditEvent()` in `src/lib/audit/record-event.ts` writes trusted server-side events to `audit_events`.
- Tenant-scoped audit writes should pass a verified `TenantActorContext`; platform/auth events should pass explicit actor fields.
- Audit metadata is structured JSON and secret-like fields are redacted before persistence.
- Auth audit events route through `recordAuthAuditEvent()` as a thin wrapper around the shared helper.
- Audit log views and finance, admissions, examinations, and records domain audit events are later stories.

## Testing

Run the automated baseline:

```bash
npm run lint
npm run typecheck
npm run test
```

## Supabase Database

Local Supabase configuration lives in `supabase/config.toml`. Foundation schema, seed data, and SQL verification files live under:

```text
supabase/migrations/
supabase/seeds/
supabase/tests/
```

With the Supabase CLI and Docker available, reset a local database from migrations and deterministic seeds:

```bash
npm run db:reset
```

This wrapper calls `supabase db reset`.

Run SQL verification files after reset:

```bash
npm run db:test
```

This wrapper calls `supabase test db`.

Run both steps together before marking migration-heavy stories fully verified:

```bash
npm run db:verify
```

When `npm run db:verify` succeeds, record the command, date, and outcome in
the story validation notes. The note should say that local migrations reset
cleanly, deterministic seeds applied, and SQL verification tests passed.

Seed files are configured through `supabase/config.toml` and must be idempotent so local resets can be repeated safely.

When local Supabase, Docker, or the Supabase CLI is unavailable, record the
exact blocked command and environment reason in the story notes. Source
inspection and unit/static tests are acceptable as a temporary fallback only;
they do not replace DB/RLS execution for stories that add tenant-owned tables,
policies, or database functions.

Run the human smoke test after user-facing changes:

```text
docs/human-smoke-test.md
```

## PWA Direction

The main app includes basic manifest readiness. Installability, offline behavior, push notifications, service workers, and any dedicated examination PWA must be added through explicit future stories.
