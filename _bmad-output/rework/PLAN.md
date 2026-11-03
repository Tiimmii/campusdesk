# CampusDesk rework: plan for approval

Goal: someone who used CampusDesk before opens it today and does not recognise it as the same app. Not a reskin (that is done); this changes how the app is organised, what each page is for, and how the data underneath is shaped.

Status: **approved 2026-11-03.** Progress:

| Phase | State |
| --- | --- |
| 1. Shell and Today | Done. Top bar with school menu and More menu, ⌘K palette that finds people, Today queue, migration `000179`. S5 became one RPC (`list_desk_marking_queue`) instead of a view plus a dismissal table: every other Today source already had a permission-checked query, and queue items leave on their own once done, so dismissing was not needed. |
| 2 to 9 | Not started. Section links still open the old module pages until their phase lands. |

---

## 1. What exists today (inventory)

- 68 pages: 44 tenant, 11 platform, 6 public, 7 auth/misc.
- 72 tables, 337 SQL functions, 178 migrations, RLS on every tenant table.
- Tests: 163 unit files, 63 pgTAP files, 1 integration, 1 e2e.
- Navigation: a sidebar in three groups (core, Configuration, Operations). Every module is a hub page plus sub-pages, and most pages are "a table plus dialogs".

| Area | Today | Pages |
| --- | --- | --- |
| Dashboard | One route with 8 role-specific stat-card dashboards | 1 |
| Records | Separate list pages for students, guardians, staff and prospects, each with sheets and dialogs; **no person profile page** | 5 |
| Admissions | Periods hub, requirements, applications table and review sheet, entrance exams, exam packages, package results, exam grading queue and form | 8 |
| Examinations | Dashboard, question banks, assessments, questions, grading queue and form, performance, the student's "my assessments" and "my results", and a result detail | 10 |
| Finance | Dashboard, fees (categories, structures, plans), balances, payment settings, receipt | 5 |
| Attendance | Roster/scan page, reports, settings, the parent's "my attendance" | 4 |
| Broadcasts | History and credits, compose wizard | 2 |
| Config | Settings, academic structure (5 stacked sections), branding, permissions (5 tabs) | 4 |
| Other tenant | Approvals, audits, login history, account, the student and family "my fees" | 5 |
| Platform | Dashboard, access requests and detail, tenants and detail, team, audits, analytics, revenue, broadcast credits, login history, account | 11 |
| Public | Admissions portal (2), exam entry and runtime (2), admissions exam (1), request access (1) | 6 |
| Auth | Sign-in, recovery, update password, choose workspace, callback | 5 |

Structural facts that matter:
- **Two parallel exam engines.** Admissions exams (`admissions_exams`, `_questions`, `_sessions`, `_session_questions`, `_session_answers`, `_access_codes`, `_packages`, `_package_items`) duplicate the assessment engine (`assessments`, `assessment_questions`, `assessment_sessions`, ...). They have separate runtimes, grading pages and RPCs.
- **Finance has no bills.** A student's balance is derived from the fee structures that match their level, session and term, minus payments. There is no record of "what this student was charged".
- **People are siloed.** Students, guardians, staff and prospects are four tables, four pages and four forms, with no single place to see one person.
- **Students and parents get 2 to 4 separate nav items** ("My Fees", "My Results", "My Assessments", "Family Attendance"), each with a thin page.

---

## 2. The new experience

### Idea

CampusDesk stops being "a sidebar of modules" and becomes **a desk organised around the school day and the people in it**. This continues the landing page's story: the first screen is what needs doing today, every person has one profile, and every piece of work happens in one workspace instead of a hub, a list and a detail page.

### New navigation (tenant)

The left sidebar of modules is replaced by a **top bar with five sections plus a command palette (⌘K)**. Settings sits behind the school name menu.

