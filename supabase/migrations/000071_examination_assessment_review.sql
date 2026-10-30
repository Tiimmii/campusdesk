-- Epic 7 follow-up: HOD/School Administrator review gate before an
-- assessment can be scheduled. A Teacher (or anyone lacking the new
-- examinations.assessment.approve permission) can create and configure an
-- assessment freely, but cannot move it into 'scheduled' - and therefore
-- cannot let a student ever start a session against it (start_assessment_
-- session/redeem_assessment_access_code already require status in
-- ('scheduled','active')) - without an in-scope HOD or School
-- Administrator approving it first.
--
-- Mirrors 000062's own anticipated shape almost exactly - its header
-- explicitly called out granting examinations.assessment.grade separately
-- from .manage "to set up Story 7.5's future .publish permission to slot
-- in the same way without retrofitting the split later." This is that
-- same pattern again: a new, narrower permission
-- (examinations.assessment.approve) layered on top of the existing
-- .manage authority, granted to school_administrator/hod only - NOT
-- teacher, since teacher is the one being reviewed.
--
-- 000059-000070 are all pushed to remote (confirmed via
-- `npx supabase migration list` before writing any SQL here) - every
-- change below is either a genuinely new object or a `create or replace`/
-- `alter table add column` forward-fix, never an edit to an already-pushed
-- migration in place.

-- ---------------------------------------------------------------------------
-- 1. New permission - granted to school_administrator/hod only
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.assessment.approve', 'examinations', 'assessment', 'approve', 'Review and approve or request changes to an assessment before it can be scheduled and taken by participants.', 'sensitive')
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

