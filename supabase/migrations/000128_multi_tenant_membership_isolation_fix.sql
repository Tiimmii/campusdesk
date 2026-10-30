-- Live feedback: a person can legitimately hold accounts at multiple
-- tenants under one shared login (guardian-invitation-service.ts's
-- reconcileExistingAuthUser already handles inviting an email that already
-- has an auth user elsewhere - this is intentional, not a bug). But every
-- admin-mutation RPC built so far (000073/000075/000121/000127) was written
-- assuming one person = one tenant, and leaks across tenant boundaries as a
-- result:
--
--   1. revoke_student_account_access/revoke_guardian_account_access/
--      revoke_staff_account_access/revoke_platform_membership_access all set
--      user_profiles.status = 'disabled' - a GLOBAL field. getCurrentProfile()
--      (src/lib/auth/current-profile.ts) treats any non-'active' profile
--      status as a hard, all-tenants lockout, returning zero memberships
--      regardless of how many are actually still active. Revoking someone's
--      access at School A today would also lock them out of School B.
--   2. finalize_student_account_removal/finalize_guardian_account_removal
--      ("Remove account") delete the user_profiles row outright, which
--      cascades `on delete cascade` through EVERY membership that profile
--      holds anywhere (memberships.user_profile_id references
--      user_profiles(id) on delete cascade) - not just the one tenant the
--      admin is acting on. Removing a student's account at School A would
--      destroy their guardian/staff/Platform memberships at every other tenant
--      too.
--
-- Verified this is safe to fix without weakening tenant isolation:
-- has_tenant_permission() (000008/000112) already independently checks
-- both up.status = 'active' AND m.tenant_id = target_tenant_id AND
-- m.status = 'active' - dropping the global profile disable and relying on
-- memberships.status alone still correctly blocks the revoked tenant while
-- leaving every other tenant's membership evaluation untouched, since each
-- is checked independently against its own tenant_id.
--
-- Password/email reset (setAccountPassword/setAccountEmail, also global via
-- auth.admin.updateUserById) is a related but separate, larger product
-- decision (self-service reset vs. admin-set-directly) - not addressed
-- here.

-- ---------------------------------------------------------------------------
-- 1. resolve_student_account_for_removal / finalize_student_account_removal -
-- only cascade-delete the shared profile (and therefore every other tenant's
-- membership) when this really is the person's only membership anywhere.
-- Otherwise, remove just this tenant's local link and archive just this
-- membership row, leaving the shared login and every other membership
-- intact. Return-column addition, not just a body change - drop first so
-- `create or replace` doesn't error trying to change RETURNS TABLE shape.
-- ---------------------------------------------------------------------------

drop function if exists public.resolve_student_account_for_removal(uuid, text, uuid);