| New section | Replaces | What it is |
| --- | --- | --- |
| **Today** | Dashboard, Approvals, notifications | A queue of work for the signed-in role: registers not taken, scripts to mark, applications to decide, approvals, unpaid bills due this week. Each item opens in place. Stats are reduced to a single strip. |
| **People** | Records (4 pages), the student/family "my" pages | One directory with filter chips (students, families, staff, applicants) and a **profile page per person** (`/people/[id]`). Tabs: overview, family, fees statement, attendance, results, account access. |
| **Intake** | Admissions (8 pages) | A **pipeline board per intake** (Applied, Sat exam, Offered, Enrolled, Declined): drag or act on cards, with the application opening in a side panel. Requirements and the public link live in the intake's settings drawer. |
| **Assessments** | Examinations (10), admissions exams (4) | One list; each assessment is **one workspace** (`/assessments/[id]`) with tabs Build, Sit, Mark, Results. The audience is enrolled students or intake applicants (the same engine). The question bank becomes the "Library". |
| **Ledger** | Finance (5) | **Bills and payments.** Bill a class from a fee schedule, then each student gets a statement. A payment is recorded against a statement and allocated to bills. The overview shows collected, outstanding and overdue amounts by class. Receipts are printable from the statement. |
| (more menu) **Registers** | Attendance (3) | A **weekly grid per class** (students down, days across) where you click cells to mark them. The scan/QR and device modes sit in a "Take register" mode. Reports become a calendar heat strip per student. |
| (more menu) **Messages** | Broadcasts (2) | An inbox-style list of sent messages with a compose panel on the right; credits show as a meter in the header. |

**School setup** (one area with sub-navigation, reached from the school menu) holds the calendar and classes (was academic structure, rebuilt as a year timeline with terms plus a class list), branding, roles and access (was permissions: a role-by-area grid with edits in a drawer), payment settings, register settings, and activity (audits and login history merged into one timeline).

**Students and families** get one page: **My desk** (`/me`), with the next thing due, open assessments, results, the fees statement with pay online, and attendance, all as one scroll. For a parent there is a child switcher at the top.

### New navigation (platform)

| New | Replaces |
| --- | --- |
| **Pipeline** | Access requests: a board (New, Talking, Provisioned, Declined), with provisioning in a side panel |
| **Schools** | Tenants list and detail: a card grid, and the detail page becomes tabs (overview, modules, billing, people) |
| **Business** | Revenue, analytics and broadcast credit pricing merged |
| **Team**, **Activity** | Team; audits and login history merged |

### Public and auth

- The admissions portal becomes a **multi-step application** (about you, guardian, documents, review) instead of one long form.
- The exam runtime is one shared runtime for both student and applicant sittings (it follows from the engine merge), redesigned as one question per screen with a question map.
- Choose workspace becomes a card picker. The other auth pages already changed.

---

## 3. Schema changes

All new forward migrations (`000179+`). The 178 existing migrations are not rewritten: rewriting history would break any deployed database and the test fixtures. Each change ships with its RPCs, RLS, pgTAP tests and a data migration from the old shape, then drops the old tables.

| # | Change | Why it is worth it | Size |
| --- | --- | --- | --- |
| **S1** | **One assessment engine.** Add `audience` (`students` or `applicants`) and `intake_id` to `assessments`; sessions take either `student_id` or `prospect_id`. Migrate the `admissions_exam_*` data in, then drop those 8 tables and their RPCs. Exam packages become "assessment sets". | Removes the duplicate engine, and makes Intake's "Sat exam" stage and the shared runtime possible | Large |
| **S2** | **A real ledger.** New `fee_schedules` (was `fee_structures`), `bills` (a charge per student: schedule, amount, due date, status) and `payment_allocations` (a payment split across bills). Balances read from bills minus allocations. Backfill bills for existing students from today's matching rules. | Makes statements, overdue amounts and "bill a class" real instead of derived | Large |
| **S3** | **Classes.** New `classes` (level, arm/stream, session, form teacher) and `class_enrolments`; registers and bills target a class. | The register grid and "bill a class" need a real class, not a level plus department filter | Medium |
| **S4** | **Intake stages.** Rename `admission_periods` to `intakes` and give applications an explicit `stage` with a stage-history table (`application_stage_events`). | The pipeline board needs stages that are stored, not inferred from several columns | Medium |
| **S5** | **One inbox.** A `desk_items` view over pending approvals, notifications, unmarked sessions and untaken registers, plus a `dismissed_desk_items` table. | Powers Today | Small |

**Not recommended:** renaming every table into new vocabulary (`prospects` to `applicants`, `broadcasts` to `messages`, and so on). Nobody sees table names, and renames touch hundreds of functions and tests for no visible change. The UI uses the new words anyway. Say if you want the renames regardless.

Things to verify before S2 and S3 are built: whether `payment_categories` and `fee_categories` are really the same concept (they look like it, so they could merge into the schedule), and how attendance groups students today.

---

## 4. Per-page grades

Grades: **R** = replaced by a new page or merged away, **B** = big rebuild on the same route idea, **S** = slight change (layout, copy, components).

