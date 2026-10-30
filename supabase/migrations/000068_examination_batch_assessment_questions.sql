-- Batch-attach RPC for the redesigned "pick questions for an assessment"
-- page: lets a Teacher/HOD/School Administrator attach many questions
-- (across one or more banks, hand-picked and/or auto-picked client-side)
-- in a single call, instead of one add_assessment_question round trip per
-- question. add_assessment_question/update_assessment_question/
-- remove_assessment_question are untouched and stay in use for single-row
-- edits/removals of already-attached questions.
--
-- Mirrors add_assessment_question's (000065) exact per-question validation
-- and error codes, so mapExaminationRpcError needs no new branches. The
-- one thing genuinely new: sequence is assigned SERVER-SIDE here
-- (coalesce(max(sequence), 0) incremented once per item, all under the
-- assessment row's own `for update` lock acquired once at the top) rather
-- than the client guessing `max + 1` beforehand (assessment-questions-
-- sheet.tsx's old nextSequence logic - never safe for a batch, since two
-- items in the same call would both compute the same next value).
--
-- All-or-nothing: any item failing validation raises and rolls back the
-- whole batch (Postgres functions are transactional) - simplest, safest
-- semantics for a v1 batch operation, no partial-success reporting.
--
-- One audit_events row for the entire batch, not one per question -
-- matches this domain's "exactly one audit row per write RPC" convention,
-- scaled to a batch operation.

create or replace function public.add_assessment_questions(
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
  v_question public.questions%rowtype;
  v_assessment_id uuid := (p_payload->>'assessment_id')::uuid;
  v_items jsonb := p_payload->'questions';
  v_item jsonb;
  v_question_id uuid;
  v_points_override numeric;
  v_next_sequence integer;
  v_id uuid;
  v_question_ids uuid[] := array[]::uuid[];
  v_constraint text;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'EXAMINATION_ASSESSMENT_QUESTIONS_REQUIRED';
  end if;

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

  select coalesce(max(sequence), 0)
  into v_next_sequence
  from public.assessment_questions
  where assessment_id = v_assessment_id and tenant_id = p_tenant_id;

  for v_item in select * from jsonb_array_elements(v_items)
  loop
    v_question_id := (v_item->>'question_id')::uuid;
    v_points_override := nullif(v_item->>'points_override', '')::numeric;

    select * into v_question
    from public.questions q
    where q.id = v_question_id and q.tenant_id = p_tenant_id;

    if v_question.id is null then
      raise exception 'EXAMINATION_QUESTION_NOT_FOUND';
    end if;
    if v_question.status <> 'active' then
      raise exception 'EXAMINATION_QUESTION_NOT_ACTIVE';
    end if;

    select * into v_bank
    from public.question_banks qb
    where qb.id = v_question.question_bank_id and qb.tenant_id = p_tenant_id;

    if v_bank.id is null then
      raise exception 'EXAMINATION_QUESTION_BANK_NOT_FOUND';
    end if;
    if v_bank.status <> 'active' then
      raise exception 'EXAMINATION_QUESTION_BANK_NOT_ACTIVE';
    end if;
    if not public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id) then
      raise exception 'EXAMINATION_FORBIDDEN';
    end if;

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

    if v_points_override is null then
      raise exception 'EXAMINATION_ASSESSMENT_QUESTION_POINTS_REQUIRED';
    elsif v_points_override <= 0 then
      raise exception 'EXAMINATION_ASSESSMENT_QUESTION_INVALID_POINTS';
    end if;

    v_next_sequence := v_next_sequence + 1;

    insert into public.assessment_questions (tenant_id, assessment_id, question_id, sequence, points_override)
    values (p_tenant_id, v_assessment_id, v_question_id, v_next_sequence, v_points_override)
    returning assessment_questions.id into v_id;

    v_question_ids := array_append(v_question_ids, v_question_id);

    -- returns table(id uuid) makes `id` the implicit OUT parameter - must
    -- be assigned explicitly since the working variable here is v_id, not
    -- id itself.
    id := v_id;
    return next;
  end loop;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment_question.batch_created', 'assessment', v_assessment_id, 'success', 'server_action',
    jsonb_build_object('question_ids', to_jsonb(v_question_ids), 'count', array_length(v_question_ids, 1)),
    jsonb_build_object('description', 'Questions were attached to an assessment in a batch through the examinations RPC.')
  );

  return;
exception
  when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'assessment_questions_assessment_sequence_key' then
      raise exception 'EXAMINATION_ASSESSMENT_QUESTION_SEQUENCE_TAKEN';
    end if;
    raise exception 'EXAMINATION_ASSESSMENT_QUESTION_DUPLICATE';
end;
$$;

revoke all on function public.add_assessment_questions(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.add_assessment_questions(uuid, text, jsonb) to authenticated;