-- Deliberately excludes teacher - they are the one whose assessment gets
-- reviewed, not a reviewer themselves. Also excludes ict_administrator,
-- matching this domain's established reasoning (no legitimate ICT-support
-- use case for assessment content).
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'examinations.assessment.approve', true),
    ('hod', 'examinations.assessment.approve', true)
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
-- 2. New assessments columns
--
-- No reviewed_by/reviewed_at columns - matches this domain's established
-- minimalism (000062's own header: "that fact is recoverable from
-- audit_events alone" - correct_payment/grade_assessment_session_answer
-- don't store a corrected-by/graded-by column either). The hard CHECK
-- constraint is defense-in-depth mirroring the existing
-- assessments_scheduled_requires_window precedent on this same table -
-- belt-and-suspenders alongside the RPC-level check in section 3 below.
-- ---------------------------------------------------------------------------

alter table public.assessments
  add column review_status text not null default 'not_submitted'
    check (review_status in ('not_submitted', 'pending_review', 'approved', 'changes_requested')),
  add column review_notes text,
  add constraint assessments_scheduled_requires_review_approval
    check (status <> 'scheduled' or review_status = 'approved');

-- ---------------------------------------------------------------------------
-- 3. create_assessment / update_assessment forward-fixes (000060, pushed,
-- most recently forward-fixed by 000070) - the actual gate.
--
-- has_tenant_permission(tenant_id, code) is the exact two-arg boolean
-- helper already used directly in this domain's RLS policies (e.g.
-- assessments_select_permitted) - reused here as a non-blocking check
-- (unlike resolve_examination_actor, which is all-or-nothing) since a
-- .manage-only actor must still be allowed to call this RPC at all, just
-- constrained on the specific transition into 'scheduled'.
--
-- update_assessment additionally reverts an already-approved, still-
-- 'scheduled' assessment back to 'draft' + 'not_submitted' whenever a
-- non-approver edits it - a Teacher must not be able to silently change
-- content that already went live-pending without a fresh HOD look, and
-- reverting to 'draft' immediately closes the door to new sessions too
-- (start_assessment_session requires status in ('scheduled','active')).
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
  v_randomize_questions boolean := coalesce((p_payload->>'randomize_questions')::boolean, false);
  v_randomize_options boolean := coalesce((p_payload->>'randomize_options')::boolean, false);
  v_question_pick_count integer := nullif(p_payload->>'question_pick_count', '')::integer;
  v_enable_proctoring boolean := coalesce((p_payload->>'enable_proctoring')::boolean, false);
  v_can_approve boolean;
  v_review_status text := 'not_submitted';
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

  if v_question_pick_count is not null and v_question_pick_count <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_QUESTION_PICK_COUNT';
  end if;

  v_can_approve := public.has_tenant_permission(p_tenant_id, 'examinations.assessment.approve');

  if v_status = 'scheduled' then
    if not v_can_approve then
      raise exception 'EXAMINATION_ASSESSMENT_REVIEW_REQUIRED';
    end if;
    v_review_status := 'approved';
  end if;

  insert into public.assessments (
    tenant_id, title, subject_id, academic_level_id, department_id,
    duration_minutes, status, scheduled_opens_at, scheduled_closes_at, passing_score,
    randomize_questions, randomize_options, question_pick_count, enable_proctoring,
    review_status
  )
  values (
    p_tenant_id, v_title, v_subject_id, v_academic_level_id, v_department_id,
    v_duration_minutes, v_status, v_scheduled_opens_at, v_scheduled_closes_at, v_passing_score,
    v_randomize_questions, v_randomize_options, v_question_pick_count, v_enable_proctoring,
    v_review_status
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
      'passing_score', v_passing_score, 'randomize_questions', v_randomize_questions,
      'randomize_options', v_randomize_options, 'question_pick_count', v_question_pick_count,
      'enable_proctoring', v_enable_proctoring, 'review_status', v_review_status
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
  v_randomize_questions boolean := coalesce((p_payload->>'randomize_questions')::boolean, false);
  v_randomize_options boolean := coalesce((p_payload->>'randomize_options')::boolean, false);
  v_question_pick_count integer := nullif(p_payload->>'question_pick_count', '')::integer;
  v_enable_proctoring boolean := coalesce((p_payload->>'enable_proctoring')::boolean, false);
  v_can_approve boolean;
  v_review_status text;
  v_review_notes text;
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

  if v_existing.status not in ('draft', 'scheduled') then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_EDITABLE';
  end if;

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

  if v_question_pick_count is not null and v_question_pick_count <= 0 then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_QUESTION_PICK_COUNT';
  end if;

  v_can_approve := public.has_tenant_permission(p_tenant_id, 'examinations.assessment.approve');

  if v_status = 'scheduled' then
    if v_existing.review_status = 'approved' then
      if v_can_approve then
        v_review_status := 'approved';
        v_review_notes := v_existing.review_notes;
      else
        -- A non-approver is editing an already-approved, still-scheduled
        -- assessment - force it back to draft and require fresh review
        -- rather than let approved content silently drift.
        v_status := 'draft';
        v_review_status := 'not_submitted';
        v_review_notes := null;
      end if;
    elsif v_can_approve then
      v_review_status := 'approved';
      v_review_notes := null;
    else
      raise exception 'EXAMINATION_ASSESSMENT_REVIEW_REQUIRED';
    end if;
  else
    if not v_can_approve and v_existing.review_status in ('approved', 'changes_requested') then
      v_review_status := 'not_submitted';
      v_review_notes := null;
    else
      v_review_status := v_existing.review_status;
      v_review_notes := v_existing.review_notes;
    end if;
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
      passing_score = v_passing_score,
      randomize_questions = v_randomize_questions,
      randomize_options = v_randomize_options,
      question_pick_count = v_question_pick_count,
      enable_proctoring = v_enable_proctoring,
      review_status = v_review_status,
      review_notes = v_review_notes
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
      'passing_score', v_existing.passing_score, 'randomize_questions', v_existing.randomize_questions,
      'randomize_options', v_existing.randomize_options, 'question_pick_count', v_existing.question_pick_count,
      'enable_proctoring', v_existing.enable_proctoring, 'review_status', v_existing.review_status
    ),
    jsonb_build_object(
      'title', v_title, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id,
      'department_id', v_department_id, 'duration_minutes', v_duration_minutes, 'status', v_status,
      'scheduled_opens_at', v_scheduled_opens_at, 'scheduled_closes_at', v_scheduled_closes_at,
      'passing_score', v_passing_score, 'randomize_questions', v_randomize_questions,
      'randomize_options', v_randomize_options, 'question_pick_count', v_question_pick_count,
      'enable_proctoring', v_enable_proctoring, 'review_status', v_review_status
    ),
    jsonb_build_object('description', 'Assessment was updated through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. submit_assessment_for_review / review_assessment - new RPCs.
--
-- Both explicitly require status = 'draft' (not just checking
-- review_status) - an assessment can reach 'archived' while still
-- 'pending_review' (archive_assessment doesn't touch review_status), and
-- without this guard either RPC would incorrectly operate on an archived
-- assessment.
--
-- submit_assessment_for_review requires .manage (the same permission
-- every write RPC in this domain uses) - a Teacher must be able to submit
-- their own draft. review_assessment requires .approve specifically via
-- resolve_examination_actor (blocking - only an approver can call this
-- RPC at all), plus has_assessment_scope like every other assessment RPC.
-- ---------------------------------------------------------------------------

create or replace function public.submit_assessment_for_review(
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

  if v_existing.status <> 'draft' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_DRAFT';
  end if;

  if v_existing.review_status = 'pending_review' then
    raise exception 'EXAMINATION_ASSESSMENT_ALREADY_PENDING_REVIEW';
  end if;
  if v_existing.review_status = 'approved' then
    raise exception 'EXAMINATION_ASSESSMENT_ALREADY_APPROVED';
  end if;

  update public.assessments
  set review_status = 'pending_review'
  where assessments.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.review_submitted', 'assessment', p_id, 'success', 'server_action',
    jsonb_build_object('review_status', v_existing.review_status),
    jsonb_build_object('review_status', 'pending_review'),
    jsonb_build_object('description', 'Assessment was submitted for HOD/School Administrator review through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.review_assessment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_decision text,
  p_notes text
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.assessments%rowtype;
  v_notes text := nullif(trim(p_notes), '');
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.approve');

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

  if v_existing.status <> 'draft' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_DRAFT';
  end if;

  if v_existing.review_status <> 'pending_review' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_PENDING_REVIEW';
  end if;

  if p_decision not in ('approved', 'changes_requested') then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_REVIEW_DECISION';
  end if;

  if p_decision = 'changes_requested' and v_notes is null then
    raise exception 'EXAMINATION_ASSESSMENT_REVIEW_NOTES_REQUIRED';
  end if;

  update public.assessments
  set review_status = p_decision,
      review_notes = case when p_decision = 'changes_requested' then v_notes else null end
  where assessments.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.reviewed', 'assessment', p_id, 'success', 'server_action',
    jsonb_build_object('review_status', v_existing.review_status),
    jsonb_build_object('review_status', p_decision, 'review_notes', v_notes),
    jsonb_build_object('description', 'Assessment review decision recorded through the examinations RPC.', 'decision', p_decision)
  );

  return query select p_id;
end;
$$;

revoke all on function public.submit_assessment_for_review(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.submit_assessment_for_review(uuid, text, uuid, timestamptz) to authenticated;
revoke all on function public.review_assessment(uuid, text, uuid, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.review_assessment(uuid, text, uuid, timestamptz, text, text) to authenticated;
