-- ---------------------------------------------------------------------------
-- Admissions <-> Examinations integration, Phase 1 (of 4): admissions exam
-- AUTHORING - the content/settings side only. No delivery (sessions/access
-- codes - Phase 2), no grading/results (Phase 3), no Records-side conversion
-- action (Phase 4). See _bmad-output/implementation-artifacts/sprints/
-- s5-support-admissions-examinations-integration.md for the full design.
--
-- Confirmed with the user: a prospect should sit a REAL online exam (not
-- the existing admissions_assessments manual log), with questions picked
-- directly from Examinations question banks, and the same delivery
-- settings (randomize, pick-N-of-M, proctoring toggle, immediate-results-
-- reveal, passing score) assessments already have. Deliberately NOT built
-- as literal public.assessments rows - the user wants this gated as its
-- own admissions-owned concept requiring BOTH the admissions and
-- examinations modules active, not "an examinations assessment an officer
-- happens to use." admissions_exams therefore mirrors the RELEVANT SUBSET
-- of assessments' columns only: no subject_id/academic_level_id/
-- department_id (prospects have no current academic placement to scope
-- against - access is controlled entirely by explicit batch assignment in
-- Phase 2, not by scope), and no review_status/review_notes (no
-- approval-tier concept anywhere else in the Admissions domain - it has a
-- single flat officer permission style, unlike Examinations' four-tier
-- Teacher/HOD/Admin/ICT split).
--
-- Question content is reused from EXISTING Examinations question banks -
-- no separate "admissions-only" bank concept. Officers get read access via
-- a narrow additional RLS policy on question_banks/questions, mirroring
-- the exact precedent in 000088 (subjects_select_examinations_access etc,
-- built for the identical "HOD/Teacher can't see academic_structure.read-
-- gated reference data" problem).
-- ---------------------------------------------------------------------------

create table public.admissions_exams (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  duration_minutes integer not null check (duration_minutes > 0),
  status text not null default 'draft'
    check (status in ('draft', 'scheduled', 'active', 'completed', 'archived')),
  scheduled_opens_at timestamptz,
  scheduled_closes_at timestamptz,
  passing_score numeric check (passing_score is null or passing_score >= 0),
  randomize_questions boolean not null default false,
  randomize_options boolean not null default false,
  question_pick_count integer check (question_pick_count is null or question_pick_count > 0),
  enable_proctoring boolean not null default false,
  reveal_results_immediately boolean not null default false,
  created_by_profile_id uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admissions_exams_schedule_window_valid check (
    scheduled_opens_at is null or scheduled_closes_at is null or scheduled_opens_at <= scheduled_closes_at
  ),
  constraint admissions_exams_scheduled_requires_window check (
    status <> 'scheduled' or (scheduled_opens_at is not null and scheduled_closes_at is not null)
  )
);

create index idx_admissions_exams_tenant_status on public.admissions_exams (tenant_id, status);
create trigger admissions_exams_set_updated_at before update on public.admissions_exams
  for each row execute function public.set_updated_at();

alter table public.admissions_exams enable row level security;
revoke all on public.admissions_exams from public, anon, authenticated;
grant select on public.admissions_exams to authenticated;

create policy admissions_exams_select_permitted
on public.admissions_exams for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'examinations')
  and public.has_tenant_permission(tenant_id, 'admissions.exam.manage')
);

create table public.admissions_exam_questions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  admissions_exam_id uuid not null references public.admissions_exams(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete restrict,
  sequence integer not null check (sequence > 0 and sequence <= 1000),
  points_override numeric check (points_override is null or points_override > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admissions_exam_questions_exam_question_key unique (admissions_exam_id, question_id),
  constraint admissions_exam_questions_exam_sequence_key unique (admissions_exam_id, sequence)
);

create index idx_admissions_exam_questions_tenant_exam on public.admissions_exam_questions (tenant_id, admissions_exam_id);
create index idx_admissions_exam_questions_tenant_question on public.admissions_exam_questions (tenant_id, question_id);
create trigger admissions_exam_questions_set_updated_at before update on public.admissions_exam_questions
  for each row execute function public.set_updated_at();

alter table public.admissions_exam_questions enable row level security;
revoke all on public.admissions_exam_questions from public, anon, authenticated;
grant select on public.admissions_exam_questions to authenticated;

create policy admissions_exam_questions_select_permitted
on public.admissions_exam_questions for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'examinations')
  and public.has_tenant_permission(tenant_id, 'admissions.exam.manage')
);

