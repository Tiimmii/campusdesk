-- ICT Administrator / School Administrator direct account credential
-- management: reset a student or staff member's login password, change
-- their login email, or revoke their account access - without depending
-- on Supabase's own invite/recovery email delivery (the app's entire
-- existing invite/recovery chain requires the person to actually receive
-- and click an email, per README's own "Supabase Auth owns invitation and
-- account-recovery email delivery" statement - there was previously no
-- non-email path at all, which is the exact gap this closes).
--
-- New permission: identity.account.manage - platform-tier (module-
-- independent), mirroring membership.manage's exact precedent
-- (000001/seed catalog: 'platform' module_slug, not module-gated in any
-- RPC or Server Action). Sensitivity 'critical' (same tier as
-- membership.manage - this can take over another person's login).
-- Granted to school_administrator (locked=true, matches every other
-- school_administrator grant in this domain) and ict_administrator
-- (locked=false - a school can revoke ICT support's account-management
-- reach specifically, mirroring ict_administrator's existing
-- membership.manage grant shape exactly). Deliberately NOT granted to
-- hod/teacher - this is an ICT-support-tier capability.
--
-- Password reset and email change both require an external Supabase Auth
-- Admin API call (auth.admin.updateUserById), which cannot happen inside
-- a SQL transaction. Mirrors this codebase's own established two-phase
-- pattern for exactly this situation (000008's header: "Audit is recorded
-- non-transactionally via recordAuditEvent() from the Server Action
-- layer"): a `resolve_*_account_for_management` RPC validates permission/
-- scope and returns the identity to act on; the TypeScript service layer
-- then calls the Admin API; for email specifically, a second
-- `confirm_*_account_email_change` RPC re-validates and persists the new
-- email onto user_profiles. Both actions are audited from the TypeScript
-- layer via recordAuditEvent() after the external call's real outcome is
-- known, not inside either RPC.
--
-- Revoking access needs no external Admin API call at all: every scope/
-- permission helper in this codebase already requires
-- `up.status = 'active'` (has_tenant_permission, has_student_scope, this
-- migration's own has_account_management_scope, etc.) - flipping
-- user_profiles.status to 'disabled' (a value the check constraint has
-- allowed since 000001, previously unused) already revokes all RLS-gated
-- access everywhere in the app immediately. revoke_*_account_access is
-- therefore a single, fully self-contained, transactionally-audited RPC,
-- mirroring remove_unattached_staff_membership's exact shape - no
-- TypeScript-layer Admin API call, no separate confirm step.
--
-- Students and staff get separate RPCs throughout, never a single
-- generalized/polymorphic pair - matches this codebase's established,
-- repeatedly-documented "don't generalize across entity types" precedent
-- (has_assessment_scope vs has_question_bank_scope, has_student_scope vs
-- a hypothetical has_staff_scope). Staff/membership records are not
-- scope-restricted in this codebase at all (membership.manage's own
-- header: "platform-tier... must keep working even for a tenant with no
-- domain modules active" - confirmed no has_staff_scope-style helper
-- exists anywhere), so the staff RPCs check has_tenant_permission only;
-- the student RPCs additionally check the new has_account_management_scope.

-- ---------------------------------------------------------------------------
-- 1. New permission
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('identity.account.manage', 'platform', 'account', 'manage', 'Reset a login password, change a login email, or revoke account access for a student or staff member.', 'critical')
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

with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'identity.account.manage', true),
    ('ict_administrator', 'identity.account.manage', false)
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
-- 2. has_account_management_scope - byte-for-byte mirror of
-- has_student_scope (000018), substituting the unrestricted-check
-- permission for identity.account.manage. Deliberately duplicated, not
-- generalized - matches has_assessment_scope/has_question_bank_scope's
-- own precedent and rationale exactly.
-- ---------------------------------------------------------------------------

create or replace function public.has_account_management_scope(
  target_tenant_id uuid,
  target_academic_level_id uuid,
  target_department_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.memberships m
    join public.user_profiles up on up.id = m.user_profile_id
    join public.role_templates rt on rt.id = m.role_template_id
    where m.tenant_id = target_tenant_id
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
      and (
        m.scope = '"*"'::jsonb
        or m.scope -> 'academicLevelIds' = 'true'::jsonb
        or m.scope -> 'departmentIds' = 'true'::jsonb
        or m.scope ->> 'academicLevelIds' = '*'
        or m.scope ->> 'departmentIds' = '*'
        or (
          m.scope -> 'academicLevelIds' is null
          and m.scope -> 'departmentIds' is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'identity.account.manage'
              and rtp.granted = true
          )
        )
        or (
          target_academic_level_id is not null
          and m.scope -> 'academicLevelIds' ? target_academic_level_id::text
        )
        or (
          target_department_id is not null
          and m.scope -> 'departmentIds' ? target_department_id::text
        )
        or (
          target_academic_level_id is null
          and target_department_id is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'identity.account.manage'
              and rtp.granted = true
          )
        )
      )
  )
$$;

comment on function public.has_account_management_scope(uuid, uuid, uuid)
is 'Stable RLS helper: true if the authenticated actor holds identity.account.manage with a membership scope (unrestricted, or explicitly including the target student''s academic_level_id/department_id) covering the target. Deliberately duplicates has_student_scope rather than generalizing it.';

-- ---------------------------------------------------------------------------
-- 3. Student account management RPCs
-- ---------------------------------------------------------------------------

