-- S11-2 (Epic 7, Story 7.2): Create assessments from academic structures and
-- question banks.
--
-- Second story against the examinations domain (000059_examination_question_
-- banks.sql). Reuses resolve_examination_actor unchanged (no new parameter,
-- no default added to the existing signature - see 000059's own header for
-- why that would be dangerous) and follows the same one-scope-check-
-- function-per-entity-type convention with a new has_assessment_scope
-- rather than generalizing has_question_bank_scope.
--
-- assessments' status/schedule-window shape mirrors admission_periods
-- (000043_admission_periods.sql) exactly: draft/scheduled/active/completed/
-- archived status, nullable opens_at/closes_at with a window-validity check.
-- This story's own RPCs only ever set draft/scheduled - active/completed
-- are Story 7.3/7.4's concern (delivery, grading completion).
--
-- assessment_questions.question_id is on delete restrict toward questions,
-- directly closing out 000059's own Debug Log note that hard delete on
-- questions/question_banks needed revisiting once a real referencing table
-- existed. delete_question and delete_question_bank (both defined in
-- 000059, still unpushed as of this migration) are updated in place with
-- dependent-row guards mirroring delete_fee_category's exact
-- FINANCE_FEE_CATEGORY_HAS_FEE_STRUCTURES precedent - see that migration
-- edit for the guard bodies themselves.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.assessment.read', 'examinations', 'assessment', 'read', 'Read tenant assessments within assigned scope.', 'sensitive'),
    ('examinations.assessment.manage', 'examinations', 'assessment', 'manage', 'Create, update, archive, and delete tenant assessments within assigned scope.', 'sensitive')
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, m.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_rows pr
join public.modules m on m.slug = pr.module_slug
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();

-- Deliberately excludes ict_administrator, matching 000059's exact
-- reasoning - no legitimate ICT-support use case for assessment content.
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'examinations.assessment.read', true),
    ('school_administrator', 'examinations.assessment.manage', true),
    ('hod', 'examinations.assessment.read', true),
    ('hod', 'examinations.assessment.manage', true),
    ('teacher', 'examinations.assessment.read', true),
    ('teacher', 'examinations.assessment.manage', true)
)
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- Scope helper (byte-for-byte mirror of has_question_bank_scope, substituting
-- the unrestricted-check permission to examinations.assessment.manage - do
-- not generalize the two into one parameterized helper, matching the
-- codebase's has_student_scope/has_guardian_scope precedent)
-- ---------------------------------------------------------------------------

create or replace function public.has_assessment_scope(
  target_tenant_id uuid,
  target_academic_level_id uuid,
  target_department_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.memberships m
    join public.user_profiles up on up.id = m.user_profile_id
    join public.role_templates rt on rt.id = m.role_template_id
    where m.tenant_id = target_tenant_id
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
      and (
        m.scope = '"*"'::jsonb
        or m.scope -> 'academicLevelIds' = 'true'::jsonb
        or m.scope -> 'departmentIds' = 'true'::jsonb
        or m.scope ->> 'academicLevelIds' = '*'
        or m.scope ->> 'departmentIds' = '*'
        or (
          m.scope -> 'academicLevelIds' is null
          and m.scope -> 'departmentIds' is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'examinations.assessment.manage'
              and rtp.granted = true
          )
        )
        or (
          target_academic_level_id is not null
          and m.scope -> 'academicLevelIds' ? target_academic_level_id::text
        )
        or (
          target_department_id is not null
          and m.scope -> 'departmentIds' ? target_department_id::text
        )
        or (
          target_academic_level_id is null
          and target_department_id is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'examinations.assessment.manage'
              and rtp.granted = true
          )
        )
      )
  )
$$;

comment on function public.has_assessment_scope(uuid, uuid, uuid)
is 'Stable RLS helper: true if the authenticated actor''s membership scope for target_tenant_id is unrestricted (no academicLevelIds/departmentIds populated, requires examinations.assessment.manage) or explicitly includes the target assessment''s academic_level_id or department_id. An assessment with no academic placement (both target ids null) is visible/manageable to any actor holding examinations.assessment.manage regardless of scope restriction. Deliberately duplicates has_question_bank_scope rather than generalizing it, matching the has_student_scope/has_guardian_scope precedent.';

