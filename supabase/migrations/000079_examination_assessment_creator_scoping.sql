-- Creator-scoped assessment editing: today, any Teacher whose membership
-- scope overlaps an assessment's academic_level_id/department_id can edit
-- ANY assessment in that scope, not just their own - two teachers both
-- covering SS2 Physics can silently edit each other's assessments. This
-- narrows the *edit* surface (not read - has_assessment_scope's own read
-- visibility is deliberately unchanged, teachers should still see each
-- other's assessments for coordination) to: the assessment's creator, OR
-- an actor holding examinations.assessment.approve (HOD/School Admin keep
-- override authority - e.g. covering for an absent colleague).
--
-- Deliberately scoped to assessment-RECORD mutations only (update,
-- submit-for-review, archive, delete) - not question-content editing
-- (add/update/remove_assessment_question) or access-code generation,
-- which stay collaborative/scope-based as before. Narrower blast radius,
-- and remove_assessment_question in particular has already regressed
-- twice this session on an unrelated ambiguous-column bug - not touching
-- it again without a specific reason to.
--
-- No backfill for existing rows: created_by_profile_id is null for every
-- assessment created before this migration. has_assessment_edit_authority
-- treats null as "unclaimed" and permits any in-scope manager, matching
-- today's behavior exactly for pre-existing data - the restriction only
-- takes effect for assessments created from now on.

alter table public.assessments
  add column created_by_profile_id uuid references public.user_profiles(id) on delete set null;

-- ---------------------------------------------------------------------------
-- has_assessment_edit_authority - new shared helper, mirrors
-- has_assessment_scope's shape (a reusable boolean, called inline by each
-- mutation RPC). Takes the actor's already-resolved profile id (from
-- resolve_examination_actor) rather than re-deriving via auth.uid() itself.
-- ---------------------------------------------------------------------------

create function public.has_assessment_edit_authority(
  target_tenant_id uuid,
  actor_profile_id uuid,
  target_created_by_profile_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    target_created_by_profile_id is null
    or target_created_by_profile_id = actor_profile_id
    or public.has_tenant_permission(target_tenant_id, 'examinations.assessment.approve');
$$;

revoke all on function public.has_assessment_edit_authority(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.has_assessment_edit_authority(uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- create_assessment (000060, forward-fixed by 000070/000071) - stamps the
-- creator. No other logic changes.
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
    review_status, created_by_profile_id
  )
  values (
    p_tenant_id, v_title, v_subject_id, v_academic_level_id, v_department_id,
    v_duration_minutes, v_status, v_scheduled_opens_at, v_scheduled_closes_at, v_passing_score,
    v_randomize_questions, v_randomize_options, v_question_pick_count, v_enable_proctoring,
    v_review_status, v_actor.actor_profile_id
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

-- ---------------------------------------------------------------------------
-- update_assessment (000060, forward-fixed by 000070/000071) - adds the
-- creator-authority check right after the existing scope check, before
-- any field validation runs (fail fast, matches every other guard's
-- placement in this function).
-- ---------------------------------------------------------------------------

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

  if not public.has_assessment_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_CREATOR';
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
-- submit_assessment_for_review (000071) - creator-authority check added.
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

  if not public.has_assessment_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_CREATOR';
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

-- ---------------------------------------------------------------------------
-- archive_assessment (000060) - creator-authority check added.
-- ---------------------------------------------------------------------------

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

  if not public.has_assessment_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_CREATOR';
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

-- ---------------------------------------------------------------------------
-- delete_assessment (000060) - creator-authority check added.
-- ---------------------------------------------------------------------------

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

  if not public.has_assessment_edit_authority(p_tenant_id, v_actor.actor_profile_id, v_existing.created_by_profile_id) then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_CREATOR';
  end if;

  if v_existing.status <> 'draft' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_DELETABLE';
  end if;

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
