-- Codebase-wide sweep fix for the ambiguous-column bug class (see
-- 000078/000080's own headers for the full explanation:
-- `returns table (id uuid, ...)` implicitly declares a PL/pgSQL variable
-- per OUT column, and a bare/unqualified reference to that same name in a
-- WHERE/RETURNING clause is ambiguous between the variable and the table
-- column - invisible until the function actually runs, since Postgres
-- only raises this at CALL time, not at CREATE time).
--
-- A background research agent was asked to systematically audit every
-- `returns table` plpgsql function across all 81 migration files after
-- this bug recurred a fourth and fifth time (000078, 000080). It found 13
-- more confirmed instances (15 ambiguous statements total), all verified
-- by hand before writing this fix - full bodies read, target columns
-- confirmed real, false positives (INSERT column lists, SET targets,
-- qualified references, JSONB string-literal keys) ruled out.
--
-- Most consequential find: revoke_student_account_access and
-- revoke_staff_account_access (000073, this session's own
-- identity-account-management feature) have never actually worked -
-- "Revoke access" has been silently broken since it was written. Also
-- notable: delete_question_bank/delete_question, delete_fee_category/
-- delete_payment_category/delete_fee_structure, delete_admission_period,
-- grade_assessment_session_answer, and publish_assessment_results were
-- all similarly broken.
--
-- Every fix below is the identical pattern used throughout this session:
-- add `#variable_conflict use_column` immediately after `as $$`, same
-- signature, `create or replace` (no drop needed - only the pragma is
-- added, nothing else changes). The two admissions-requirements functions
-- are genuine Postgres overloads (000044 defines both a period-aware and
-- a legacy-wrapper arity for update_/archive_admissions_requirement_row) -
-- confirmed via `supabase migration list` that only these two legacy
-- wrapper bodies (not their period-aware siblings, which already have the
-- pragma) contain the bug.

