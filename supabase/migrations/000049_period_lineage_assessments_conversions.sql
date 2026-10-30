-- S9-5 (Epic 5, Stories 5.4-5.5 corrective): first-class Admission Period
-- lineage for assessments and conversions.
--
-- admissions_assessments and admissions_conversions predate Admission
-- Periods and have no period lineage of their own. This migration adds it,
-- backfills existing rows from the owning prospect's already-resolved
-- effective period (Story 9.3's migration 000045), and makes the review
-- projection's assessment_states genuinely period-scoped instead of the
-- prospect-wide stopgap Story 9.4 shipped.

alter table public.admissions_assessments
  add column if not exists admission_period_id uuid references public.admission_periods(id) on delete set null;

alter table public.admissions_conversions
  add column if not exists admission_period_id uuid references public.admission_periods(id) on delete set null;

create index if not exists idx_admissions_assessments_tenant_period
  on public.admissions_assessments (tenant_id, admission_period_id);

create index if not exists idx_admissions_conversions_tenant_period
  on public.admissions_conversions (tenant_id, admission_period_id);

-- Backfill from the owning prospect's already-resolved effective period
-- (prospects.admission_period_id is fully backfilled as of migration 000045,
-- including the metadata-fallback and deterministic-period resolution).
update public.admissions_assessments aa
set admission_period_id = p.admission_period_id
from public.prospects p
where aa.admission_period_id is null
  and aa.prospect_id = p.id
  and aa.tenant_id = p.tenant_id
  and p.admission_period_id is not null;

update public.admissions_conversions ac
set admission_period_id = p.admission_period_id
from public.prospects p
where ac.admission_period_id is null
  and ac.prospect_id = p.id
  and ac.tenant_id = p.tenant_id
  and p.admission_period_id is not null;

-- Assessment lineage is set once, at creation, from the prospect's effective
-- period, and is never changed by update/cancel. Superseding
-- save_admissions_assessment from 000040 in a new revision, since old
-- migrations are never edited.
create or replace function public.save_admissions_assessment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_prospect_id uuid,
  p_expected_updated_at timestamptz,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_auth uuid := auth.uid();
  v_profile uuid;
  v_membership public.memberships%rowtype;
  v_module uuid;
  v_existing public.admissions_assessments%rowtype;
  v_prospect public.prospects%rowtype;
  v_id uuid;
  v_session uuid := nullif(p_payload->>'academic_session_id', '')::uuid;
  v_term uuid := nullif(p_payload->>'academic_term_id', '')::uuid;
  v_level uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_status text := coalesce(p_payload->>'status', 'scheduled');
  v_admission_period_id uuid;
begin
  if v_auth is null then raise exception 'UNAUTHORIZED'; end if;

  select up.id into v_profile
  from public.user_profiles up
  where up.auth_user_id = v_auth and up.status = 'active' and up.deleted_at is null;

  select * into v_membership
  from public.memberships membership
  where membership.tenant_id = p_tenant_id
    and membership.user_profile_id = v_profile
    and membership.status = 'active'
    and membership.deleted_at is null
  limit 1;

  if v_membership.id is null or not exists (
    select 1 from public.tenants tenant
    where tenant.id = p_tenant_id
      and tenant.slug = p_tenant_slug
      and tenant.status in ('setup', 'active')
  ) then raise exception 'FORBIDDEN'; end if;

  if not public.has_active_tenant_module(p_tenant_id, 'admissions')
    or not public.has_active_tenant_module(p_tenant_id, 'records')
  then raise exception 'MODULE_DISABLED'; end if;
  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage')
  then raise exception 'FORBIDDEN'; end if;

  select * into v_prospect
  from public.prospects prospect
  where prospect.id = p_prospect_id
    and prospect.tenant_id = p_tenant_id
    and prospect.source_metadata->>'route' = '/api/public-admissions';
  if v_prospect.id is null then raise exception 'NOT_FOUND'; end if;

  v_admission_period_id := coalesce(
    v_prospect.admission_period_id,
    case
      when v_prospect.source_metadata->>'admission_period_id'
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and exists (
         select 1
         from public.admission_periods metadata_period
         where metadata_period.id = (v_prospect.source_metadata->>'admission_period_id')::uuid
           and metadata_period.tenant_id = v_prospect.tenant_id
       )
      then (v_prospect.source_metadata->>'admission_period_id')::uuid
      else null
    end
  );

  if v_term is not null and v_session is null
  then raise exception 'INVALID_ACADEMIC_CONTEXT'; end if;
  if v_session is not null and not exists (
    select 1 from public.academic_sessions session
    where session.id = v_session and session.tenant_id = p_tenant_id
  ) then raise exception 'INVALID_ACADEMIC_CONTEXT'; end if;
  if v_term is not null and not exists (
    select 1 from public.academic_terms term
    where term.id = v_term
      and term.tenant_id = p_tenant_id
      and term.session_id = v_session
  ) then raise exception 'INVALID_ACADEMIC_CONTEXT'; end if;
  if v_level is not null and not exists (
    select 1 from public.academic_levels level
    where level.id = v_level and level.tenant_id = p_tenant_id
  ) then raise exception 'INVALID_ACADEMIC_CONTEXT'; end if;

  select module.id into v_module from public.modules module where module.slug = 'admissions';

  if p_id is null then
    if v_status <> 'scheduled' then raise exception 'INVALID_ASSESSMENT_TRANSITION'; end if;
    insert into public.admissions_assessments (
      tenant_id, prospect_id, admission_period_id, academic_session_id, academic_term_id,
      academic_level_id, title, scheduled_at, status, score, maximum_score,
      outcome_reference, notes, created_by_profile_id, updated_by_profile_id
    ) values (
      p_tenant_id, p_prospect_id, v_admission_period_id, v_session, v_term, v_level,
      trim(p_payload->>'title'), nullif(p_payload->>'scheduled_at', '')::timestamptz,
      v_status, nullif(p_payload->>'score', '')::numeric,
      nullif(p_payload->>'maximum_score', '')::numeric,
      nullif(trim(p_payload->>'outcome_reference'), ''),
      nullif(trim(p_payload->>'notes'), ''), v_profile, v_profile
    ) returning admissions_assessments.id into v_id;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, new_values, data
    ) values (
      p_tenant_id, v_profile, v_auth, v_membership.id, v_module,
      'admissions_assessment.created', 'admissions_assessment', v_id,
      'success', 'server_action', p_payload,
      jsonb_build_object('prospectId', p_prospect_id, 'admissionPeriodId', v_admission_period_id)
    );
  else
    select * into v_existing
    from public.admissions_assessments assessment
    where assessment.id = p_id
      and assessment.tenant_id = p_tenant_id
      and assessment.prospect_id = p_prospect_id
    for update;

    if v_existing.id is null then raise exception 'NOT_FOUND'; end if;
    if p_expected_updated_at is null or v_existing.updated_at <> p_expected_updated_at
    then raise exception 'CONFLICT'; end if;
    if v_existing.status <> 'scheduled'
    then raise exception 'INVALID_ASSESSMENT_TRANSITION'; end if;
    if v_status not in ('scheduled', 'completed', 'cancelled')
    then raise exception 'INVALID_ASSESSMENT_TRANSITION'; end if;

    -- admission_period_id is deliberately not in this SET clause: lineage is
    -- immutable after creation (AC1).
    update public.admissions_assessments
    set academic_session_id = v_session,
        academic_term_id = v_term,
        academic_level_id = v_level,
        title = trim(p_payload->>'title'),
        scheduled_at = nullif(p_payload->>'scheduled_at', '')::timestamptz,
        status = v_status,
        score = nullif(p_payload->>'score', '')::numeric,
        maximum_score = nullif(p_payload->>'maximum_score', '')::numeric,
        outcome_reference = nullif(trim(p_payload->>'outcome_reference'), ''),
        notes = nullif(trim(p_payload->>'notes'), ''),
        updated_by_profile_id = v_profile
    where admissions_assessments.id = p_id
    returning admissions_assessments.id into v_id;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, previous_values,
      new_values, data
    ) values (
      p_tenant_id, v_profile, v_auth, v_membership.id, v_module,
      case when v_status = 'cancelled'
        then 'admissions_assessment.cancelled'
        else 'admissions_assessment.updated'
      end,
      'admissions_assessment', v_id, 'success', 'server_action',
      to_jsonb(v_existing), p_payload,
      jsonb_build_object('prospectId', p_prospect_id, 'admissionPeriodId', v_existing.admission_period_id)
    );
  end if;

  return query select v_id;
