-- S8-2 (Epic 5, Story 5.2): Build public admissions portal.
--
-- This is the first genuinely public, unauthenticated, tenant-scoped write in
-- this codebase's admissions domain (the only prior precedent for "public,
-- unauthenticated, record-creating write" is access_requests, which predates
-- tenant existence entirely and has no tenant_id to associate). Write pattern
-- resolved directly with the user (Open Question 4): service-role Route
-- Handler bypass, mirroring access_requests/service.ts exactly - no RPC, no
-- anon-granted execute privileges anywhere in this migration. This migration
-- is schema-only; all validation and business rules live in
-- src/app/api/public-admissions/[tenantSlug]/route.ts.
--
-- Three schema additions, all resolved directly with the user:
--   1. prospects.source_metadata - dedicated column (Open Question 1),
--      mirrors access_requests.source_metadata's exact shape/default.
--   2. admissions_application_answers - one row per (prospect, requirement)
--      for 'document' and 'question' kind answers (Open Question 3).
--      'field'-kind answers are NOT rows here - they go straight into
--      prospects.email/phone/date_of_birth, matching how admissions_requirements
--      itself only has 'field' rows to *toggle* those columns required, never
--      to store a value.
--   3. admissions-documents Storage bucket (Open Question 2) - document
--      requirements are collected via multipart upload through the same
--      Route Handler that creates the prospect; the server always writes via
--      the service-role client, so no Storage RLS policy is needed for
--      anon/authenticated write access. No SELECT policy is added either -
--      Story 5.3 (the review workspace) will add the staff-facing read
--      policy when it actually needs to display uploaded documents; adding
--      one speculatively now would be scope this story's ACs don't call for.

-- ---------------------------------------------------------------------------
-- 1. prospects.source_metadata
-- ---------------------------------------------------------------------------
alter table public.prospects
  add column source_metadata jsonb not null default '{}'::jsonb;

-- ---------------------------------------------------------------------------
-- 2. admissions_application_answers
-- ---------------------------------------------------------------------------
create table public.admissions_application_answers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  requirement_id uuid not null references public.admissions_requirements(id) on delete cascade,
  kind text not null check (kind in ('document', 'question')),
  -- Free-text answer for 'question' kind, or the Storage object path
  -- (tenants/{tenant_id}/admissions/{prospect_id}/documents/{file_id}) for
  -- 'document' kind - one column, meaning depends on `kind`, avoiding a
  -- second storage mechanism for what is conceptually the same "the
  -- applicant supplied this in response to a requirement" relationship.
  value text not null,
  created_at timestamptz not null default now(),
  constraint admissions_application_answers_unique_per_requirement
    unique (prospect_id, requirement_id)
);

create index idx_admissions_application_answers_tenant_prospect
  on public.admissions_application_answers (tenant_id, prospect_id);

alter table public.admissions_application_answers enable row level security;

-- Staff read access, gated on the admissions module being active (this is
-- admissions-domain data, same gating shape as admissions_requirements
-- itself) AND records.prospect.read (this is fundamentally "read this
-- prospect's submitted application data" - Story 5.3 owns building the
-- actual review-workspace UI against this policy, this migration only makes
-- the read legally possible).
create policy admissions_application_answers_select_permitted
on public.admissions_application_answers for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_tenant_permission(tenant_id, 'records.prospect.read')
);

-- No insert/update/delete policies for authenticated or anon - every write
-- happens via the service-role client inside the public Route Handler
-- (Open Question 4), matching admissions_requirements' and access_requests'
-- own "every write is service-role/RPC-mediated, never direct client
-- access" convention.

-- ---------------------------------------------------------------------------
-- 3. admissions-documents Storage bucket
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'admissions-documents',
  'admissions-documents',
  false,
  5242880,
  '{application/pdf,image/png,image/jpeg}'
)
on conflict (id) do nothing;

-- Deliberately no Storage RLS policies here - see the migration header
-- comment. The bucket is private and, with zero policies granted to
-- anon/authenticated, only the service-role client (which bypasses RLS
-- entirely) can read or write objects in it today.
