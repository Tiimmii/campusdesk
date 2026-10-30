-- Bug fix: remove_assessment_question (forward-fixed once already in
-- 000061) raises "column reference \"id\" is ambiguous" on every call,
-- confirmed by a live 400 while removing a question from the new picker
-- page. Root cause: `returns table (id uuid)` implicitly declares an `id`
-- variable in scope, and the function's `delete from
-- public.assessment_questions where id = p_id and tenant_id =
-- p_tenant_id;` refers to `id` bare - Postgres can't tell whether that
-- means the table's own id column or the implicit OUT variable, and
-- raises rather than guessing. add_assessment_question,
-- update_assessment_question, and the new add_assessment_questions (000068)
-- all avoid this via the `#variable_conflict use_column` pragma - this
-- function was missing it. 000060/000061 are pushed to remote (verified via
-- `npx supabase migration list` before writing this), so forward-fixed here
-- via create or replace, never edited in place. No other logic changes.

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
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.assessment_questions%rowtype;
  v_assessment public.assessments%rowtype;
  v_session_answer_count integer;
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

  select count(*) into v_session_answer_count
  from public.assessment_session_answers sa
  where sa.tenant_id = p_tenant_id and sa.assessment_question_id = p_id;

  if v_session_answer_count > 0 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_HAS_SESSION_ANSWERS';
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
