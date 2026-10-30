-- ---------------------------------------------------------------------------
-- Bug reported live: the Assessments table showed "Unknown subject" for
-- every row when viewed as HOD (and the same applies to Teacher). Root
-- cause: subjects/academic_levels/departments are only SELECT-able by
-- actors holding academic_structure.read, which is granted ONLY to
-- school_administrator/ict_administrator (000008) - HOD and Teacher never
-- held it. assessment-list-query.ts's `subjects(name)` embed (and the
-- identical embeds in question-bank-list-query.ts and
-- listExaminationAcademicOptions) silently come back null under RLS for
-- any other role - not an error, just an empty embed - which is exactly
-- why this rendered as a fallback string instead of failing loudly. The
-- SAME gate also blocks the "Add assessment"/"Add question bank" dialogs'
-- subject dropdowns for Teacher, since those query subjects/academic_
-- levels/departments directly too.
--
-- Fixed the way 000040 already established for a different narrow case
-- (academic_levels_select_admissions_review, admissions-review needing
-- academic_levels visibility without full academic_structure.read): an
-- ADDITIONAL, narrower SELECT policy per table, granted to anyone holding
-- any examinations read/manage permission - not by loosening the base
-- academic_structure.read gate itself, which stays exactly as
-- restrictive as before for actual academic-structure editing.
--
-- Second part of the same report: "I'd also like the assessment,
-- questions and question banks to show created by". Assessments already
-- carry created_by_profile_id (000079); question_banks/questions never
-- did. Adding it here, stamped by create_question_bank/create_question
-- exactly like create_assessment already does (000079's own precedent -
-- null for pre-existing rows, treated as "unclaimed", never backfilled).
-- Showing a NAME (not just a raw profile id) requires the SAME kind of
-- narrow user_profiles visibility broadening as subjects/academic_levels/
-- departments above - 000020's user_profiles_select_tenant_staff already
-- requires membership.read, which HOD/Teacher also don't hold.
-- ---------------------------------------------------------------------------

create policy subjects_select_examinations_access
on public.subjects for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'examinations')
  and (
    public.has_tenant_permission(tenant_id, 'examinations.assessment.read')
    or public.has_tenant_permission(tenant_id, 'examinations.assessment.manage')
    or public.has_tenant_permission(tenant_id, 'examinations.question_bank.read')
    or public.has_tenant_permission(tenant_id, 'examinations.question_bank.manage')
  )
);

create policy academic_levels_select_examinations_access
on public.academic_levels for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'examinations')
  and (
    public.has_tenant_permission(tenant_id, 'examinations.assessment.read')
    or public.has_tenant_permission(tenant_id, 'examinations.assessment.manage')
    or public.has_tenant_permission(tenant_id, 'examinations.question_bank.read')
    or public.has_tenant_permission(tenant_id, 'examinations.question_bank.manage')
  )
);

create policy departments_select_examinations_access
on public.departments for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'examinations')
  and (
    public.has_tenant_permission(tenant_id, 'examinations.assessment.read')
    or public.has_tenant_permission(tenant_id, 'examinations.assessment.manage')
    or public.has_tenant_permission(tenant_id, 'examinations.question_bank.read')
    or public.has_tenant_permission(tenant_id, 'examinations.question_bank.manage')
  )
);

create policy user_profiles_select_examinations_creators
on public.user_profiles for select
to authenticated
using (
  exists (
    select 1
    from public.memberships m
    where m.user_profile_id = user_profiles.id
      and m.deleted_at is null
      and public.has_active_tenant_module(m.tenant_id, 'examinations')
      and (
        public.has_tenant_permission(m.tenant_id, 'examinations.assessment.read')
        or public.has_tenant_permission(m.tenant_id, 'examinations.assessment.manage')
        or public.has_tenant_permission(m.tenant_id, 'examinations.question_bank.read')
        or public.has_tenant_permission(m.tenant_id, 'examinations.question_bank.manage')
      )
  )
);

alter table public.question_banks
  add column created_by_profile_id uuid references public.user_profiles(id) on delete set null;

alter table public.questions
  add column created_by_profile_id uuid references public.user_profiles(id) on delete set null;