create table public.admissions_exam_packages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 160),
  admission_period_id uuid references public.admission_periods(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by_profile_id uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_admissions_exam_packages_tenant_status on public.admissions_exam_packages (tenant_id, status);
create trigger admissions_exam_packages_set_updated_at before update on public.admissions_exam_packages
  for each row execute function public.set_updated_at();

alter table public.admissions_exam_packages enable row level security;
revoke all on public.admissions_exam_packages from public, anon, authenticated;
grant select on public.admissions_exam_packages to authenticated;

create policy admissions_exam_packages_select_permitted
on public.admissions_exam_packages for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'examinations')
  and public.has_tenant_permission(tenant_id, 'admissions.exam.manage')
);

create table public.admissions_exam_package_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  package_id uuid not null references public.admissions_exam_packages(id) on delete cascade,
  admissions_exam_id uuid not null references public.admissions_exams(id) on delete restrict,
  sequence integer not null check (sequence > 0 and sequence <= 100),
  created_at timestamptz not null default now(),
  constraint admissions_exam_package_items_package_exam_key unique (package_id, admissions_exam_id),
  constraint admissions_exam_package_items_package_sequence_key unique (package_id, sequence)
);

create index idx_admissions_exam_package_items_tenant_package on public.admissions_exam_package_items (tenant_id, package_id);
create index idx_admissions_exam_package_items_tenant_exam on public.admissions_exam_package_items (tenant_id, admissions_exam_id);

alter table public.admissions_exam_package_items enable row level security;
revoke all on public.admissions_exam_package_items from public, anon, authenticated;
grant select on public.admissions_exam_package_items to authenticated;

create policy admissions_exam_package_items_select_permitted
on public.admissions_exam_package_items for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'examinations')
  and public.has_tenant_permission(tenant_id, 'admissions.exam.manage')
);

-- ---------------------------------------------------------------------------
-- Permission: single flat admissions.exam.manage covers author/assign/
-- grade/results, matching Admissions' existing style (admissions.periods.
-- manage, admissions.requirements.manage, admissions.conversion.manage -
-- no manage/grade/approve split anywhere in this domain today).
-- ---------------------------------------------------------------------------

with permission_row as (
  select 'admissions.exam.manage'::text code,
         'exam'::text area,
         'manage'::text action,
         'Author, assign, and grade admissions entrance exams for prospects.'::text description,
         'sensitive'::text sensitivity
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, module.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_row pr
join public.modules module on module.slug = 'admissions'
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();

with mappings(role_slug, locked) as (
  values ('school_administrator', true), ('admissions_officer', true)
)
insert into public.role_template_permissions(role_template_id, permission_id, granted, locked)
select role.id, permission.id, true, mappings.locked
from mappings
join public.role_templates role on role.slug = mappings.role_slug
join public.permissions permission on permission.code = 'admissions.exam.manage'
on conflict (role_template_id, permission_id) do update
set granted = true, locked = excluded.locked, updated_at = now();

-- ---------------------------------------------------------------------------
-- Narrow cross-module read access to question banks/questions, mirroring
-- 000088's subjects_select_examinations_access shape exactly.
-- ---------------------------------------------------------------------------

create policy question_banks_select_admissions_exam_access
on public.question_banks for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'examinations')
  and public.has_tenant_permission(tenant_id, 'admissions.exam.manage')
);

create policy questions_select_admissions_exam_access
on public.questions for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'examinations')
  and public.has_tenant_permission(tenant_id, 'admissions.exam.manage')
);

