-- S9-3 review patch: keep public-admissions prospect conversion compatible
-- with first-class Admission Period lineage and period-aware document paths.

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
    and (
      v_prospect.admission_period_id is null
      or requirement.admission_period_id = v_prospect.admission_period_id
    )
    and not (
      (requirement.kind = 'field' and requirement.field_key = 'email' and nullif(trim(v_prospect.email), '') is not null)
      or (requirement.kind = 'field' and requirement.field_key = 'phone' and nullif(trim(v_prospect.phone), '') is not null)
      or (requirement.kind = 'field' and requirement.field_key = 'date_of_birth' and v_prospect.date_of_birth is not null)
      or (requirement.kind = 'question' and exists (
        select 1 from public.admissions_application_answers answer
        where answer.tenant_id = p_tenant_id and answer.prospect_id = p_prospect_id
          and answer.requirement_id = requirement.id
          and (
            v_prospect.admission_period_id is null
            or answer.admission_period_id = v_prospect.admission_period_id
          )
          and answer.kind = 'question' and nullif(trim(answer.value), '') is not null
      ))
      or (requirement.kind = 'document' and exists (
        select 1 from public.admissions_application_answers answer
        where answer.tenant_id = p_tenant_id and answer.prospect_id = p_prospect_id
          and answer.requirement_id = requirement.id and answer.kind = 'document'
          and (
            answer.value like 'tenants/' || p_tenant_id::text || '/admissions/' || p_prospect_id::text || '/documents/%'
            or (
              v_prospect.admission_period_id is not null
              and answer.admission_period_id = v_prospect.admission_period_id
              and answer.value like 'tenants/' || p_tenant_id::text || '/admissions/' || v_prospect.admission_period_id::text || '/prospects/' || p_prospect_id::text || '/documents/%'
            )
          )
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

revoke all on function public.convert_admissions_prospect(uuid,text,uuid,timestamptz,jsonb) from public, anon;
grant execute on function public.convert_admissions_prospect(uuid,text,uuid,timestamptz,jsonb) to authenticated;
