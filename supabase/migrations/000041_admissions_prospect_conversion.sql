-- Story 5.5: atomic, auditable public-application prospect conversion.

alter table public.prospects drop constraint if exists prospects_status_check;
alter table public.prospects add constraint prospects_status_check
  check (status in ('inquiry','applied','under_review','accepted','waitlisted','rejected','converted','archived'));

create unique index if not exists uidx_students_tenant_id
  on public.students (tenant_id, id);

create table public.admissions_conversions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  prospect_id uuid not null,
  student_id uuid not null,
  converted_by_profile_id uuid references public.user_profiles(id) on delete set null,
  conversion_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admissions_conversions_tenant_prospect_fk
    foreign key (tenant_id, prospect_id)
    references public.prospects(tenant_id, id) on delete restrict,
  constraint admissions_conversions_tenant_student_fk
    foreign key (tenant_id, student_id)
    references public.students(tenant_id, id) on delete restrict,
  constraint admissions_conversions_unique_prospect unique (prospect_id),
  constraint admissions_conversions_unique_student unique (student_id)
);

create index idx_admissions_conversions_tenant_prospect
  on public.admissions_conversions (tenant_id, prospect_id);
create index idx_admissions_conversions_tenant_student
  on public.admissions_conversions (tenant_id, student_id);
create trigger admissions_conversions_set_updated_at
before update on public.admissions_conversions
for each row execute function public.set_updated_at();

alter table public.admissions_conversions enable row level security;
create policy admissions_conversions_select_converters
on public.admissions_conversions for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.prospect.read')
  and public.has_tenant_permission(tenant_id, 'admissions.conversion.manage')
);
revoke all on public.admissions_conversions from public, anon, authenticated;
grant select on public.admissions_conversions to authenticated;

