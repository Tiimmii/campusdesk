-- Hard delete for Staff/Student/Guardian/Prospect records.
--
-- The existing archive_*_record RPCs are a soft delete (status flip) and
-- stay the primary "remove this record" action. This adds a genuinely
-- destructive delete_*_record RPC on top, gated behind the SAME
-- records.<domain>.manage permission plus a hard precondition: the record
-- must already be archived (staff: employment_status = 'terminated').
-- Archive-then-delete gives admins a deliberate two-step path to permanent
-- removal instead of a single click on a live record, on top of the
-- application layer's type-the-name confirmation dialog.
--
-- Child rows are cleaned up by the existing ON DELETE CASCADE foreign keys
-- (student_guardians, prospect_guardians) - no explicit child deletes are
-- needed here. Student is the one exception: a student with a login
-- account (student_accounts) is NOT eligible for hard delete, because that
-- account's linked membership/user_profile/auth user would be orphaned by
-- a cascade with no compensating cleanup. The RPC blocks that case; the
-- caller has to remove the student's account access first through the
-- existing account flow.

-- ---------------------------------------------------------------------------
-- delete_staff_record
-- ---------------------------------------------------------------------------
create or replace function public.delete_staff_record(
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
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_existing public.staff%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STAFF_RECORD_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'STAFF_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STAFF_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STAFF_RECORD_TENANT_NOT_ACTIVE';
  end if;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  if v_module_id is null then
    raise exception 'STAFF_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.staff.manage') then
    raise exception 'STAFF_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.staff
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'STAFF_RECORD_NOT_FOUND';
  end if;

  if v_existing.employment_status <> 'terminated' then
    raise exception 'STAFF_RECORD_NOT_ARCHIVED';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  delete from public.staff
  where id = p_id
    and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.staff.deleted', 'staff', p_id, 'success', 'server_action',
    jsonb_build_object(
      'employment_status', v_existing.employment_status,
      'job_title', v_existing.job_title,
      'department_id', v_existing.department_id
    ),
    null,
    jsonb_build_object(
      'description', 'Staff employment record was permanently deleted through the staff-records RPC.',
      'auditContract', 'Row delete and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

grant execute on function public.delete_staff_record(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- delete_student_record
-- ---------------------------------------------------------------------------
create or replace function public.delete_student_record(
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
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_existing public.students%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_RECORD_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'STUDENT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STUDENT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_RECORD_TENANT_NOT_ACTIVE';
  end if;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  if v_module_id is null then
    raise exception 'STUDENT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.students
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'STUDENT_RECORD_NOT_FOUND';
  end if;

  if not public.has_student_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'STUDENT_RECORD_SCOPE_DENIED';
  end if;

  if v_existing.status <> 'archived' then
    raise exception 'STUDENT_RECORD_NOT_ARCHIVED';
  end if;

  if exists (
    select 1 from public.student_accounts sa where sa.student_id = p_id
  ) then
    raise exception 'STUDENT_RECORD_HAS_ACCOUNT';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  delete from public.students
  where id = p_id
    and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.student.deleted', 'student', p_id, 'success', 'server_action',
    jsonb_build_object(
      'status', v_existing.status,
      'admission_number', v_existing.admission_number,
      'academic_level_id', v_existing.academic_level_id,
      'department_id', v_existing.department_id
    ),
    null,
    jsonb_build_object(
      'description', 'Student record was permanently deleted through the student-records RPC.',
      'auditContract', 'Row delete (cascading to student_guardians links) and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

grant execute on function public.delete_student_record(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- delete_guardian_record
-- ---------------------------------------------------------------------------
create or replace function public.delete_guardian_record(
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
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_existing public.guardians%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'GUARDIAN_RECORD_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'GUARDIAN_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'GUARDIAN_RECORD_TENANT_NOT_ACTIVE';
  end if;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  if v_module_id is null then
    raise exception 'GUARDIAN_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.guardian.manage') then
    raise exception 'GUARDIAN_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.guardians
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'GUARDIAN_RECORD_NOT_FOUND';
  end if;

  if not public.has_guardian_scope(p_tenant_id, p_id) then
    raise exception 'GUARDIAN_RECORD_SCOPE_DENIED';
  end if;

  if v_existing.status <> 'archived' then
    raise exception 'GUARDIAN_RECORD_NOT_ARCHIVED';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  delete from public.guardians
  where id = p_id
    and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.guardian.deleted', 'guardian', p_id, 'success', 'server_action',
    jsonb_build_object(
      'status', v_existing.status,
      'email', v_existing.email,
      'phone', v_existing.phone
    ),
    null,
    jsonb_build_object(
      'description', 'Guardian record was permanently deleted through the guardian-records RPC.',
      'auditContract', 'Row delete (cascading to student_guardians/prospect_guardians links) and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

grant execute on function public.delete_guardian_record(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- delete_prospect_record
-- ---------------------------------------------------------------------------
create or replace function public.delete_prospect_record(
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
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership record;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_existing public.prospects%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PROSPECT_RECORD_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'PROSPECT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'PROSPECT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'PROSPECT_RECORD_TENANT_NOT_ACTIVE';
  end if;

  select mo.id
  into v_module_id
  from public.tenant_modules tm
  join public.modules mo on mo.id = tm.module_id
  where tm.tenant_id = p_tenant_id
    and mo.slug = 'records'
    and mo.is_active = true
    and tm.status in ('active', 'trial');

  if v_module_id is null then
    raise exception 'PROSPECT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage') then
    raise exception 'PROSPECT_RECORD_FORBIDDEN';
  end if;

  select *
  into v_existing
  from public.prospects
  where id = p_id
    and tenant_id = p_tenant_id
    and deleted_at is null
  for update;

  if v_existing.id is null then
    raise exception 'PROSPECT_RECORD_NOT_FOUND';
  end if;

  if v_existing.status <> 'archived' then
    raise exception 'PROSPECT_RECORD_NOT_ARCHIVED';
  end if;

  select m.id, m.scope
  into v_membership
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  delete from public.prospects
  where id = p_id
    and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership.id, v_module_id,
    'records.prospect.deleted', 'prospect', p_id, 'success', 'server_action',
    jsonb_build_object(
      'status', v_existing.status,
      'email', v_existing.email,
      'phone', v_existing.phone
    ),
    null,
    jsonb_build_object(
      'description', 'Prospect record was permanently deleted through the prospect-records RPC.',
      'auditContract', 'Row delete (cascading to prospect_guardians links) and audit insert run inside one database function transaction.'
    )
  );

  return query select p_id;
end;
$$;

grant execute on function public.delete_prospect_record(uuid, text, uuid) to authenticated;
