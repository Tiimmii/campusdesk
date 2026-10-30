-- Bug fix: "column reference \"student_id\" is ambiguous" when generating
-- an access code. The exact same class of bug as
-- remove_assessment_question's earlier "id is ambiguous" regression
-- (000069/000072) - `returns table (student_id uuid, ...)` implicitly
-- declares a `student_id` PL/pgSQL variable, and
-- generate_assessment_access_codes's own
-- `insert into public.assessment_access_codes (tenant_id, assessment_id,
-- student_id, ...) ... on conflict (tenant_id, assessment_id, student_id)`
-- references `student_id` bare in both the insert column list and the
-- conflict target list. Reproduced live against a scratch temp table with
-- the exact same shape before writing this fix, and confirmed
-- `#variable_conflict use_column` resolves it - Postgres's ambiguity
-- check applies to column-name lists (INSERT target list, ON CONFLICT
-- target list), not only to expressions, which is easy to miss on a
-- static read (this bug survived a manual review pass for exactly that
-- reason).
--
-- list_assessment_access_code_candidates also declares `student_id` as an
-- OUT column (`returns table (student_id uuid, ...)`) - it has no
-- INSERT/UPDATE/DELETE column list so it isn't actually broken today, but
-- the pragma is added defensively for the same reason
-- remove_assessment_question's regression-guard test exists: a future
-- edit to this function could easily introduce a bare `student_id`
-- reference without anyone noticing, and the pragma costs nothing when
-- there's no actual conflict.
--
-- Same-signature `create or replace`, no drop needed - only the pragma is
-- added, nothing else changes.

create or replace function public.generate_assessment_access_codes(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid,
  p_student_ids uuid[]
)
returns table (student_id uuid, code text, pin text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
  v_student record;
  v_code text;
  v_pin text;
  v_pin_bytes bytea;
  v_id uuid;
  v_code_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_i integer;
  v_attempt integer;
  v_max_attempts constant integer := 10;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if p_student_ids is null or array_length(p_student_ids, 1) is null then
    raise exception 'EXAMINATION_ACCESS_CODE_STUDENTS_REQUIRED';
  end if;

  for v_student in
    select s.id
    from public.students s
    where s.tenant_id = p_tenant_id
      and s.status = 'active'
      and s.id = any (p_student_ids)
      and (v_assessment.academic_level_id is null or s.academic_level_id = v_assessment.academic_level_id)
      and (v_assessment.department_id is null or s.department_id = v_assessment.department_id)
  loop
    v_id := null;

    for v_attempt in 1..v_max_attempts loop
      v_code := '';
      for v_i in 1..8 loop
        v_code := v_code || substr(v_code_chars, 1 + (get_byte(extensions.gen_random_bytes(1), 0) % length(v_code_chars)), 1);
      end loop;
      v_pin_bytes := extensions.gen_random_bytes(4);
      v_pin := lpad((
        (
          (get_byte(v_pin_bytes, 0)::bigint << 24) |
          (get_byte(v_pin_bytes, 1)::bigint << 16) |
          (get_byte(v_pin_bytes, 2)::bigint << 8) |
          get_byte(v_pin_bytes, 3)::bigint
        ) % 1000000
      )::text, 6, '0');

      begin
        insert into public.assessment_access_codes (
          tenant_id, assessment_id, student_id, code, pin_hash, expires_at, failed_pin_attempts, locked_until
        )
        values (
          p_tenant_id, p_assessment_id, v_student.id, v_code, extensions.crypt(v_pin, extensions.gen_salt('bf')),
          coalesce(v_assessment.scheduled_closes_at, now() + interval '30 days'), 0, null
        )
        on conflict (tenant_id, assessment_id, student_id) do update
        set code = excluded.code, pin_hash = excluded.pin_hash, expires_at = excluded.expires_at,
            redeemed_at = null, failed_pin_attempts = 0, locked_until = null
        returning assessment_access_codes.id into v_id;

        exit;
      exception
        when unique_violation then
          v_id := null;
      end;
    end loop;

    if v_id is null then
      raise exception 'EXAMINATION_ACCESS_CODE_GENERATION_FAILED';
    end if;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, new_values, data
    )
    values (
      p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
      'examinations.assessment_access_code.created', 'assessment_access_code', v_id, 'success', 'server_action',
      jsonb_build_object('assessment_id', p_assessment_id, 'student_id', v_student.id),
      jsonb_build_object('description', 'Access code was generated for a student through the examinations RPC.')
    );

    student_id := v_student.id;
    code := v_code;
    pin := v_pin;
    return next;
  end loop;
end;
$$;

create or replace function public.list_assessment_access_code_candidates(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid,
  p_search text default null
)
returns table (
  student_id uuid,
  first_name text,
  last_name text,
  admission_number text,
  has_account boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
  v_search text := nullif(trim(coalesce(p_search, '')), '');
begin
  select *
  into v_actor
  from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  return query
  select
    s.id,
    s.first_name,
    s.last_name,
    s.admission_number,
    exists (
      select 1 from public.student_accounts sac
      where sac.student_id = s.id and sac.tenant_id = p_tenant_id
    )
  from public.students s
  where s.tenant_id = p_tenant_id
    and s.status = 'active'
    and (v_assessment.academic_level_id is null or s.academic_level_id = v_assessment.academic_level_id)
    and (v_assessment.department_id is null or s.department_id = v_assessment.department_id)
    and (
      v_search is null
      or s.first_name ilike '%' || v_search || '%'
      or s.last_name ilike '%' || v_search || '%'
      or s.admission_number ilike '%' || v_search || '%'
    )
  order by s.last_name, s.first_name;
end;
$$;
