-- Access-code generation, redesigned from "auto-select every eligible
-- account-less student, no way to choose" to an explicit staff-driven
-- selection: a new picker RPC lists candidate students (searchable,
-- filterable, account status shown but no longer a filter), and
-- generate_assessment_access_codes now takes the exact set of student ids
-- to generate for instead of silently deciding on its own.
--
-- Two deliberate behavior changes from the original (000061) version,
-- both explicit product decisions:
--   1. A student who already has a login account can now be issued a code
--      too (e.g. their usual login is unavailable that day) - the old
--      `not exists (select 1 from student_accounts ...)` exclusion is
--      dropped entirely.
--   2. Re-selecting a student who already has a valid, unexpired code now
--      unconditionally regenerates and invalidates it, rather than being
--      silently skipped - the `on conflict ... do update` clause already
--      did this on a re-run; what changes is that eligibility no longer
--      excludes "already has a valid code" from the candidate set at all,
--      so every explicitly-selected id is always (re)generated.
--
-- ---------------------------------------------------------------------------
-- 1. list_assessment_access_code_candidates - new. Same authorization as
-- generate_assessment_access_codes (resolve_examination_actor +
-- has_assessment_scope). Returns every ACTIVE student within the
-- assessment's own academic scope, regardless of account status -
-- has_account is informational (shown per-row in the picker), never a
-- filter, since staff must be able to select an account-holder too.
-- p_search is an optional server-side ilike filter (name/admission
-- number) - a school's class roster can be large enough that shipping the
-- whole list to the client to filter isn't a good default.
-- ---------------------------------------------------------------------------

create function public.list_assessment_access_code_candidates(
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

revoke all on function public.list_assessment_access_code_candidates(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.list_assessment_access_code_candidates(uuid, text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. generate_assessment_access_codes - explicit p_student_ids uuid[]
-- instead of auto-selecting. This is a parameter-list change, so the old
-- 3-arg signature is dropped first (the function-overload gotcha, same
-- reasoning as 000074's redeem_assessment_access_code change). Confirmed
-- via `supabase migration list` this is the only migration since 000061
-- to touch this function's signature.
-- ---------------------------------------------------------------------------

drop function if exists public.generate_assessment_access_codes(uuid, text, uuid);

create function public.generate_assessment_access_codes(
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

  -- Re-validates every requested id is an active student within the
  -- assessment's own scope (defense in depth - the picker RPC above
  -- already only offers valid candidates, but this must not trust the
  -- client-supplied array blindly). Any id that doesn't match is silently
  -- excluded rather than aborting the whole batch, matching this
  -- function's own established generate-for-what-matches-the-filter
  -- shape. No longer excludes students who already have a valid code, or
  -- students who already have a login account (both deliberate 000076
  -- changes - see migration header) - every id in p_student_ids that
  -- passes scope validation gets a freshly (re)generated code.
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
        v_code := v_code || substr(v_code_chars, 1 + (get_byte(gen_random_bytes(1), 0) % length(v_code_chars)), 1);
      end loop;
      v_pin_bytes := gen_random_bytes(4);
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
          p_tenant_id, p_assessment_id, v_student.id, v_code, crypt(v_pin, gen_salt('bf')),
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

revoke all on function public.generate_assessment_access_codes(uuid, text, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.generate_assessment_access_codes(uuid, text, uuid, uuid[]) to authenticated;
