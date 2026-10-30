-- Bug fix: "function gen_random_bytes(integer) does not exist" when
-- generating or redeeming an access code.
--
-- pgcrypto was installed into the `extensions` schema, not `public`
-- (000001: `create extension if not exists pgcrypto with schema
-- extensions;`). Every security-definer function in this codebase sets
-- `search_path = public` explicitly for every call, which is correct and
-- deliberate (prevents search-path-based attacks against a definer-rights
-- function) - but it also means an unqualified call to a pgcrypto
-- function (gen_random_bytes, crypt, gen_salt) inside one of these
-- functions can never resolve, since `extensions` is never on the path.
-- This was never actually exercised live before now - confirmed via a
-- live query that gen_random_bytes/crypt/gen_salt all live in the
-- `extensions` schema on this project.
--
-- Fix: schema-qualify the three pgcrypto calls (extensions.gen_random_bytes,
-- extensions.crypt, extensions.gen_salt) rather than widening
-- search_path - keeps the existing "only ever search public" security
-- posture intact for every other identifier in these functions.
--
-- Confirmed via a full-repo grep that gen_random_bytes/crypt/gen_salt are
-- ONLY ever called from these two functions (redeem_assessment_access_code,
-- generate_assessment_access_codes) - no other currently-live function is
-- affected. Same-signature `create or replace`, no drop needed.

create or replace function public.redeem_assessment_access_code(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_code text,
  p_pin text
)
returns table (session_key uuid, status text, assessment_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant public.tenants%rowtype;
  v_access_code public.assessment_access_codes%rowtype;
  v_student public.students%rowtype;
  v_assessment public.assessments%rowtype;
  v_existing public.assessment_sessions%rowtype;
  v_module_id uuid;
  v_id uuid;
  v_session_key uuid;
  v_status text;
  v_max_pin_attempts constant integer := 5;
  v_lockout_minutes constant integer := 15;
begin
  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'EXAMINATION_SESSION_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'EXAMINATION_SESSION_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'EXAMINATION_SESSION_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'examinations') then
    raise exception 'EXAMINATION_SESSION_MODULE_DISABLED';
  end if;

  select *
  into v_access_code
  from public.assessment_access_codes aac
  where aac.tenant_id = p_tenant_id and aac.code = p_code
  for update;

  if v_access_code.id is null then
    raise exception 'EXAMINATION_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.expires_at < now() then
    raise exception 'EXAMINATION_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.locked_until is not null and v_access_code.locked_until > now() then
    raise exception 'EXAMINATION_ACCESS_CODE_LOCKED';
  end if;

  if v_access_code.pin_hash <> extensions.crypt(p_pin, v_access_code.pin_hash) then
    if v_access_code.failed_pin_attempts + 1 >= v_max_pin_attempts then
      update public.assessment_access_codes
      set failed_pin_attempts = 0, locked_until = now() + (v_lockout_minutes || ' minutes')::interval
      where id = v_access_code.id;
    else
      update public.assessment_access_codes
      set failed_pin_attempts = failed_pin_attempts + 1
      where id = v_access_code.id;
    end if;
    raise exception 'EXAMINATION_ACCESS_CODE_INVALID';
  end if;

  if v_access_code.failed_pin_attempts > 0 or v_access_code.locked_until is not null then
    update public.assessment_access_codes
    set failed_pin_attempts = 0, locked_until = null
    where id = v_access_code.id;
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_access_code.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'EXAMINATION_ACCESS_CODE_INVALID';
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = v_access_code.assessment_id and a.tenant_id = p_tenant_id
  for update;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;

  select *
  into v_existing
  from public.assessment_sessions ases
  where ases.tenant_id = p_tenant_id
    and ases.assessment_id = v_assessment.id
    and ases.student_id = v_student.id
  for update;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  if v_existing.id is not null then
    if v_access_code.redeemed_at is null then
      update public.assessment_access_codes set redeemed_at = now() where id = v_access_code.id;
    end if;
    if v_existing.status = 'submitted' then
      raise exception 'EXAMINATION_SESSION_ALREADY_SUBMITTED';
    end if;
    return query select v_existing.session_key, v_existing.status, v_existing.assessment_id;
    return;
  end if;

  if v_assessment.status not in ('scheduled', 'active') then
    raise exception 'EXAMINATION_SESSION_NOT_AVAILABLE';
  end if;

  if v_assessment.scheduled_opens_at is null or v_assessment.scheduled_closes_at is null
    or now() < v_assessment.scheduled_opens_at or now() > v_assessment.scheduled_closes_at
  then
    raise exception 'EXAMINATION_SESSION_WINDOW_CLOSED';
  end if;

  begin
    insert into public.assessment_sessions (
      tenant_id, assessment_id, student_id, entry_method, status, started_at, expected_ends_at
    )
    values (
      p_tenant_id, v_assessment.id, v_student.id, 'access_code', 'in_progress', now(),
      now() + (v_assessment.duration_minutes || ' minutes')::interval
    )
    returning assessment_sessions.id, assessment_sessions.session_key, assessment_sessions.status
    into v_id, v_session_key, v_status;
  exception
    when unique_violation then
      select *
      into v_existing
      from public.assessment_sessions ases
      where ases.tenant_id = p_tenant_id
        and ases.assessment_id = v_assessment.id
        and ases.student_id = v_student.id;

      if v_access_code.redeemed_at is null then
        update public.assessment_access_codes set redeemed_at = now() where id = v_access_code.id;
      end if;

      return query select v_existing.session_key, v_existing.status, v_existing.assessment_id;
      return;
  end;

  perform public.initialize_assessment_session_questions(
    p_tenant_id, v_id, v_assessment.id,
    v_assessment.randomize_questions, v_assessment.randomize_options, v_assessment.question_pick_count
  );

  update public.assessment_access_codes set redeemed_at = now() where id = v_access_code.id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, null, null, null, v_module_id,
    'examinations.assessment_session.started', 'assessment_session', v_id, 'success', 'server_action',
    jsonb_build_object('assessment_id', v_assessment.id, 'entry_method', 'access_code', 'student_id', v_student.id),
    jsonb_build_object('description', 'Assessment session started via access code through the examinations RPC.')
  );

  return query select v_session_key, v_status, v_assessment.id;
end;
$$;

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