create or replace function public.resolve_student_account_for_management(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid
)
returns table (user_profile_id uuid, auth_user_id uuid, email text, display_name text)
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

  if v_profile.auth_user_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_AUTH_USER_MISSING';
  end if;

  return query select v_profile.id, v_profile.auth_user_id, v_profile.email, v_profile.display_name;
end;
$$;

create or replace function public.confirm_student_account_email_change(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_new_email text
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
  v_new_email text := lower(trim(p_new_email));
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

  if v_new_email = '' or v_new_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'ACCOUNT_MANAGEMENT_INVALID_EMAIL';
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
  set email = v_new_email
  where id = v_account.user_profile_id;

  update public.memberships
  set invitation_email = v_new_email
  where id = v_account.membership_id;

  return query select v_account.user_profile_id;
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

  -- Deliberately NOT deleted_at - unlike remove_unattached_staff_membership
  -- (which undoes a mistaken invite with nothing else attached yet), this
  -- membership belongs to a real student/staff record that must stay
  -- visible and queryable. fetchStaffList/fetchStudentList's own
  -- `.is("deleted_at", null)` filter would otherwise make the person
  -- vanish from their own records table the moment access is revoked -
  -- status = 'revoked' alone is enough: every scope/permission helper in
  -- this codebase already requires the linked user_profiles.status to be
  -- 'active', so access is fully blocked without hiding the row itself.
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

-- ---------------------------------------------------------------------------
-- 4. Staff account management RPCs - mirror the student RPCs above exactly,
-- keyed by membership_id instead of student_id, checking
-- has_tenant_permission only (staff/membership is not scope-restricted
-- anywhere in this codebase - confirmed no has_staff_scope exists).
-- ---------------------------------------------------------------------------

create or replace function public.resolve_staff_account_for_management(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_membership_id uuid
)
returns table (user_profile_id uuid, auth_user_id uuid, email text, display_name text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_target public.memberships%rowtype;
  v_profile public.user_profiles%rowtype;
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
    and m.deleted_at is null;

  if v_target.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_MEMBERSHIP_NOT_FOUND';
  end if;

  if v_target.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  select *
  into v_profile
  from public.user_profiles up
  where up.id = v_target.user_profile_id;

  if v_profile.auth_user_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_AUTH_USER_MISSING';
  end if;

  return query select v_profile.id, v_profile.auth_user_id, v_profile.email, v_profile.display_name;
end;
$$;

create or replace function public.confirm_staff_account_email_change(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_membership_id uuid,
  p_new_email text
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
  v_new_email text := lower(trim(p_new_email));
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

  if v_new_email = '' or v_new_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'ACCOUNT_MANAGEMENT_INVALID_EMAIL';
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
  set email = v_new_email
  where id = v_target.user_profile_id;

  update public.memberships
  set invitation_email = v_new_email
  where id = p_membership_id;

  return query select v_target.user_profile_id;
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

  -- Deliberately NOT deleted_at - see the identical comment in
  -- revoke_student_account_access above (this membership belongs to a
  -- real staff record that must stay visible in fetchStaffList, not
  -- vanish behind its own `.is("deleted_at", null)` filter).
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

-- ---------------------------------------------------------------------------
-- 5. Grants - authenticated only (the acting admin's own session), never
-- service_role, mirroring every other actor-driven RPC in this codebase.
-- ---------------------------------------------------------------------------

revoke all on function public.resolve_student_account_for_management(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.resolve_student_account_for_management(uuid, text, uuid) to authenticated;
revoke all on function public.confirm_student_account_email_change(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_student_account_email_change(uuid, text, uuid, text) to authenticated;
revoke all on function public.revoke_student_account_access(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.revoke_student_account_access(uuid, text, uuid) to authenticated;

revoke all on function public.resolve_staff_account_for_management(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.resolve_staff_account_for_management(uuid, text, uuid) to authenticated;
revoke all on function public.confirm_staff_account_email_change(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_staff_account_email_change(uuid, text, uuid, text) to authenticated;
revoke all on function public.revoke_staff_account_access(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.revoke_staff_account_access(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. staff_directory view forward-fix (000033, pushed) - adds
-- membership_status/profile_status as new trailing columns so the Staff
-- table can show whether an account was revoked, mirroring what the
-- Students table already gets from user_profiles.status. `create or
-- replace view` only supports appending new output columns (not
-- reordering/removing existing ones), which is exactly what this does -
-- every existing column stays in place.
-- ---------------------------------------------------------------------------

create or replace view public.staff_directory
with (security_invoker = true) as
select
  m.id,
  m.tenant_id,
  m.role_template_id,
  m.scope,
  m.deleted_at,
  m.created_at,
  up.display_name,
  up.email,
  m.invitation_status,
  m.status as membership_status,
  up.status as profile_status
from public.memberships m
join public.user_profiles up on up.id = m.user_profile_id;

comment on view public.staff_directory
is 'Read-only flattening of memberships + user_profiles for the Staff table - exists so display_name/email can be searched, filtered, and ordered as genuine top-level columns instead of a PostgREST embed (embeds cannot correctly filter/order the parent row set - see the migration header comment). invitation_status (000034) drives the "Resend invitation" action; membership_status/profile_status (000073) let the UI show revoked account access without a second query. Not used for writes; all staff/membership mutations still go through the existing security-definer RPCs against the base tables.';