end;
$$;

-- convert_admissions_prospect superseded to record admission_period_id on
-- the resulting admissions_conversions row. Period mutability itself is
-- enforced at the application layer (src/features/admissions/period-mutability.ts),
-- not here — this RPC has never checked Admission Period status, and Story
-- 9.5 keeps it that way so administrative completion of an already-accepted
-- prospect is not blocked by a closed/archived period at the database layer.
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
  v_admission_period_id uuid;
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

  v_admission_period_id := coalesce(
    v_prospect.admission_period_id,
    case
      when v_prospect.source_metadata->>'admission_period_id'
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and exists (
         select 1
         from public.admission_periods metadata_period
         where metadata_period.id = (v_prospect.source_metadata->>'admission_period_id')::uuid
           and metadata_period.tenant_id = v_prospect.tenant_id
       )
      then (v_prospect.source_metadata->>'admission_period_id')::uuid
      else null
    end
  );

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
    'accountEmail', v_account_email, 'admissionPeriodId', v_admission_period_id
  );
  insert into public.admissions_conversions(
    tenant_id, prospect_id, student_id, admission_period_id, converted_by_profile_id, conversion_snapshot
  ) values (p_tenant_id, p_prospect_id, v_student_id, v_admission_period_id, v_profile_id, v_snapshot)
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
   jsonb_build_object('conversionId',v_conversion_id,'studentId',v_student_id,'admissionPeriodId',v_admission_period_id)),
  (p_tenant_id, v_profile_id, v_auth_id, v_membership.id, v_module_id,
   'records.student.created_from_prospect', 'student', v_student_id, 'success', 'server_action',
   null, v_snapshot,
   jsonb_build_object('conversionId',v_conversion_id,'prospectId',p_prospect_id,'admissionPeriodId',v_admission_period_id));

  return query select v_conversion_id, v_student_id, p_prospect_id, false;