create or replace function public.update_admissions_requirement_row(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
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
  v_period_id uuid;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select ar.admission_period_id
  into v_period_id
  from public.admissions_requirements ar
  where ar.id = p_id
    and ar.tenant_id = p_tenant_id;

  if v_period_id is null then
    v_period_id := public.ensure_admissions_requirements_default_period(
      p_tenant_id,
      v_actor.actor_profile_id
    );

    update public.admissions_requirements
    set admission_period_id = v_period_id
    where id = p_id
      and tenant_id = p_tenant_id
      and admission_period_id is null;
  end if;

  return query
  select updated.id
  from public.update_admissions_requirement_row(
    p_tenant_id,
    p_tenant_slug,
    v_period_id,
    p_id,
    p_payload
  ) as updated;
end;
$$;

create or replace function public.archive_admissions_requirement_row(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_period_id uuid;
begin
  select * into v_actor
  from public.resolve_admissions_requirement_actor(p_tenant_id, p_tenant_slug);

  select ar.admission_period_id
  into v_period_id
  from public.admissions_requirements ar
  where ar.id = p_id
    and ar.tenant_id = p_tenant_id;

  if v_period_id is null then
    v_period_id := public.ensure_admissions_requirements_default_period(
      p_tenant_id,
      v_actor.actor_profile_id
    );

    update public.admissions_requirements
    set admission_period_id = v_period_id
    where id = p_id
      and tenant_id = p_tenant_id
      and admission_period_id is null;
  end if;

  return query
  select archived.id
  from public.archive_admissions_requirement_row(
    p_tenant_id,
    p_tenant_slug,
    v_period_id,
    p_id
  ) as archived;
end;
$$;

create or replace function public.delete_admission_period(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_confirmation_title text default null
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.admission_periods%rowtype;
  v_impact record;
begin
  select * into v_actor
  from public.resolve_admission_period_actor(p_tenant_id, p_tenant_slug);

  select *
  into v_existing
  from public.admission_periods ap
  where ap.id = p_id
    and ap.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSION_PERIOD_NOT_FOUND';
  end if;

  if p_expected_updated_at is not null and v_existing.updated_at <> p_expected_updated_at then
    raise exception 'ADMISSION_PERIOD_STALE';
  end if;

  select * into v_impact
  from public.admission_period_removal_impact(p_tenant_id, p_tenant_slug, p_id);

  if (
    coalesce(v_impact.prospect_count, 0)
    + coalesce(v_impact.answer_count, 0)
    + coalesce(v_impact.requirement_count, 0)
    + coalesce(v_impact.assessment_count, 0)
    + coalesce(v_impact.conversion_count, 0)
  ) > 0 then
    if p_confirmation_title is null or p_confirmation_title <> v_existing.title then
      raise exception 'ADMISSION_PERIOD_CONFIRMATION_MISMATCH';
    end if;
  end if;

  delete from public.admission_periods where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admission_period.deleted', 'admission_period', p_id, 'success', 'server_action',
    to_jsonb(v_existing), null,
    jsonb_build_object(
      'description', 'Admission period was destructively removed through the admission-period RPC.',
      'auditContract', 'Delete and audit insert run inside one database function transaction.',
      'impact', jsonb_build_object(
        'prospectCount', coalesce(v_impact.prospect_count, 0),
        'answerCount', coalesce(v_impact.answer_count, 0),
        'requirementCount', coalesce(v_impact.requirement_count, 0),
        'assessmentCount', coalesce(v_impact.assessment_count, 0),
        'conversionCount', coalesce(v_impact.conversion_count, 0)
      )
    )
  );

  return query select p_id;
end;
$$;

create or replace function public.delete_fee_category(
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
  v_existing public.fee_categories%rowtype;
  v_fee_structure_count integer;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.fee_categories fc
  where fc.id = p_id and fc.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_FEE_CATEGORY_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_FEE_CATEGORY_STALE';
  end if;

  select count(*) into v_fee_structure_count
  from public.fee_structures fs
  where fs.tenant_id = p_tenant_id and fs.fee_category_id = p_id;

  if v_fee_structure_count > 0 then
    raise exception 'FINANCE_FEE_CATEGORY_HAS_FEE_STRUCTURES';
  end if;

  begin
    delete from public.fee_categories where id = p_id and tenant_id = p_tenant_id;
  exception
    when foreign_key_violation then
      raise exception 'FINANCE_FEE_CATEGORY_HAS_FEE_STRUCTURES';
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_category.deleted', 'fee_category', p_id, 'success', 'server_action',
    to_jsonb(v_existing), null,
    jsonb_build_object('description', 'Fee category was deleted through the finance RPC (no fee structures referenced it).')
  );

  return query select p_id;
end;
$$;

create or replace function public.delete_payment_category(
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
  v_existing public.payment_categories%rowtype;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.payment_categories pc
  where pc.id = p_id and pc.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_PAYMENT_CATEGORY_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_PAYMENT_CATEGORY_STALE';
  end if;

  delete from public.payment_categories where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.payment_category.deleted', 'payment_category', p_id, 'success', 'server_action',
    to_jsonb(v_existing), null,
    jsonb_build_object('description', 'Payment category was deleted through the finance RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.delete_fee_structure(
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
  v_existing public.fee_structures%rowtype;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.fee_structures fs
  where fs.id = p_id and fs.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_FEE_STRUCTURE_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_FEE_STRUCTURE_STALE';
  end if;

  delete from public.fee_structures where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_structure.deleted', 'fee_structure', p_id, 'success', 'server_action',
    to_jsonb(v_existing), null,
    jsonb_build_object('description', 'Fee structure was deleted through the finance RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.delete_question_bank(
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
  v_existing public.question_banks%rowtype;
  v_assessment_question_count integer;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  select * into v_existing
  from public.question_banks qb
  where qb.id = p_id and qb.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_QUESTION_BANK_STALE';
  end if;
  if not public.has_question_bank_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select count(*) into v_assessment_question_count
  from public.assessment_questions aq
  join public.questions q on q.id = aq.question_id
  where aq.tenant_id = p_tenant_id and q.question_bank_id = p_id;

  if v_assessment_question_count > 0 then
    raise exception 'EXAMINATION_QUESTION_BANK_HAS_ASSESSMENTS';
  end if;

  delete from public.question_banks where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question_bank.deleted', 'question_bank', p_id, 'success', 'server_action',
    to_jsonb(v_existing),
    jsonb_build_object('description', 'Question bank was deleted through the examinations RPC.')
  );

  return query select p_id;
end;
$$;

create or replace function public.delete_question(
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
  v_existing public.questions%rowtype;
  v_bank public.question_banks%rowtype;
  v_assessment_question_count integer;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  select * into v_existing
  from public.questions q
  where q.id = p_id and q.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_QUESTION_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_QUESTION_STALE';
  end if;

  select * into v_bank
  from public.question_banks qb
  where qb.id = v_existing.question_bank_id and qb.tenant_id = p_tenant_id;

  if not public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select count(*) into v_assessment_question_count
  from public.assessment_questions aq
  where aq.tenant_id = p_tenant_id and aq.question_id = p_id;

  if v_assessment_question_count > 0 then
    raise exception 'EXAMINATION_QUESTION_HAS_ASSESSMENTS';
  end if;

  delete from public.questions where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question.deleted', 'question', p_id, 'success', 'server_action',
    jsonb_build_object('type', v_existing.type),
    jsonb_build_object('description', 'Question was deleted through the examinations RPC. Answer key omitted from audit payload.')
  );

  return query select p_id;
end;
$$;

create or replace function public.grade_assessment_session_answer(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_answer_id uuid,
  p_score numeric,
  p_feedback text
)
returns table (id uuid, score numeric)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_answer public.assessment_session_answers%rowtype;
  v_session public.assessment_sessions%rowtype;
  v_assessment public.assessments%rowtype;
  v_max_score numeric;
  v_module_id uuid;
  v_previous_score numeric;
  v_previous_feedback text;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.grade');

  select *
  into v_answer
  from public.assessment_session_answers a
  where a.id = p_answer_id and a.tenant_id = p_tenant_id
  for update;

  if v_answer.id is null then
    raise exception 'EXAMINATION_ANSWER_NOT_FOUND';
  end if;

  select *
  into v_session
  from public.assessment_sessions s
  where s.id = v_answer.session_id and s.tenant_id = p_tenant_id
  for update;

  if v_session.id is null then
    raise exception 'EXAMINATION_SESSION_NOT_FOUND';
  end if;
  if v_session.status <> 'submitted' then
    raise exception 'EXAMINATION_SESSION_NOT_SUBMITTED';
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = v_session.assessment_id and a.tenant_id = p_tenant_id;

  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select coalesce(aq.points_override, q.points)
  into v_max_score
  from public.assessment_questions aq
  join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
  where aq.id = v_answer.assessment_question_id and aq.tenant_id = p_tenant_id;

  if v_max_score is null then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_NOT_FOUND';
  end if;
  if p_score is null or p_score < 0 or p_score > v_max_score then
    raise exception 'EXAMINATION_SCORE_OUT_OF_RANGE';
  end if;

  v_previous_score := v_answer.score;
  v_previous_feedback := v_answer.feedback;

  update public.assessment_session_answers
  set score = p_score, feedback = p_feedback, graded_at = now()
  where id = p_answer_id and tenant_id = p_tenant_id;

  perform public.recompute_assessment_session_grading(p_tenant_id, v_session.id);

  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_session_answer.graded', 'assessment_session_answer', p_answer_id, 'success', 'server_action',
    jsonb_build_object('score', v_previous_score, 'feedback', v_previous_feedback),
    jsonb_build_object('score', p_score, 'feedback', p_feedback),
    jsonb_build_object('description', 'An assessment answer was graded through the examinations RPC.', 'session_id', v_session.id)
  );

  return query select p_answer_id, p_score;
end;
$$;

create or replace function public.publish_assessment_results(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (id uuid, results_published_at timestamptz, published_count integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
  v_total_submitted integer;
  v_not_graded integer;
  v_module_id uuid;
  v_published_at timestamptz;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.publish');

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id
  for update;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select count(*)
  into v_total_submitted
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id and s.assessment_id = p_assessment_id and s.status = 'submitted';

  if v_assessment.results_published_at is not null then
    return query select v_assessment.id, v_assessment.results_published_at, v_total_submitted;
    return;
  end if;

  if v_assessment.status <> 'completed' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_COMPLETED';
  end if;

  if v_total_submitted = 0 then
    raise exception 'EXAMINATION_NO_SUBMISSIONS_TO_PUBLISH';
  end if;

  select count(*)
  into v_not_graded
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id
    and s.assessment_id = p_assessment_id
    and s.status = 'submitted'
    and s.grading_status <> 'graded';

  if v_not_graded > 0 then
    raise exception 'EXAMINATION_GRADING_INCOMPLETE';
  end if;

  update public.assessments
  set results_published_at = now()
  where id = p_assessment_id and tenant_id = p_tenant_id
  returning assessments.results_published_at into v_published_at;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.results_published', 'assessment', p_assessment_id, 'success', 'server_action',
    jsonb_build_object('description', 'Assessment results were published through the examinations RPC.', 'published_count', v_total_submitted)
  );

  return query select p_assessment_id, v_published_at, v_total_submitted;
end;
$$;

create or replace function public.revoke_student_account_access(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_actor_membership record;
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_account public.student_accounts%rowtype;
  v_module_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'identity.account.manage') then
    raise exception 'ACCOUNT_MANAGEMENT_FORBIDDEN';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = p_student_id and s.tenant_id = p_tenant_id;

  if v_student.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_STUDENT_NOT_FOUND';
  end if;

  if not public.has_account_management_scope(p_tenant_id, v_student.academic_level_id, v_student.department_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.student_accounts sa
  where sa.student_id = p_student_id and sa.tenant_id = p_tenant_id
  for update;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  update public.user_profiles
  set status = 'disabled'
  where id = v_account.user_profile_id;

  update public.memberships
  set status = 'revoked'
  where id = v_account.membership_id;

  select m.id
  into v_actor_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'identity.account.access_revoked', 'student', p_student_id, 'success', 'server_action',
    jsonb_build_object('status', 'active'),
    jsonb_build_object('status', 'disabled'),
    jsonb_build_object('description', 'Student account access was revoked through the identity RPC.')
  );

  return query select v_account.user_profile_id;
end;
$$;

create or replace function public.revoke_staff_account_access(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_membership_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_actor_membership record;
  v_tenant public.tenants%rowtype;
  v_target public.memberships%rowtype;
  v_module_id uuid;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'identity.account.manage') then
    raise exception 'ACCOUNT_MANAGEMENT_FORBIDDEN';
  end if;

  select *
  into v_target
  from public.memberships m
  where m.id = p_membership_id
    and m.tenant_id = p_tenant_id
    and m.deleted_at is null
  for update;

  if v_target.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_MEMBERSHIP_NOT_FOUND';
  end if;

  if v_target.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  update public.user_profiles
  set status = 'disabled'
  where id = v_target.user_profile_id;

  update public.memberships
  set status = 'revoked'
  where id = p_membership_id;

  select m.id
  into v_actor_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_actor_membership.id, v_module_id,
    'identity.account.access_revoked', 'membership', p_membership_id, 'success', 'server_action',
    jsonb_build_object('status', v_target.status),
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('description', 'Staff account access was revoked through the identity RPC.')
  );

  return query select v_target.user_profile_id;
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
#variable_conflict use_column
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