-- ---------------------------------------------------------------------------
-- assessments
--
-- subject_id required, academic_level_id/department_id optional - same
-- shape as question_banks. Participant rules (AC1) are implicitly defined
-- by these same academic_level_id/department_id columns (a student is
-- eligible if their own placement matches) rather than a separate
-- participant-list table; Story 7.3 enforces this at delivery time.
-- total_points is deliberately not stored here - computed at read time over
-- assessment_questions, respecting points_override.
-- ---------------------------------------------------------------------------

create table public.assessments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  subject_id uuid not null references public.subjects(id) on delete restrict,
  academic_level_id uuid references public.academic_levels(id) on delete set null,
  department_id uuid references public.departments(id) on delete set null,
  duration_minutes integer not null check (duration_minutes > 0),
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'active', 'completed', 'archived')),
  scheduled_opens_at timestamptz,
  scheduled_closes_at timestamptz,
  passing_score numeric check (passing_score is null or passing_score >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assessments_schedule_window_valid check (
    scheduled_opens_at is null or scheduled_closes_at is null or scheduled_opens_at <= scheduled_closes_at
  ),
  constraint assessments_scheduled_requires_window check (
    status <> 'scheduled' or (scheduled_opens_at is not null and scheduled_closes_at is not null)
  )
);

create index idx_assessments_tenant_status on public.assessments (tenant_id, status);
create index idx_assessments_tenant_subject on public.assessments (tenant_id, subject_id);

create trigger assessments_set_updated_at
before update on public.assessments
for each row execute function public.set_updated_at();

alter table public.assessments enable row level security;
create policy assessments_select_permitted
on public.assessments for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'examinations')
  and public.has_tenant_permission(tenant_id, 'examinations.assessment.read')
  and public.has_assessment_scope(tenant_id, academic_level_id, department_id)
);
revoke all on public.assessments from public, anon, authenticated;
grant select on public.assessments to authenticated;

-- ---------------------------------------------------------------------------
-- assessment_questions
--
-- question_id is on delete restrict (not cascade) - a question referenced
-- by an assessment must not be silently orphaned by a question deletion;
-- delete_question/delete_question_bank were updated in 000059 to guard
-- against this explicitly rather than let the FK surface a raw error.
-- ---------------------------------------------------------------------------

create table public.assessment_questions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete restrict,
  sequence integer not null check (sequence > 0 and sequence <= 1000),
  points_override numeric check (points_override is null or points_override > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint assessment_questions_assessment_question_key unique (assessment_id, question_id),
  constraint assessment_questions_assessment_sequence_key unique (assessment_id, sequence)
);

create index idx_assessment_questions_tenant_assessment on public.assessment_questions (tenant_id, assessment_id);
create index idx_assessment_questions_tenant_question on public.assessment_questions (tenant_id, question_id);

create trigger assessment_questions_set_updated_at
before update on public.assessment_questions
for each row execute function public.set_updated_at();

alter table public.assessment_questions enable row level security;
create policy assessment_questions_select_permitted
on public.assessment_questions for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'examinations')
  and public.has_tenant_permission(tenant_id, 'examinations.assessment.read')
  and exists (
    select 1
    from public.assessments a
    where a.id = assessment_questions.assessment_id
      and a.tenant_id = assessment_questions.tenant_id
      and public.has_assessment_scope(a.tenant_id, a.academic_level_id, a.department_id)
  )
);
revoke all on public.assessment_questions from public, anon, authenticated;
grant select on public.assessment_questions to authenticated;