| Old route | New home | Grade |
| --- | --- | --- |
| `/[t]` (8 role dashboards) | `/[t]` **Today** queue | R |
| `/[t]/approvals` | Today (approval items) | R |
| `/[t]/records`, `/records/students`, `/guardians`, `/staff`, `/prospects` | `/[t]/people` + `/people/[id]` | R |
| `/[t]/my-fees`, `/my-attendance`, `/examinations/my-assessments`, `/examinations/results`, `/results/[id]` | `/[t]/me` | R |
| `/[t]/admissions`, `/admissions/applications`, `/admissions/requirements` | `/[t]/intake/[intakeId]` board + drawers | R |
| `/[t]/admissions/exams`, `/exams/[id]/grading`, `/grading/[sessionId]`, `/exam-packages`, `/exam-packages/[id]/results` | `/[t]/assessments/[id]` (audience applicants) | R |
| `/[t]/examinations` | `/[t]/assessments` list | B |
| `/[t]/examinations/assessments`, `/[id]/questions`, `/[id]/grading`, `/grading/[sessionId]` | `/[t]/assessments/[id]` tabs Build/Sit/Mark | R |
| `/[t]/examinations/question-banks` | `/[t]/assessments/library` | B |
| `/[t]/examinations/performance` | Results tab of each assessment + People results | R |
| `/[t]/finance`, `/finance/fees`, `/finance/balances` | `/[t]/ledger` (overview, schedules, bills) | R |
| `/[t]/finance/receipts/[id]` | `/[t]/ledger/receipts/[id]` | S |
| `/[t]/finance/payment-settings` | `/[t]/setup/payments` | S |
| `/[t]/attendance`, `/attendance/reports` | `/[t]/registers` (grid, take mode, report) | R |
| `/[t]/attendance/settings` | `/[t]/setup/registers` | S |
| `/[t]/broadcasts`, `/broadcasts/compose` | `/[t]/messages` | B |
| `/[t]/settings`, `/academic-structure`, `/branding`, `/permissions` | `/[t]/setup/*` | B |
| `/[t]/audits`, `/login-history` | `/[t]/setup/activity` | R |
| `/[t]/account` | `/[t]/account` | S |
| `/platform` | `/platform` (pipeline-first overview) | B |
| `/platform/access-requests`, `/[id]` | `/platform/pipeline` | R |
| `/platform/tenants`, `/[slug]` | `/platform/schools`, `/[slug]` tabs | B |
| `/platform/revenue`, `/analytics`, `/broadcast-credits` | `/platform/business` | R |
| `/platform/audits`, `/login-history` | `/platform/activity` | R |
| `/platform/team`, `/account` | same | S |
| `/admissions/[t]`, `/[t]/[period]` | multi-step application | B |
| `/exam/[t]`, `/exam/[t]/[id]`, `/admissions-exam/[t]/[id]` | `/sit/[t]`, `/sit/[t]/[id]` (one runtime) | R |
| `/request-access`, auth pages | already redone; choose workspace becomes a card picker | S |

Old URLs redirect to their new homes (`next.config` redirects), so bookmarks and emailed links keep working.

---

## 5. Build order

Each phase ends with migrations applied to local Supabase, `seed:demo` updated, lint, typecheck, unit tests, pgTAP tests and build passing, a browser walk at desktop and phone, and its own commit.

1. **Shell and Today.** Top bar, ⌘K palette, school menu, Today with S5. Old routes keep working underneath.
2. **People.** Directory and profile page; the four records pages fold in.
3. **Assessments (S1).** Engine merge, workspace tabs, Library, shared `/sit` runtime.
4. **Intake (S4).** Pipeline board, application drawer, multi-step public form.
5. **Ledger (S2, S3).** Classes, schedules, bills, statements, allocations, receipts.
6. **Registers.** Weekly grid on classes, take mode, heat-strip report.
7. **Me, Messages and Setup.** Student and family desk, messages inbox, setup area with activity.
8. **Platform.** Pipeline, schools, business, activity.
9. **Cleanup.** Redirects, delete dead code and tests, code review at high, full route walk, README.

Honest sizing: this is several sessions of work, not one. Phases 3 and 5 are the riskiest because they move live data and rewrite the RLS-guarded RPCs. Every phase leaves the app working, so you can stop after any of them.

---

## 6. Decisions for Timmi

1. Approve the **new IA** (Today, People, Intake, Assessments, Ledger, Registers, Messages, Setup, Me)?
2. Approve schema changes **S1 to S5**, and skip the cosmetic table renames?
3. Approve the **build order**, starting with phase 1 (shell and Today)?