end;
$$;

revoke all on function public.save_admissions_assessment(uuid,text,uuid,uuid,timestamptz,jsonb)
  from public, anon, authenticated;
grant execute on function public.save_admissions_assessment(uuid,text,uuid,uuid,timestamptz,jsonb)
  to authenticated;
revoke all on function public.convert_admissions_prospect(uuid,text,uuid,timestamptz,jsonb) from public, anon;
grant execute on function public.convert_admissions_prospect(uuid,text,uuid,timestamptz,jsonb) to authenticated;

-- Make assessment_states genuinely period-scoped instead of the Story 9.4
-- prospect-wide stopgap.
create or replace view public.admissions_application_completeness
with (security_invoker = true)
as
select
  prospect.id as prospect_id,
  prospect.tenant_id,
  effective_period.admission_period_id,
  prospect.first_name,
  prospect.last_name,
  prospect.email,
  prospect.phone,
  prospect.date_of_birth,
  prospect.status,
  prospect.eligibility_status,
  prospect.created_at,
  count(requirement.id)::integer as required_count,
  count(requirement.id) filter (
    where case
      when requirement.kind = 'field' and requirement.field_key = 'email'
        then nullif(trim(prospect.email), '') is not null
      when requirement.kind = 'field' and requirement.field_key = 'phone'
        then nullif(trim(prospect.phone), '') is not null
      when requirement.kind = 'field' and requirement.field_key = 'date_of_birth'
        then prospect.date_of_birth is not null
      when requirement.kind in ('document', 'question') then answer.id is not null
      else false
    end
  )::integer as answered_required_count,
  (count(requirement.id) - count(requirement.id) filter (
    where case
      when requirement.kind = 'field' and requirement.field_key = 'email'
        then nullif(trim(prospect.email), '') is not null
      when requirement.kind = 'field' and requirement.field_key = 'phone'
        then nullif(trim(prospect.phone), '') is not null
      when requirement.kind = 'field' and requirement.field_key = 'date_of_birth'
        then prospect.date_of_birth is not null
      when requirement.kind in ('document', 'question') then answer.id is not null
      else false
    end
  ))::integer as missing_required_count,
  coalesce(assessment_summary.states, array['none']::text[]) as assessment_states
from public.prospects prospect
left join lateral (
  select coalesce(
    prospect.admission_period_id,
    case
      when prospect.source_metadata->>'admission_period_id'
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and exists (
         select 1
         from public.admission_periods metadata_period
         where metadata_period.id = (prospect.source_metadata->>'admission_period_id')::uuid
           and metadata_period.tenant_id = prospect.tenant_id
       )
      then (prospect.source_metadata->>'admission_period_id')::uuid
      else null
    end
  ) as admission_period_id
) effective_period on true
left join public.admissions_requirements requirement
  on requirement.tenant_id = prospect.tenant_id
 and requirement.admission_period_id = effective_period.admission_period_id
 and requirement.status = 'active'
 and requirement.is_required = true
left join public.admissions_application_answers answer
  on answer.tenant_id = prospect.tenant_id
 and answer.prospect_id = prospect.id
 and answer.requirement_id = requirement.id
 and answer.admission_period_id = effective_period.admission_period_id
left join lateral (
  -- Story 9.5: real period-scoped assessment state. Prefers first-class
  -- assessment lineage; falls back to this prospect's own legacy
  -- (pre-Story-9.5) assessments that have no admission_period_id yet, so
  -- older rows stay visible instead of disappearing, but never another
  -- prospect's or period's assessments.
  select array_agg(distinct assessment.status order by assessment.status) as states
  from public.admissions_assessments assessment
  where assessment.prospect_id = prospect.id
    and assessment.tenant_id = prospect.tenant_id
    and (
      assessment.admission_period_id = effective_period.admission_period_id
      or assessment.admission_period_id is null
    )
) assessment_summary on true
where public.has_active_tenant_module(prospect.tenant_id, 'admissions')
  and public.has_tenant_permission(prospect.tenant_id, 'records.prospect.read')
  and prospect.source_metadata->>'route' = '/api/public-admissions'
  and effective_period.admission_period_id is not null
group by prospect.id, effective_period.admission_period_id, assessment_summary.states;

revoke all on public.admissions_application_completeness from public, anon;
revoke insert, update, delete, truncate, references, trigger
  on public.admissions_application_completeness
  from authenticated, service_role;
grant select on public.admissions_application_completeness to authenticated;

comment on view public.admissions_application_completeness is
  'RLS-invoker admissions review projection with completeness and assessment state scoped to the effective Admission Period (first-class lineage, with legacy prospect-metadata and pre-Story-9.5 assessment fallbacks).';