-- ---------------------------------------------------------------------------
-- assessments RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_assessment(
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
  v_subject_id uuid := (p_payload->>'subject_id')::uuid;
  v_academic_level_id uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department_id uuid := nullif(p_payload->>'department_id', '')::uuid;
  v_duration_minutes integer := (p_payload->>'duration_minutes')::integer;
  v_status text := coalesce(p_payload->>'status', 'draft');
  v_scheduled_opens_at timestamptz := nullif(p_payload->>'scheduled_opens_at', '')::timestamptz;
  v_scheduled_closes_at timestamptz := nullif(p_payload->>'scheduled_closes_at', '')::timestamptz;
  v_passing_score numeric := nullif(p_payload->>'passing_score', '')::numeric;
  v_id uuid;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  if v_title is null then
    raise exception 'EXAMINATION_ASSESSMENT_TITLE_REQUIRED';
  end if;

  if v_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = v_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SUBJECT';
  end if;

  if v_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = v_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_ACADEMIC_LEVEL';
  end if;

  if v_department_id is not null and not exists (
    select 1 from public.departments d where d.id = v_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DEPARTMENT';
  end if;

  if not public.has_assessment_scope(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_duration_minutes is null or v_duration_minutes <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DURATION';
  end if;

  -- These RPCs only ever set draft/scheduled - active/completed/archived
  -- are set by later stories' own RPCs (delivery, grading, archive_assessment).
  if v_status is null or v_status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_STATUS';
  end if;

  if v_status = 'scheduled' and (v_scheduled_opens_at is null or v_scheduled_closes_at is null) then
    raise exception 'EXAMINATION_ASSESSMENT_SCHEDULE_REQUIRED';
  end if;

  if v_scheduled_opens_at is not null and v_scheduled_closes_at is not null
    and v_scheduled_opens_at > v_scheduled_closes_at
  then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SCHEDULE_WINDOW';
  end if;

  if v_passing_score is not null and v_passing_score < 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_PASSING_SCORE';
  end if;

  insert into public.assessments (
    tenant_id, title, subject_id, academic_level_id, department_id,
    duration_minutes, status, scheduled_opens_at, scheduled_closes_at, passing_score
  )
  values (
    p_tenant_id, v_title, v_subject_id, v_academic_level_id, v_department_id,
    v_duration_minutes, v_status, v_scheduled_opens_at, v_scheduled_closes_at, v_passing_score
  )
  returning assessments.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.created', 'assessment', v_id, 'success', 'server_action',
    jsonb_build_object(
      'title', v_title, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id,
      'department_id', v_department_id, 'duration_minutes', v_duration_minutes, 'status', v_status,
      'scheduled_opens_at', v_scheduled_opens_at, 'scheduled_closes_at', v_scheduled_closes_at,
      'passing_score', v_passing_score
    ),
    jsonb_build_object('description', 'Assessment was created through the examinations RPC.')
  );

  return query select v_id;
end;
$$;

create or replace function public.update_assessment(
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
  v_existing public.assessments%rowtype;
  v_title text := nullif(trim(p_payload->>'title'), '');
  v_subject_id uuid := (p_payload->>'subject_id')::uuid;
  v_academic_level_id uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department_id uuid := nullif(p_payload->>'department_id', '')::uuid;
  v_duration_minutes integer := (p_payload->>'duration_minutes')::integer;
  v_status text := coalesce(p_payload->>'status', 'draft');
  v_scheduled_opens_at timestamptz := nullif(p_payload->>'scheduled_opens_at', '')::timestamptz;
  v_scheduled_closes_at timestamptz := nullif(p_payload->>'scheduled_closes_at', '')::timestamptz;
  v_passing_score numeric := nullif(p_payload->>'passing_score', '')::numeric;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_existing
  from public.assessments a
  where a.id = p_id and a.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_ASSESSMENT_STALE';
  end if;

  -- Code review follow-up: an assessment must still be draft/scheduled to
  -- be edited at all - without this, update_assessment could silently
  -- un-archive an assessment (archive_assessment sets status='archived')
  -- and rewrite its content in the same call, since only the *new* status
  -- was ever validated, never the *existing* one. Mirrors the identical
  -- guard already present on add/update/remove_assessment_question.
  if v_existing.status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_EDITABLE';
  end if;

  -- A teacher must not be able to move an assessment into or out of scope
  -- they don't hold - check both the existing row's scope and the target.
  if not public.has_assessment_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_title is null then
    raise exception 'EXAMINATION_ASSESSMENT_TITLE_REQUIRED';
  end if;

  if v_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = v_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SUBJECT';
  end if;

  if v_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = v_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_ACADEMIC_LEVEL';
  end if;

  if v_department_id is not null and not exists (
    select 1 from public.departments d where d.id = v_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DEPARTMENT';
  end if;

  if not public.has_assessment_scope(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_duration_minutes is null or v_duration_minutes <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_DURATION';
  end if;

  if v_status is null or v_status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_STATUS';
  end if;

  if v_status = 'scheduled' and (v_scheduled_opens_at is null or v_scheduled_closes_at is null) then
    raise exception 'EXAMINATION_ASSESSMENT_SCHEDULE_REQUIRED';
  end if;

  if v_scheduled_opens_at is not null and v_scheduled_closes_at is not null
    and v_scheduled_opens_at > v_scheduled_closes_at
  then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_SCHEDULE_WINDOW';
  end if;

  if v_passing_score is not null and v_passing_score < 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_PASSING_SCORE';
  end if;

  update public.assessments
  set title = v_title,
      subject_id = v_subject_id,
      academic_level_id = v_academic_level_id,
      department_id = v_department_id,
      duration_minutes = v_duration_minutes,
      status = v_status,
      scheduled_opens_at = v_scheduled_opens_at,
      scheduled_closes_at = v_scheduled_closes_at,
      passing_score = v_passing_score
  where assessments.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.updated', 'assessment', p_id, 'success', 'server_action',
    jsonb_build_object(
      'title', v_existing.title, 'subject_id', v_existing.subject_id, 'academic_level_id', v_existing.academic_level_id,
      'department_id', v_existing.department_id, 'duration_minutes', v_existing.duration_minutes, 'status', v_existing.status,
      'scheduled_opens_at', v_existing.scheduled_opens_at, 'scheduled_closes_at', v_existing.scheduled_closes_at,
      'passing_score', v_existing.passing_score
    ),
    jsonb_build_object(
      'title', v_title, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id,
      'department_id', v_department_id, 'duration_minutes', v_duration_minutes, 'status', v_status,
      'scheduled_opens_at', v_scheduled_opens_at, 'scheduled_closes_at', v_scheduled_closes_at,
      'passing_score', v_passing_score
    ),
    jsonb_build_object('description', 'Assessment was updated through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.archive_assessment(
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
  v_existing public.assessments%rowtype;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_existing
  from public.assessments a
  where a.id = p_id and a.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_ASSESSMENT_STALE';
  end if;
  if v_existing.status = 'archived' then
    raise exception 'EXAMINATION_ASSESSMENT_ALREADY_ARCHIVED';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  update public.assessments
  set status = 'archived'
  where assessments.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.archived', 'assessment', p_id, 'success', 'server_action',
    jsonb_build_object('status', v_existing.status),
    jsonb_build_object('status', 'archived'),
    jsonb_build_object('description', 'Assessment was archived through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.delete_assessment(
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
  v_existing public.assessments%rowtype;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_existing
  from public.assessments a
  where a.id = p_id and a.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_ASSESSMENT_STALE';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  -- Deletion is only ever safe while still in draft - once scheduled/
  -- active/completed, real-world scheduling/activity is attached and
  -- archive is the correct deactivation path (Resolved Decision 13).
  if v_existing.status <> 'draft' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_DELETABLE';
  end if;

  -- on delete cascade removes this assessment's own assessment_questions
  -- rows; it does not touch the referenced questions themselves.
  delete from public.assessments where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.deleted', 'assessment', p_id, 'success', 'server_action',
    to_jsonb(v_existing),
    jsonb_build_object('description', 'Assessment was deleted through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- assessment_questions RPCs
--
-- One row at a time, matching questions/question_banks' exact CRUD
-- granularity - no bulk/batch attach endpoint.
-- ---------------------------------------------------------------------------

create or replace function public.add_assessment_question(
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
  v_assessment public.assessments%rowtype;
  v_bank public.question_banks%rowtype;
  v_assessment_id uuid := (p_payload->>'assessment_id')::uuid;
  v_question_id uuid := (p_payload->>'question_id')::uuid;
  v_sequence integer := (p_payload->>'sequence')::integer;
  v_points_override numeric := nullif(p_payload->>'points_override', '')::numeric;
  v_question public.questions%rowtype;
  v_id uuid;
  v_constraint text;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_assessment
  from public.assessments a
  where a.id = v_assessment_id and a.tenant_id = p_tenant_id
  for update;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;
  if v_assessment.status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_EDITABLE';
  end if;

  select * into v_question
  from public.questions q
  where q.id = v_question_id and q.tenant_id = p_tenant_id;

  if v_question.id is null then
    raise exception 'EXAMINATION_QUESTION_NOT_FOUND';
  end if;
  if v_question.status <> 'active' then
    raise exception 'EXAMINATION_QUESTION_NOT_ACTIVE';
  end if;

  -- The actor must be able to read the question's own bank, not just hold
  -- examinations.assessment.manage - otherwise a Teacher could attach a
  -- question from a bank they have no scope over.
  select * into v_bank
  from public.question_banks qb
  where qb.id = v_question.question_bank_id and qb.tenant_id = p_tenant_id;

  -- Code review follow-up: v_bank was never null-checked before being read
  -- into has_question_bank_scope - not reachable today given the schema's
  -- FK/tenant invariants (a question can't outlive its bank), but matches
  -- the explicit NOT_FOUND check create_question/update_question already
  -- perform on the identical lookup.
  if v_bank.id is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_FOUND';
  end if;
  if v_bank.status <> 'active' then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_ACTIVE';
  end if;
  if not public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  -- Code review follow-up: a question's bank must share the assessment's
  -- own academic scope (null on either side = unrestricted for that
  -- dimension), not merely be independently in-scope for the actor -
  -- otherwise a broadly-scoped actor could pull a Level-B question into a
  -- Level-A assessment with no rejection at any layer.
  if v_assessment.academic_level_id is not null
    and v_bank.academic_level_id is not null
    and v_bank.academic_level_id <> v_assessment.academic_level_id
  then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SCOPE_MISMATCH';
  end if;
  if v_assessment.department_id is not null
    and v_bank.department_id is not null
    and v_bank.department_id <> v_assessment.department_id
  then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SCOPE_MISMATCH';
  end if;

  if v_sequence is null or v_sequence <= 0 or v_sequence > 1000 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_REQUIRED';
  end if;

  if v_points_override is not null and v_points_override <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_INVALID_POINTS';
  end if;

  insert into public.assessment_questions (tenant_id, assessment_id, question_id, sequence, points_override)
  values (p_tenant_id, v_assessment_id, v_question_id, v_sequence, v_points_override)
  returning assessment_questions.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_question.created', 'assessment_question', v_id, 'success', 'server_action',
    jsonb_build_object(
      'assessment_id', v_assessment_id, 'question_id', v_question_id,
      'sequence', v_sequence, 'points_override', v_points_override
    ),
    jsonb_build_object('description', 'Question was attached to an assessment through the examinations RPC.')
  );

  return query select v_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'assessment_questions_assessment_sequence_key' then
      raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_TAKEN';
    end if;
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_DUPLICATE';
end;
$$;

create or replace function public.update_assessment_question(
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
  v_existing public.assessment_questions%rowtype;
  v_assessment public.assessments%rowtype;
  v_sequence integer := (p_payload->>'sequence')::integer;
  v_points_override numeric := nullif(p_payload->>'points_override', '')::numeric;
  v_constraint text;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_existing
  from public.assessment_questions aq
  where aq.id = p_id and aq.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_STALE';
  end if;

  -- Code review follow-up: this lookup must lock the assessment row (the
  -- way add_assessment_question already does) - otherwise a concurrent
  -- archive_assessment can flip status to 'archived' in the gap between
  -- this read and the update below, bypassing the draft/scheduled-only
  -- editability rule under a race.
  select * into v_assessment
  from public.assessments a
  where a.id = v_existing.assessment_id and a.tenant_id = p_tenant_id
  for update;

  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;
  if v_assessment.status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_EDITABLE';
  end if;

  if v_sequence is null or v_sequence <= 0 or v_sequence > 1000 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_REQUIRED';
  end if;

  if v_points_override is not null and v_points_override <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_INVALID_POINTS';
  end if;

  update public.assessment_questions
  set sequence = v_sequence,
      points_override = v_points_override
  where assessment_questions.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_question.updated', 'assessment_question', p_id, 'success', 'server_action',
    jsonb_build_object('sequence', v_existing.sequence, 'points_override', v_existing.points_override),
    jsonb_build_object('sequence', v_sequence, 'points_override', v_points_override),
    jsonb_build_object('description', 'Assessment question was updated through the examinations RPC.')
  );

  return query select p_id;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'assessment_questions_assessment_sequence_key' then
      raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_TAKEN';
    end if;
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_DUPLICATE';
end;
$$;

create or replace function public.remove_assessment_question(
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
  v_existing public.assessment_questions%rowtype;
  v_assessment public.assessments%rowtype;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select * into v_existing
  from public.assessment_questions aq
  where aq.id = p_id and aq.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_STALE';
  end if;

  -- Code review follow-up: locked for the same reason as
  -- update_assessment_question - prevents a concurrent archive_assessment
  -- from racing this read.
  select * into v_assessment
  from public.assessments a
  where a.id = v_existing.assessment_id and a.tenant_id = p_tenant_id
  for update;

  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;
  if v_assessment.status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_EDITABLE';
  end if;

  delete from public.assessment_questions where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_question.deleted', 'assessment_question', p_id, 'success', 'server_action',
    jsonb_build_object('question_id', v_existing.question_id, 'sequence', v_existing.sequence),
    jsonb_build_object('description', 'Question was removed from an assessment through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Scoped points-only read (code review follow-up)
--
-- questions_select_permitted (000059) requires examinations.question_bank.
-- read specifically, independent of examinations.assessment.read/.manage -
-- so an actor who can view an assessment but not its underlying question
-- bank (e.g. an HOD who reviews assessments but doesn't author question
-- content - Resolved Decision 1's own example) hits an RLS-invisible join
-- on every attached question, and a client-side total computed from that
-- join silently reads as 0. This function exposes only a computed sum -
-- never prompt/options/correct_answer, not even individual question rows -
-- to any actor holding examinations.assessment.read with scope over the
-- target assessment, independent of question_bank.read.
-- ---------------------------------------------------------------------------

create or replace function public.get_assessment_total_points(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (total_points numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.read');

  select * into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  return query
  select coalesce(sum(coalesce(aq.points_override, q.points)), 0)
  from public.assessment_questions aq
  join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
  where aq.assessment_id = p_assessment_id and aq.tenant_id = p_tenant_id;
end;
$$;

revoke all on function public.get_assessment_total_points(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.get_assessment_total_points(uuid, text, uuid) to authenticated;

revoke all on function public.create_assessment(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_assessment(uuid, text, jsonb) to authenticated;
revoke all on function public.update_assessment(uuid, text, uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.update_assessment(uuid, text, uuid, timestamptz, jsonb) to authenticated;
revoke all on function public.archive_assessment(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.archive_assessment(uuid, text, uuid, timestamptz) to authenticated;
revoke all on function public.delete_assessment(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.delete_assessment(uuid, text, uuid, timestamptz) to authenticated;

revoke all on function public.add_assessment_question(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.add_assessment_question(uuid, text, jsonb) to authenticated;
revoke all on function public.update_assessment_question(uuid, text, uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.update_assessment_question(uuid, text, uuid, timestamptz, jsonb) to authenticated;
revoke all on function public.remove_assessment_question(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.remove_assessment_question(uuid, text, uuid, timestamptz) to authenticated;