with permission_row as (
  select 'admissions.conversion.manage'::text code,
         'conversion'::text area,
         'manage'::text action,
         'Convert accepted public admissions prospects into student records.'::text description,
         'sensitive'::text sensitivity
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, module.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_row pr
join public.modules module on module.slug = 'admissions'
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();

with mappings(role_slug, locked) as (
  values ('school_administrator', true), ('admissions_officer', true)
)
insert into public.role_template_permissions(role_template_id, permission_id, granted, locked)
select role.id, permission.id, true, mappings.locked
from mappings
join public.role_templates role on role.slug = mappings.role_slug
join public.permissions permission on permission.code = 'admissions.conversion.manage'
on conflict (role_template_id, permission_id) do update
set granted = true, locked = excluded.locked, updated_at = now();

-- A converted prospect is immutable. The one legal transition into converted
-- is performed by the conversion RPC in the same transaction as student creation.
create or replace function public.guard_converted_prospect()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' and old.status = 'converted' then
    raise exception 'PROSPECT_ALREADY_CONVERTED';
  end if;
  if tg_op = 'UPDATE' and old.status = 'converted' then
    raise exception 'PROSPECT_ALREADY_CONVERTED';
  end if;
  if tg_op = 'UPDATE' and new.status = 'converted' and old.status <> 'accepted' then
    raise exception 'PROSPECT_CONVERSION_NOT_ACCEPTED';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger prospects_guard_converted
before update or delete on public.prospects
for each row execute function public.guard_converted_prospect();

create or replace function public.guard_converted_prospect_guardian()
returns trigger language plpgsql set search_path = public as $$
declare
  v_prospect_id uuid := case when tg_op = 'DELETE' then old.prospect_id else new.prospect_id end;
begin
  if exists (
    select 1 from public.prospects prospect
    where prospect.id = v_prospect_id and prospect.status = 'converted'
  ) then
    raise exception 'PROSPECT_ALREADY_CONVERTED';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger prospect_guardians_guard_converted
before insert or update or delete on public.prospect_guardians
for each row execute function public.guard_converted_prospect_guardian();

create or replace function public.admissions_conversion_scope_allows(
  p_scope jsonb,
  p_academic_level_id uuid,
  p_department_id uuid
)
returns boolean language sql immutable set search_path = public as $$
  select coalesce((
    p_scope = '"*"'::jsonb
    or p_scope -> 'academicLevelIds' = 'true'::jsonb
    or p_scope -> 'departmentIds' = 'true'::jsonb
    or p_scope ->> 'academicLevelIds' = '*'
    or p_scope ->> 'departmentIds' = '*'
    or (p_scope -> 'academicLevelIds' is null and p_scope -> 'departmentIds' is null)
    or (p_scope -> 'academicLevelIds' ? p_academic_level_id::text)
    or (p_department_id is not null and p_scope -> 'departmentIds' ? p_department_id::text)
  ), false)
$$;

create or replace function public.convert_admissions_prospect(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_prospect_id uuid,
  p_expected_updated_at timestamptz,
  p_payload jsonb
)
returns table(
  conversion_id uuid,
  student_id uuid,
  prospect_id uuid,
  already_converted boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_auth_id uuid := auth.uid();
  v_profile_id uuid;
  v_membership public.memberships%rowtype;
  v_prospect public.prospects%rowtype;
  v_existing public.admissions_conversions%rowtype;
  v_module_id uuid;
  v_student_id uuid;
  v_conversion_id uuid;
  v_level_id uuid := public.student_payload_uuid(p_payload, 'academic_level_id');
  v_department_id uuid := public.student_payload_uuid(p_payload, 'department_id');
  v_admission_number text := nullif(trim(p_payload->>'admission_number'), '');
  v_gender text := nullif(trim(p_payload->>'gender'), '');
  v_account_requested boolean := coalesce((p_payload->>'request_account')::boolean, false);
  v_account_email text := lower(nullif(trim(p_payload->>'account_email'), ''));
  v_missing_labels text[];
  v_snapshot jsonb;
begin
  if v_auth_id is null then raise exception 'UNAUTHORIZED'; end if;

  select profile.id into v_profile_id
  from public.user_profiles profile
  where profile.auth_user_id = v_auth_id
    and profile.status = 'active' and profile.deleted_at is null;
  if v_profile_id is null then raise exception 'PROFILE_REQUIRED'; end if;

  select membership.* into v_membership
  from public.memberships membership
  join public.tenants tenant on tenant.id = membership.tenant_id
  where membership.tenant_id = p_tenant_id
    and membership.user_profile_id = v_profile_id
    and membership.status = 'active' and membership.deleted_at is null
    and tenant.slug = p_tenant_slug and tenant.tenant_type = 'school'
    and tenant.status in ('setup','active') and tenant.deleted_at is null
  limit 1;
  if v_membership.id is null then raise exception 'FORBIDDEN'; end if;
  if not public.has_active_tenant_module(p_tenant_id, 'admissions')
     or not public.has_active_tenant_module(p_tenant_id, 'records')
  then raise exception 'MODULE_DISABLED'; end if;
  if not public.has_tenant_permission(p_tenant_id, 'admissions.conversion.manage')
     or not public.has_tenant_permission(p_tenant_id, 'records.prospect.read')
  then raise exception 'FORBIDDEN'; end if;

  select * into v_prospect from public.prospects prospect
  where prospect.id = p_prospect_id and prospect.tenant_id = p_tenant_id
    and prospect.deleted_at is null
    and prospect.source_metadata->>'route' = '/api/public-admissions'
  for update;
  if v_prospect.id is null then raise exception 'NOT_FOUND'; end if;

  select * into v_existing from public.admissions_conversions conversion
  where conversion.tenant_id = p_tenant_id and conversion.prospect_id = p_prospect_id;
  if v_existing.id is not null then
    return query select v_existing.id, v_existing.student_id, p_prospect_id, true;
    return;
  end if;

  if v_prospect.status <> 'accepted' then raise exception 'PROSPECT_CONVERSION_NOT_ACCEPTED'; end if;
  if p_expected_updated_at is null or v_prospect.updated_at <> p_expected_updated_at
  then raise exception 'CONFLICT'; end if;
  if v_level_id is null then raise exception 'PROSPECT_CONVERSION_INVALID_PLACEMENT'; end if;
  if not exists (
    select 1 from public.academic_levels level
    where level.id = v_level_id and level.tenant_id = p_tenant_id and level.status = 'active'
  ) then raise exception 'PROSPECT_CONVERSION_INVALID_PLACEMENT'; end if;
  if v_department_id is not null and not exists (
    select 1 from public.departments department
    where department.id = v_department_id and department.tenant_id = p_tenant_id and department.status = 'active'
  ) then raise exception 'PROSPECT_CONVERSION_INVALID_PLACEMENT'; end if;
  if not public.has_student_scope(p_tenant_id, v_level_id, v_department_id)
  then raise exception 'PROSPECT_CONVERSION_SCOPE_DENIED'; end if;

  select array_agg(requirement.label order by requirement.sequence)
  into v_missing_labels
  from public.admissions_requirements requirement
  where requirement.tenant_id = p_tenant_id
    and requirement.status = 'active' and requirement.is_required
    and not (
      (requirement.kind = 'field' and requirement.field_key = 'email' and nullif(trim(v_prospect.email), '') is not null)
      or (requirement.kind = 'field' and requirement.field_key = 'phone' and nullif(trim(v_prospect.phone), '') is not null)
      or (requirement.kind = 'field' and requirement.field_key = 'date_of_birth' and v_prospect.date_of_birth is not null)
      or (requirement.kind = 'question' and exists (
        select 1 from public.admissions_application_answers answer
        where answer.tenant_id = p_tenant_id and answer.prospect_id = p_prospect_id
          and answer.requirement_id = requirement.id
          and answer.kind = 'question' and nullif(trim(answer.value), '') is not null
      ))
      or (requirement.kind = 'document' and exists (
        select 1 from public.admissions_application_answers answer
        where answer.tenant_id = p_tenant_id and answer.prospect_id = p_prospect_id
          and answer.requirement_id = requirement.id and answer.kind = 'document'
          and answer.value like 'tenants/' || p_tenant_id::text || '/admissions/' || p_prospect_id::text || '/documents/%'
      ))
    );
  if coalesce(array_length(v_missing_labels, 1), 0) > 0
  then raise exception 'PROSPECT_CONVERSION_MISSING_REQUIRED_DATA:%', array_to_string(v_missing_labels, '|'); end if;
  if nullif(trim(v_prospect.first_name), '') is null or nullif(trim(v_prospect.last_name), '') is null
  then raise exception 'PROSPECT_CONVERSION_MISSING_REQUIRED_DATA:First name|Last name'; end if;

  if exists (
    select 1 from public.tenants tenant
    where tenant.id = p_tenant_id and (
      tenant.student_account_requirement = 'required'
      or (tenant.student_account_requirement = 'optional' and v_account_requested)
    )
  ) and (v_account_email is null or v_account_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
  then raise exception 'PROSPECT_CONVERSION_ACCOUNT_EMAIL_REQUIRED'; end if;

  begin
    insert into public.students(
      tenant_id, admission_number, first_name, last_name, date_of_birth, gender,
      academic_level_id, department_id, status
    ) values (
      p_tenant_id, v_admission_number, v_prospect.first_name, v_prospect.last_name,
      v_prospect.date_of_birth, v_gender, v_level_id, v_department_id, 'active'
    ) returning id into v_student_id;
  exception when unique_violation then
    raise exception 'PROSPECT_CONVERSION_DUPLICATE_ADMISSION_NUMBER';
  end;

  insert into public.student_guardians(
    tenant_id, student_id, guardian_id, relationship_label, is_primary_contact
  )
  select link.tenant_id, v_student_id, link.guardian_id,
         link.relationship_label, link.is_primary_contact
  from public.prospect_guardians link
  join public.guardians guardian
    on guardian.id = link.guardian_id and guardian.tenant_id = link.tenant_id
  where link.tenant_id = p_tenant_id and link.prospect_id = p_prospect_id
    and guardian.deleted_at is null
  on conflict (student_id, guardian_id) do nothing;

  v_snapshot := jsonb_build_object(
    'prospectId', p_prospect_id, 'studentId', v_student_id,
    'firstName', v_prospect.first_name, 'lastName', v_prospect.last_name,
    'dateOfBirth', v_prospect.date_of_birth, 'admissionNumber', v_admission_number,
    'gender', v_gender, 'academicLevelId', v_level_id,
    'departmentId', v_department_id, 'requestAccount', v_account_requested,
    'accountEmail', v_account_email
  );
  insert into public.admissions_conversions(
    tenant_id, prospect_id, student_id, converted_by_profile_id, conversion_snapshot
  ) values (p_tenant_id, p_prospect_id, v_student_id, v_profile_id, v_snapshot)
  returning id into v_conversion_id;

  update public.prospects set status = 'converted'
  where id = p_prospect_id and tenant_id = p_tenant_id;

  select module.id into v_module_id from public.modules module where module.slug = 'admissions';
  if v_module_id is null then raise exception 'AUDIT_MODULE_NOT_FOUND'; end if;

  insert into public.audit_events(
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  ) values
  (p_tenant_id, v_profile_id, v_auth_id, v_membership.id, v_module_id,
   'admissions.prospect_converted', 'prospect', p_prospect_id, 'success', 'server_action',
   to_jsonb(v_prospect), jsonb_build_object('status','converted'),
   jsonb_build_object('conversionId',v_conversion_id,'studentId',v_student_id)),
  (p_tenant_id, v_profile_id, v_auth_id, v_membership.id, v_module_id,
   'records.student.created_from_prospect', 'student', v_student_id, 'success', 'server_action',
   null, v_snapshot,
   jsonb_build_object('conversionId',v_conversion_id,'prospectId',p_prospect_id));

  return query select v_conversion_id, v_student_id, p_prospect_id, false;
end;
$$;

revoke all on function public.guard_converted_prospect() from public, anon, authenticated;
revoke all on function public.guard_converted_prospect_guardian() from public, anon, authenticated;
revoke all on function public.admissions_conversion_scope_allows(jsonb,uuid,uuid) from public, anon, authenticated;
revoke all on function public.convert_admissions_prospect(uuid,text,uuid,timestamptz,jsonb) from public, anon;
grant execute on function public.convert_admissions_prospect(uuid,text,uuid,timestamptz,jsonb) to authenticated;