-- ---------------------------------------------------------------------------
-- resolve_admissions_exam_actor - mirrors resolve_examination_actor's
-- shape exactly, requiring BOTH modules active (the user's explicit
-- requirement) and resolving audit module_id from 'admissions' (this is
-- admissions-domain data, matching save_admissions_assessment's own
-- module resolution).
-- ---------------------------------------------------------------------------

create function public.resolve_admissions_exam_actor(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_permission_code text
)
returns table (
  actor_profile_id uuid,
  actor_auth_user_id uuid,
  membership_id uuid,
  module_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership_id uuid;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ADMISSIONS_EXAM_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'ADMISSIONS_EXAM_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ADMISSIONS_EXAM_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ADMISSIONS_EXAM_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'admissions')
    or not public.has_active_tenant_module(p_tenant_id, 'examinations')
  then
    raise exception 'ADMISSIONS_EXAM_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, p_permission_code) then
    raise exception 'ADMISSIONS_EXAM_FORBIDDEN';
  end if;

  select m.id
  into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'admissions'
    and mo.is_active = true;

  if v_module_id is null then
    raise exception 'ADMISSIONS_EXAM_AUDIT_MODULE_NOT_FOUND';
  end if;

  return query select v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id;
end;
$$;

revoke all on function public.resolve_admissions_exam_actor(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Exam CRUD - mirrors create_assessment/update_assessment/archive_assessment
-- exactly, minus subject/academic_level/department scoping (none exists on
-- this table) and minus the review/approval branch (no approval tier here).
-- ---------------------------------------------------------------------------

create function public.create_admissions_exam(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_title text := nullif(trim(p_payload->>'title'), '');
  v_duration_minutes integer := (p_payload->>'duration_minutes')::integer;
  v_status text := coalesce(p_payload->>'status', 'draft');
  v_scheduled_opens_at timestamptz := nullif(p_payload->>'scheduled_opens_at', '')::timestamptz;
  v_scheduled_closes_at timestamptz := nullif(p_payload->>'scheduled_closes_at', '')::timestamptz;
  v_passing_score numeric := nullif(p_payload->>'passing_score', '')::numeric;
  v_randomize_questions boolean := coalesce((p_payload->>'randomize_questions')::boolean, false);
  v_randomize_options boolean := coalesce((p_payload->>'randomize_options')::boolean, false);
  v_question_pick_count integer := nullif(p_payload->>'question_pick_count', '')::integer;
  v_enable_proctoring boolean := coalesce((p_payload->>'enable_proctoring')::boolean, false);
  v_reveal_results_immediately boolean := coalesce((p_payload->>'reveal_results_immediately')::boolean, false);
  v_id uuid;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  if v_title is null then
    raise exception 'ADMISSIONS_EXAM_TITLE_REQUIRED';
  end if;

  if v_duration_minutes is null or v_duration_minutes <= 0 then
    raise exception 'ADMISSIONS_EXAM_INVALID_DURATION';
  end if;

  if v_status is null or v_status not in ('draft', 'scheduled') then
    raise exception 'ADMISSIONS_EXAM_INVALID_STATUS';
  end if;

  if v_status = 'scheduled' and (v_scheduled_opens_at is null or v_scheduled_closes_at is null) then
    raise exception 'ADMISSIONS_EXAM_SCHEDULE_REQUIRED';
  end if;

  if v_scheduled_opens_at is not null and v_scheduled_closes_at is not null
    and v_scheduled_opens_at > v_scheduled_closes_at
  then
    raise exception 'ADMISSIONS_EXAM_INVALID_SCHEDULE_WINDOW';
  end if;

  if v_passing_score is not null and v_passing_score < 0 then
    raise exception 'ADMISSIONS_EXAM_INVALID_PASSING_SCORE';
  end if;

  if v_question_pick_count is not null and v_question_pick_count <= 0 then
    raise exception 'ADMISSIONS_EXAM_INVALID_QUESTION_PICK_COUNT';
  end if;

  insert into public.admissions_exams (
    tenant_id, title, duration_minutes, status, scheduled_opens_at, scheduled_closes_at,
    passing_score, randomize_questions, randomize_options, question_pick_count,
    enable_proctoring, reveal_results_immediately, created_by_profile_id
  )
  values (
    p_tenant_id, v_title, v_duration_minutes, v_status, v_scheduled_opens_at, v_scheduled_closes_at,
    v_passing_score, v_randomize_questions, v_randomize_options, v_question_pick_count,
    v_enable_proctoring, v_reveal_results_immediately, v_actor.actor_profile_id
  )
  returning admissions_exams.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam.created', 'admissions_exam', v_id, 'success', 'server_action',
    jsonb_build_object(
      'title', v_title, 'duration_minutes', v_duration_minutes, 'status', v_status,
      'scheduled_opens_at', v_scheduled_opens_at, 'scheduled_closes_at', v_scheduled_closes_at,
      'passing_score', v_passing_score, 'randomize_questions', v_randomize_questions,
      'randomize_options', v_randomize_options, 'question_pick_count', v_question_pick_count,
      'enable_proctoring', v_enable_proctoring, 'reveal_results_immediately', v_reveal_results_immediately
    ),
    jsonb_build_object('description', 'Admissions exam was created through the admissions RPC.')
  );

  return query select v_id;
end;
$$;

create function public.update_admissions_exam(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.admissions_exams%rowtype;
  v_title text := nullif(trim(p_payload->>'title'), '');
  v_duration_minutes integer := (p_payload->>'duration_minutes')::integer;
  v_status text := coalesce(p_payload->>'status', 'draft');
  v_scheduled_opens_at timestamptz := nullif(p_payload->>'scheduled_opens_at', '')::timestamptz;
  v_scheduled_closes_at timestamptz := nullif(p_payload->>'scheduled_closes_at', '')::timestamptz;
  v_passing_score numeric := nullif(p_payload->>'passing_score', '')::numeric;
  v_randomize_questions boolean := coalesce((p_payload->>'randomize_questions')::boolean, false);
  v_randomize_options boolean := coalesce((p_payload->>'randomize_options')::boolean, false);
  v_question_pick_count integer := nullif(p_payload->>'question_pick_count', '')::integer;
  v_enable_proctoring boolean := coalesce((p_payload->>'enable_proctoring')::boolean, false);
  v_reveal_results_immediately boolean := coalesce((p_payload->>'reveal_results_immediately')::boolean, false);
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select * into v_existing
  from public.admissions_exams e
  where e.id = p_id and e.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_EXAM_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'ADMISSIONS_EXAM_STALE';
  end if;
  if v_existing.status not in ('draft', 'scheduled') then
    raise exception 'ADMISSIONS_EXAM_NOT_EDITABLE';
  end if;

  if v_title is null then
    raise exception 'ADMISSIONS_EXAM_TITLE_REQUIRED';
  end if;

  if v_duration_minutes is null or v_duration_minutes <= 0 then
    raise exception 'ADMISSIONS_EXAM_INVALID_DURATION';
  end if;

  if v_status is null or v_status not in ('draft', 'scheduled') then
    raise exception 'ADMISSIONS_EXAM_INVALID_STATUS';
  end if;

  if v_status = 'scheduled' and (v_scheduled_opens_at is null or v_scheduled_closes_at is null) then
    raise exception 'ADMISSIONS_EXAM_SCHEDULE_REQUIRED';
  end if;

  if v_scheduled_opens_at is not null and v_scheduled_closes_at is not null
    and v_scheduled_opens_at > v_scheduled_closes_at
  then
    raise exception 'ADMISSIONS_EXAM_INVALID_SCHEDULE_WINDOW';
  end if;

  if v_passing_score is not null and v_passing_score < 0 then
    raise exception 'ADMISSIONS_EXAM_INVALID_PASSING_SCORE';
  end if;

  if v_question_pick_count is not null and v_question_pick_count <= 0 then
    raise exception 'ADMISSIONS_EXAM_INVALID_QUESTION_PICK_COUNT';
  end if;

  update public.admissions_exams
  set title = v_title,
      duration_minutes = v_duration_minutes,
      status = v_status,
      scheduled_opens_at = v_scheduled_opens_at,
      scheduled_closes_at = v_scheduled_closes_at,
      passing_score = v_passing_score,
      randomize_questions = v_randomize_questions,
      randomize_options = v_randomize_options,
      question_pick_count = v_question_pick_count,
      enable_proctoring = v_enable_proctoring,
      reveal_results_immediately = v_reveal_results_immediately
  where admissions_exams.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam.updated', 'admissions_exam', p_id, 'success', 'server_action',
    to_jsonb(v_existing),
    jsonb_build_object(
      'title', v_title, 'duration_minutes', v_duration_minutes, 'status', v_status,
      'scheduled_opens_at', v_scheduled_opens_at, 'scheduled_closes_at', v_scheduled_closes_at,
      'passing_score', v_passing_score, 'randomize_questions', v_randomize_questions,
      'randomize_options', v_randomize_options, 'question_pick_count', v_question_pick_count,
      'enable_proctoring', v_enable_proctoring, 'reveal_results_immediately', v_reveal_results_immediately
    ),
    jsonb_build_object('description', 'Admissions exam was updated through the admissions RPC.')
  );

  return query select p_id;
end;
$$;

create function public.archive_admissions_exam(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.admissions_exams%rowtype;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select * into v_existing
  from public.admissions_exams e
  where e.id = p_id and e.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_EXAM_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'ADMISSIONS_EXAM_STALE';
  end if;
  if v_existing.status = 'archived' then
    raise exception 'ADMISSIONS_EXAM_ALREADY_ARCHIVED';
  end if;

  update public.admissions_exams
  set status = 'archived'
  where admissions_exams.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam.archived', 'admissions_exam', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object('description', 'Admissions exam was archived through the admissions RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Question attachment - mirrors add_assessment_questions/
-- remove_assessment_question, minus the "bank scope vs assessment scope"
-- mismatch check (admissions_exams has no scope fields to mismatch
-- against). Still calls has_question_bank_scope so an officer only pulls
-- from banks their own membership scope actually covers - reuses the
-- existing scope system rather than inventing a new one.
--
-- remove_admissions_exam_question deliberately does NOT yet check for
-- session answers/session-question assignment (admissions_exam_session_
-- answers/admissions_exam_session_questions don't exist until Phase 2) -
-- forward-fixed once those tables land.
-- ---------------------------------------------------------------------------

create function public.add_admissions_exam_questions(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_exam public.admissions_exams%rowtype;
  v_bank public.question_banks%rowtype;
  v_question public.questions%rowtype;
  v_exam_id uuid := (p_payload->>'admissions_exam_id')::uuid;
  v_items jsonb := p_payload->'questions';
  v_item jsonb;
  v_question_id uuid;
  v_points_override numeric;
  v_next_sequence integer;
  v_id uuid;
  v_question_ids uuid[] := array[]::uuid[];
  v_constraint text;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'ADMISSIONS_EXAM_QUESTIONS_REQUIRED';
  end if;

  select * into v_exam
  from public.admissions_exams e
  where e.id = v_exam_id and e.tenant_id = p_tenant_id
  for update;

  if v_exam.id is null then
    raise exception 'ADMISSIONS_EXAM_NOT_FOUND';
  end if;
  if v_exam.status not in ('draft', 'scheduled') then
    raise exception 'ADMISSIONS_EXAM_NOT_EDITABLE';
  end if;

  select coalesce(max(sequence), 0)
  into v_next_sequence
  from public.admissions_exam_questions
  where admissions_exam_id = v_exam_id and tenant_id = p_tenant_id;

  for v_item in select * from jsonb_array_elements(v_items)
  loop
    v_question_id := (v_item->>'question_id')::uuid;
    v_points_override := nullif(v_item->>'points_override', '')::numeric;

    select * into v_question
    from public.questions q
    where q.id = v_question_id and q.tenant_id = p_tenant_id;

    if v_question.id is null then
      raise exception 'ADMISSIONS_EXAM_QUESTION_NOT_FOUND';
    end if;
    if v_question.status <> 'active' then
      raise exception 'ADMISSIONS_EXAM_QUESTION_NOT_ACTIVE';
    end if;

    select * into v_bank
    from public.question_banks qb
    where qb.id = v_question.question_bank_id and qb.tenant_id = p_tenant_id;

    if v_bank.id is null then
      raise exception 'ADMISSIONS_EXAM_QUESTION_BANK_NOT_FOUND';
    end if;
    if v_bank.status <> 'active' then
      raise exception 'ADMISSIONS_EXAM_QUESTION_BANK_NOT_ACTIVE';
    end if;
    if not public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id) then
      raise exception 'ADMISSIONS_EXAM_FORBIDDEN';
    end if;

    if v_points_override is null then
      raise exception 'ADMISSIONS_EXAM_QUESTION_POINTS_REQUIRED';
    elsif v_points_override <= 0 then
      raise exception 'ADMISSIONS_EXAM_QUESTION_INVALID_POINTS';
    end if;

    v_next_sequence := v_next_sequence + 1;

    insert into public.admissions_exam_questions (tenant_id, admissions_exam_id, question_id, sequence, points_override)
    values (p_tenant_id, v_exam_id, v_question_id, v_next_sequence, v_points_override)
    returning admissions_exam_questions.id into v_id;

    v_question_ids := array_append(v_question_ids, v_question_id);

    id := v_id;
    return next;
  end loop;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_question.batch_created', 'admissions_exam', v_exam_id, 'success', 'server_action',
    jsonb_build_object('question_ids', to_jsonb(v_question_ids), 'count', array_length(v_question_ids, 1)),
    jsonb_build_object('description', 'Questions were attached to an admissions exam in a batch through the admissions RPC.')
  );

  return;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'admissions_exam_questions_exam_sequence_key' then
      raise exception 'ADMISSIONS_EXAM_QUESTION_SEQUENCE_TAKEN';
    end if;
    raise exception 'ADMISSIONS_EXAM_QUESTION_DUPLICATE';
end;
$$;

create function public.remove_admissions_exam_question(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.admissions_exam_questions%rowtype;
  v_exam public.admissions_exams%rowtype;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select * into v_existing
  from public.admissions_exam_questions aq
  where aq.id = p_id and aq.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_EXAM_QUESTION_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'ADMISSIONS_EXAM_QUESTION_STALE';
  end if;

  select * into v_exam
  from public.admissions_exams e
  where e.id = v_existing.admissions_exam_id and e.tenant_id = p_tenant_id
  for update;

  if v_exam.status not in ('draft', 'scheduled') then
    raise exception 'ADMISSIONS_EXAM_NOT_EDITABLE';
  end if;

  delete from public.admissions_exam_questions where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_question.deleted', 'admissions_exam_question', p_id, 'success', 'server_action',
    jsonb_build_object('question_id', v_existing.question_id, 'sequence', v_existing.sequence),
    jsonb_build_object('description', 'Question was removed from an admissions exam through the admissions RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Packages - a pure organizing/batch-assignment/reporting construct (per
-- the user's confirmed design). Grouping several exams (subjects) together
-- for one admission cycle so they can be assigned to a batch of prospects
-- and graded/reviewed together (Phase 2/3) - access codes still stay
-- per-exam, not per-package.
-- ---------------------------------------------------------------------------

create function public.create_admissions_exam_package(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_title text := nullif(trim(p_payload->>'title'), '');
  v_admission_period_id uuid := nullif(p_payload->>'admission_period_id', '')::uuid;
  v_id uuid;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  if v_title is null then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_TITLE_REQUIRED';
  end if;

  if v_admission_period_id is not null and not exists (
    select 1 from public.admission_periods p where p.id = v_admission_period_id and p.tenant_id = p_tenant_id
  ) then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_INVALID_PERIOD';
  end if;

  insert into public.admissions_exam_packages (tenant_id, title, admission_period_id, created_by_profile_id)
  values (p_tenant_id, v_title, v_admission_period_id, v_actor.actor_profile_id)
  returning admissions_exam_packages.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_package.created', 'admissions_exam_package', v_id, 'success', 'server_action',
    jsonb_build_object('title', v_title, 'admission_period_id', v_admission_period_id),
    jsonb_build_object('description', 'Admissions exam package was created through the admissions RPC.')
  );

  return query select v_id;
end;
$$;

create function public.update_admissions_exam_package(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.admissions_exam_packages%rowtype;
  v_title text := nullif(trim(p_payload->>'title'), '');
  v_admission_period_id uuid := nullif(p_payload->>'admission_period_id', '')::uuid;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select * into v_existing
  from public.admissions_exam_packages p
  where p.id = p_id and p.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_STALE';
  end if;
  if v_existing.status = 'archived' then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_ALREADY_ARCHIVED';
  end if;

  if v_title is null then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_TITLE_REQUIRED';
  end if;

  if v_admission_period_id is not null and not exists (
    select 1 from public.admission_periods p where p.id = v_admission_period_id and p.tenant_id = p_tenant_id
  ) then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_INVALID_PERIOD';
  end if;

  update public.admissions_exam_packages
  set title = v_title,
      admission_period_id = v_admission_period_id
  where admissions_exam_packages.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_package.updated', 'admissions_exam_package', p_id, 'success', 'server_action',
    to_jsonb(v_existing),
    jsonb_build_object('title', v_title, 'admission_period_id', v_admission_period_id),
    jsonb_build_object('description', 'Admissions exam package was updated through the admissions RPC.')
  );

  return query select p_id;
end;
$$;

create function public.archive_admissions_exam_package(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.admissions_exam_packages%rowtype;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select * into v_existing
  from public.admissions_exam_packages p
  where p.id = p_id and p.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_STALE';
  end if;
  if v_existing.status = 'archived' then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_ALREADY_ARCHIVED';
  end if;

  update public.admissions_exam_packages
  set status = 'archived'
  where admissions_exam_packages.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_package.archived', 'admissions_exam_package', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object('description', 'Admissions exam package was archived through the admissions RPC.')
  );

  return query select p_id;
end;
$$;

create function public.add_admissions_exams_to_package(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_package public.admissions_exam_packages%rowtype;
  v_exam public.admissions_exams%rowtype;
  v_package_id uuid := (p_payload->>'package_id')::uuid;
  v_exam_ids jsonb := p_payload->'admissions_exam_ids';
  v_item jsonb;
  v_exam_id uuid;
  v_next_sequence integer;
  v_id uuid;
  v_exam_ids_added uuid[] := array[]::uuid[];
  v_constraint text;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  if v_exam_ids is null or jsonb_typeof(v_exam_ids) <> 'array' or jsonb_array_length(v_exam_ids) = 0 then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_ITEMS_REQUIRED';
  end if;

  select * into v_package
  from public.admissions_exam_packages p
  where p.id = v_package_id and p.tenant_id = p_tenant_id
  for update;

  if v_package.id is null then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_NOT_FOUND';
  end if;
  if v_package.status = 'archived' then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_ALREADY_ARCHIVED';
  end if;

  select coalesce(max(sequence), 0)
  into v_next_sequence
  from public.admissions_exam_package_items
  where package_id = v_package_id and tenant_id = p_tenant_id;

  for v_item in select * from jsonb_array_elements(v_exam_ids)
  loop
    v_exam_id := (v_item#>>'{}')::uuid;

    select * into v_exam
    from public.admissions_exams e
    where e.id = v_exam_id and e.tenant_id = p_tenant_id;

    if v_exam.id is null then
      raise exception 'ADMISSIONS_EXAM_NOT_FOUND';
    end if;

    v_next_sequence := v_next_sequence + 1;

    insert into public.admissions_exam_package_items (tenant_id, package_id, admissions_exam_id, sequence)
    values (p_tenant_id, v_package_id, v_exam_id, v_next_sequence)
    returning admissions_exam_package_items.id into v_id;

    v_exam_ids_added := array_append(v_exam_ids_added, v_exam_id);

    id := v_id;
    return next;
  end loop;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_package_item.batch_created', 'admissions_exam_package', v_package_id, 'success', 'server_action',
    jsonb_build_object('admissions_exam_ids', to_jsonb(v_exam_ids_added), 'count', array_length(v_exam_ids_added, 1)),
    jsonb_build_object('description', 'Exams were attached to an admissions exam package in a batch through the admissions RPC.')
  );

  return;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'admissions_exam_package_items_package_sequence_key' then
      raise exception 'ADMISSIONS_EXAM_PACKAGE_ITEM_SEQUENCE_TAKEN';
    end if;
    raise exception 'ADMISSIONS_EXAM_PACKAGE_ITEM_DUPLICATE';
end;
$$;

create function public.remove_admissions_exam_from_package(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.admissions_exam_package_items%rowtype;
begin
  select * into v_actor from public.resolve_admissions_exam_actor(p_tenant_id, p_tenant_slug, 'admissions.exam.manage');

  select * into v_existing
  from public.admissions_exam_package_items i
  where i.id = p_id and i.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSIONS_EXAM_PACKAGE_ITEM_NOT_FOUND';
  end if;

  delete from public.admissions_exam_package_items where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admissions.exam_package_item.deleted', 'admissions_exam_package_item', p_id, 'success', 'server_action',
    jsonb_build_object('admissions_exam_id', v_existing.admissions_exam_id, 'sequence', v_existing.sequence),
    jsonb_build_object('description', 'Exam was removed from an admissions exam package through the admissions RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants - execute revoked from public/anon by default, granted to
-- authenticated only, matching every RPC in this codebase.
-- ---------------------------------------------------------------------------

revoke all on function public.create_admissions_exam(uuid, text, jsonb) from public, anon;
revoke all on function public.update_admissions_exam(uuid, text, uuid, timestamptz, jsonb) from public, anon;
revoke all on function public.archive_admissions_exam(uuid, text, uuid, timestamptz) from public, anon;
revoke all on function public.add_admissions_exam_questions(uuid, text, jsonb) from public, anon;
revoke all on function public.remove_admissions_exam_question(uuid, text, uuid, timestamptz) from public, anon;
revoke all on function public.create_admissions_exam_package(uuid, text, jsonb) from public, anon;
revoke all on function public.update_admissions_exam_package(uuid, text, uuid, timestamptz, jsonb) from public, anon;
revoke all on function public.archive_admissions_exam_package(uuid, text, uuid, timestamptz) from public, anon;
revoke all on function public.add_admissions_exams_to_package(uuid, text, jsonb) from public, anon;
revoke all on function public.remove_admissions_exam_from_package(uuid, text, uuid) from public, anon;

grant execute on function public.create_admissions_exam(uuid, text, jsonb) to authenticated;
grant execute on function public.update_admissions_exam(uuid, text, uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.archive_admissions_exam(uuid, text, uuid, timestamptz) to authenticated;
grant execute on function public.add_admissions_exam_questions(uuid, text, jsonb) to authenticated;
grant execute on function public.remove_admissions_exam_question(uuid, text, uuid, timestamptz) to authenticated;
grant execute on function public.create_admissions_exam_package(uuid, text, jsonb) to authenticated;
grant execute on function public.update_admissions_exam_package(uuid, text, uuid, timestamptz, jsonb) to authenticated;
grant execute on function public.archive_admissions_exam_package(uuid, text, uuid, timestamptz) to authenticated;
grant execute on function public.add_admissions_exams_to_package(uuid, text, jsonb) to authenticated;
grant execute on function public.remove_admissions_exam_from_package(uuid, text, uuid) to authenticated;