create function public.resolve_student_account_for_removal(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid
)
returns table (auth_user_id uuid, has_other_memberships boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_account public.student_accounts%rowtype;
  v_profile public.user_profiles%rowtype;
  v_has_other_memberships boolean;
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

  if v_tenant.student_account_requirement <> 'optional' then
    raise exception 'ACCOUNT_REMOVAL_NOT_OPTIONAL';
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
  where sa.student_id = p_student_id and sa.tenant_id = p_tenant_id;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  select *
  into v_profile
  from public.user_profiles up
  where up.id = v_account.user_profile_id;

  select exists (
    select 1
    from public.memberships m
    where m.user_profile_id = v_profile.id
      and m.id <> v_account.membership_id
      and m.deleted_at is null
  )
  into v_has_other_memberships;

  return query select v_profile.auth_user_id, v_has_other_memberships;
end;
$$;

create or replace function public.finalize_student_account_removal(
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
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_account public.student_accounts%rowtype;
  v_has_other_memberships boolean;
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

  if v_tenant.student_account_requirement <> 'optional' then
    raise exception 'ACCOUNT_REMOVAL_NOT_OPTIONAL';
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

  select exists (
    select 1
    from public.memberships m
    where m.user_profile_id = v_account.user_profile_id
      and m.id <> v_account.membership_id
      and m.deleted_at is null
  )
  into v_has_other_memberships;

  -- student_accounts first either way (RESTRICT on both its FKs).
  delete from public.student_accounts where id = v_account.id;

  if v_has_other_memberships then
    -- The shared login is still in use elsewhere - only remove this
    -- tenant's link, never the profile (which would cascade-delete every
    -- other tenant's membership too).
    update public.memberships
    set status = 'archived', deleted_at = now()
    where id = v_account.membership_id;
  else
    delete from public.user_profiles where id = v_account.user_profile_id;
  end if;

  return query select p_student_id;
end;
$$;

revoke all on function public.resolve_student_account_for_removal(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.resolve_student_account_for_removal(uuid, text, uuid) to authenticated;

comment on function public.resolve_student_account_for_removal(uuid, text, uuid)
is 'Validates a student account removal and reports whether the shared login has other memberships elsewhere (in which case the caller must not delete the global auth user).';

-- ---------------------------------------------------------------------------
-- 2. resolve_guardian_account_for_removal / finalize_guardian_account_removal -
-- exact mirror of the student fix above.
-- ---------------------------------------------------------------------------

drop function if exists public.resolve_guardian_account_for_removal(uuid, text, uuid);

create function public.resolve_guardian_account_for_removal(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid
)
returns table (auth_user_id uuid, has_other_memberships boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
  v_profile public.user_profiles%rowtype;
  v_has_other_memberships boolean;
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

  if v_tenant.parent_account_requirement <> 'optional' then
    raise exception 'ACCOUNT_REMOVAL_NOT_OPTIONAL';
  end if;

  select *
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  select *
  into v_profile
  from public.user_profiles up
  where up.id = v_account.user_profile_id;

  select exists (
    select 1
    from public.memberships m
    where m.user_profile_id = v_profile.id
      and m.id <> v_account.membership_id
      and m.deleted_at is null
  )
  into v_has_other_memberships;

  return query select v_profile.auth_user_id, v_has_other_memberships;
end;
$$;

create or replace function public.finalize_guardian_account_removal(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid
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
  v_tenant public.tenants%rowtype;
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
  v_has_other_memberships boolean;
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

  if v_tenant.parent_account_requirement <> 'optional' then
    raise exception 'ACCOUNT_REMOVAL_NOT_OPTIONAL';
  end if;

  select *
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id
  for update;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  select exists (
    select 1
    from public.memberships m
    where m.user_profile_id = v_account.user_profile_id
      and m.id <> v_account.membership_id
      and m.deleted_at is null
  )
  into v_has_other_memberships;

  delete from public.guardian_accounts where id = v_account.id;

  if v_has_other_memberships then
    update public.memberships
    set status = 'archived', deleted_at = now()
    where id = v_account.membership_id;
  else
    delete from public.user_profiles where id = v_account.user_profile_id;
  end if;

  return query select p_guardian_id;
end;
$$;

revoke all on function public.resolve_guardian_account_for_removal(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.resolve_guardian_account_for_removal(uuid, text, uuid) to authenticated;

comment on function public.resolve_guardian_account_for_removal(uuid, text, uuid)
is 'Validates a guardian account removal and reports whether the shared login has other memberships elsewhere (in which case the caller must not delete the global auth user).';

-- ---------------------------------------------------------------------------
-- 3. revoke_student_account_access / restore_student_account_access - stop
-- touching user_profiles.status. memberships.status alone is sufficient
-- (see rationale at the top of this file) and is what was already tenant-
-- scoped correctly.
-- ---------------------------------------------------------------------------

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

  -- memberships.status = 'revoked' alone is enough - has_tenant_permission
  -- (000008/000112) independently requires BOTH up.status = 'active' and
  -- m.tenant_id = target_tenant_id and m.status = 'active', so this tenant's
  -- access is fully blocked without touching the shared profile, and every
  -- other tenant's membership evaluation is untouched (it never looks at
  -- this tenant's membership row). Deliberately NOT deleted_at either, for
  -- the same reason as before - the row must stay visible in
  -- fetchStudentList.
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
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('description', 'Student account access was revoked through the identity RPC. Only this tenant''s membership is affected - the shared login (if used at other tenants) is untouched.')
  );

  return query select v_account.user_profile_id;
end;
$$;

create or replace function public.restore_student_account_access(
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
  v_membership public.memberships%rowtype;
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

  select *
  into v_membership
  from public.memberships m
  where m.id = v_account.membership_id
  for update;

  if v_membership.status <> 'revoked' then
    raise exception 'ACCOUNT_MANAGEMENT_NOT_REVOKED';
  end if;

  update public.memberships
  set status = 'active'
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
    'identity.account.access_restored', 'student', p_student_id, 'success', 'server_action',
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('status', 'active'),
    jsonb_build_object('description', 'Student account access was restored through the identity RPC.')
  );

  return query select v_account.user_profile_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. revoke_guardian_account_access / restore_guardian_account_access -
-- exact mirror of the student fix above.
-- ---------------------------------------------------------------------------

create or replace function public.revoke_guardian_account_access(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_actor_membership record;
  v_tenant public.tenants%rowtype;
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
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
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id
  for update;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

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
    'identity.account.access_revoked', 'guardian', p_guardian_id, 'success', 'server_action',
    jsonb_build_object('status', 'active'),
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('description', 'Guardian account access was revoked through the identity RPC. Only this tenant''s membership is affected - the shared login (if used at other tenants) is untouched.')
  );

  return query select v_account.user_profile_id;
end;
$$;

create or replace function public.restore_guardian_account_access(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid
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
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
  v_membership public.memberships%rowtype;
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
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id
  for update;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  select *
  into v_membership
  from public.memberships m
  where m.id = v_account.membership_id
  for update;

  if v_membership.status <> 'revoked' then
    raise exception 'ACCOUNT_MANAGEMENT_NOT_REVOKED';
  end if;

  update public.memberships
  set status = 'active'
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
    'identity.account.access_restored', 'guardian', p_guardian_id, 'success', 'server_action',
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('status', 'active'),
    jsonb_build_object('description', 'Guardian account access was restored through the identity RPC.')
  );

  return query select v_account.user_profile_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. revoke_staff_account_access - same fix. Staff has no restore
-- counterpart yet (a separate, already-known gap - not addressed here).
-- ---------------------------------------------------------------------------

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
    jsonb_build_object('description', 'Staff account access was revoked through the identity RPC. Only this tenant''s membership is affected - the shared login (if used at other tenants) is untouched.')
  );

  return query select v_target.user_profile_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. revoke_platform_membership_access / restore_platform_membership_access
-- (000127, earlier today) - same fix, same session.
-- ---------------------------------------------------------------------------

create or replace function public.revoke_platform_membership_access(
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
    raise exception 'PLATFORM_MEMBERSHIP_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants
  where tenant_type = 'platform'
    and deleted_at is null
  order by created_at asc
  limit 1;

  if v_tenant.id is null then
    raise exception 'PLATFORM_MEMBERSHIP_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(v_tenant.id, 'membership.manage') then
    raise exception 'PLATFORM_MEMBERSHIP_FORBIDDEN';
  end if;

  select *
  into v_target
  from public.memberships
  where id = p_membership_id
    and tenant_id = v_tenant.id
    and deleted_at is null
  for update;

  if v_target.id is null then
    raise exception 'PLATFORM_MEMBERSHIP_NOT_FOUND';
  end if;

  if v_target.user_profile_id = v_actor_profile_id then
    raise exception 'PLATFORM_MEMBERSHIP_SELF_FORBIDDEN';
  end if;

  update public.memberships
  set status = 'revoked'
  where id = p_membership_id;

  select id
  into v_module_id
  from public.modules
  where slug = 'platform';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    v_tenant.id, v_actor_profile_id, v_actor_auth_user_id, p_membership_id, v_module_id,
    'identity.account.access_revoked', 'membership', p_membership_id, 'success', 'server_action',
    jsonb_build_object('status', v_target.status),
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('description', 'Platform team member access was revoked through the identity RPC. Only the Platform membership is affected - the shared login (if also used at a school tenant) is untouched.')
  );

  return query select v_target.user_profile_id;
end;
$$;

create or replace function public.restore_platform_membership_access(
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
    raise exception 'PLATFORM_MEMBERSHIP_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants
  where tenant_type = 'platform'
    and deleted_at is null
  order by created_at asc
  limit 1;

  if v_tenant.id is null then
    raise exception 'PLATFORM_MEMBERSHIP_TENANT_NOT_FOUND';
  end if;

  if not public.has_tenant_permission(v_tenant.id, 'membership.manage') then
    raise exception 'PLATFORM_MEMBERSHIP_FORBIDDEN';
  end if;

  select *
  into v_target
  from public.memberships
  where id = p_membership_id
    and tenant_id = v_tenant.id
    and deleted_at is null
  for update;

  if v_target.id is null then
    raise exception 'PLATFORM_MEMBERSHIP_NOT_FOUND';
  end if;

  if v_target.status <> 'revoked' then
    raise exception 'PLATFORM_MEMBERSHIP_NOT_REVOKED';
  end if;

  update public.memberships
  set status = 'active'
  where id = p_membership_id;

  select id
  into v_module_id
  from public.modules
  where slug = 'platform';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    v_tenant.id, v_actor_profile_id, v_actor_auth_user_id, p_membership_id, v_module_id,
    'identity.account.access_restored', 'membership', p_membership_id, 'success', 'server_action',
    jsonb_build_object('status', 'revoked'),
    jsonb_build_object('status', 'active'),
    jsonb_build_object('description', 'Platform team member access was restored through the identity RPC.')
  );

  return query select v_target.user_profile_id;
end;
$$;