create or replace function public.create_question_bank(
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
  v_name text := nullif(trim(p_payload->>'name'), '');
  v_description text := nullif(trim(p_payload->>'description'), '');
  v_subject_id uuid := (p_payload->>'subject_id')::uuid;
  v_academic_level_id uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_department_id uuid := nullif(p_payload->>'department_id', '')::uuid;
  v_id uuid;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  if v_name is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NAME_REQUIRED';
  end if;

  if v_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = v_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_QUESTION_BANK_INVALID_SUBJECT';
  end if;

  if v_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = v_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_QUESTION_BANK_INVALID_ACADEMIC_LEVEL';
  end if;

  if v_department_id is not null and not exists (
    select 1 from public.departments d where d.id = v_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'EXAMINATION_QUESTION_BANK_INVALID_DEPARTMENT';
  end if;

  if not public.has_question_bank_scope(p_tenant_id, v_academic_level_id, v_department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  insert into public.question_banks (tenant_id, name, description, subject_id, academic_level_id, department_id, created_by_profile_id)
  values (p_tenant_id, v_name, v_description, v_subject_id, v_academic_level_id, v_department_id, v_actor.actor_profile_id)
  returning question_banks.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question_bank.created', 'question_bank', v_id, 'success', 'server_action',
    jsonb_build_object('name', v_name, 'description', v_description, 'subject_id', v_subject_id, 'academic_level_id', v_academic_level_id, 'department_id', v_department_id),
    jsonb_build_object('description', 'Question bank was created through the examinations RPC.')
  );

  return query select v_id;
exception
  when unique_violation then
    raise exception 'EXAMINATION_QUESTION_BANK_DUPLICATE_NAME';
end;
$$;

create or replace function public.create_question(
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
  v_bank public.question_banks%rowtype;
  v_question_bank_id uuid := (p_payload->>'question_bank_id')::uuid;
  v_type text := p_payload->>'type';
  v_prompt text := nullif(trim(p_payload->>'prompt'), '');
  v_media_path text := nullif(trim(p_payload->>'media_path'), '');
  v_options jsonb := p_payload->'options';
  v_correct_answer jsonb := p_payload->'correct_answer';
  v_points numeric := coalesce((p_payload->>'points')::numeric, 1);
  v_difficulty text := coalesce(nullif(trim(p_payload->>'difficulty'), ''), 'medium');
  v_id uuid;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.question_bank.manage');

  select * into v_bank
  from public.question_banks qb
  where qb.id = v_question_bank_id and qb.tenant_id = p_tenant_id
  for update;

  if v_bank.id is null then
    raise exception 'EXAMINATION_QUESTION_BANK_NOT_FOUND';
  end if;
  if not public.has_question_bank_scope(p_tenant_id, v_bank.academic_level_id, v_bank.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_type is null or v_type not in ('single_choice', 'multiple_choice', 'true_false', 'short_answer') then
    raise exception 'EXAMINATION_QUESTION_INVALID_TYPE';
  end if;
  if v_prompt is null then
    raise exception 'EXAMINATION_QUESTION_PROMPT_REQUIRED';
  end if;
  if v_difficulty not in ('easy', 'medium', 'hard') then
    raise exception 'EXAMINATION_QUESTION_INVALID_DIFFICULTY';
  end if;
  if v_media_path is not null
    and v_media_path not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_question_bank_id || '/question/%')
  then
    raise exception 'EXAMINATION_QUESTION_INVALID_MEDIA_PATH';
  end if;

  if v_type = 'single_choice' or v_type = 'multiple_choice' then
    if v_options is null or jsonb_typeof(v_options) <> 'array' or jsonb_array_length(v_options) < 2 then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if jsonb_array_length(v_options) > 6 then
      raise exception 'EXAMINATION_QUESTION_TOO_MANY_OPTIONS';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_options) o
      where nullif(trim(o->>'text'), '') is null
    ) then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if (select count(distinct o->>'id') from jsonb_array_elements(v_options) o)
      <> jsonb_array_length(v_options)
    then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_options) o
      where nullif(trim(o->>'mediaPath'), '') is not null
        and o->>'mediaPath' not like ('tenants/' || p_tenant_id || '/examinations/question-banks/' || v_question_bank_id || '/option/%')
    ) then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTION_MEDIA_PATH';
    end if;

    if v_type = 'single_choice' then
      if v_correct_answer is null or jsonb_typeof(v_correct_answer) <> 'string'
        or not exists (
          select 1 from jsonb_array_elements(v_options) o where o->>'id' = v_correct_answer#>>'{}'
        )
      then
        raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
      end if;
    else
      -- multiple_choice: correct_answer is an array of >=2 option ids, each
      -- a real option, with no duplicates.
      if v_correct_answer is null or jsonb_typeof(v_correct_answer) <> 'array'
        or jsonb_array_length(v_correct_answer) < 2
      then
        raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
      end if;
      if exists (
        select 1 from jsonb_array_elements_text(v_correct_answer) ca
        where not exists (select 1 from jsonb_array_elements(v_options) o where o->>'id' = ca)
      ) then
        raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
      end if;
      if (select count(distinct value) from jsonb_array_elements_text(v_correct_answer) value)
        <> jsonb_array_length(v_correct_answer)
      then
        raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
      end if;
    end if;
  elsif v_type = 'true_false' then
    if v_options is not null then
      raise exception 'EXAMINATION_QUESTION_INVALID_OPTIONS';
    end if;
    if v_correct_answer is null or jsonb_typeof(v_correct_answer) <> 'boolean' then
      raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
    end if;
  else
    -- short_answer: always manually graded, no options/correct_answer.
    if v_options is not null or v_correct_answer is not null then
      raise exception 'EXAMINATION_QUESTION_INVALID_ANSWER';
    end if;
  end if;

  insert into public.questions (tenant_id, question_bank_id, type, prompt, media_path, options, correct_answer, points, difficulty, created_by_profile_id)
  values (p_tenant_id, v_question_bank_id, v_type, v_prompt, v_media_path, v_options, v_correct_answer, v_points, v_difficulty, v_actor.actor_profile_id)
  returning questions.id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.question.created', 'question', v_id, 'success', 'server_action',
    jsonb_build_object(
      'question_bank_id', v_question_bank_id, 'type', v_type, 'prompt', v_prompt,
      'media_path', v_media_path, 'options', v_options, 'points', v_points, 'difficulty', v_difficulty
    ),
    jsonb_build_object('description', 'Question was created through the examinations RPC. Answer key omitted from audit payload.')
  );

  return query select v_id;
end;
$$;
