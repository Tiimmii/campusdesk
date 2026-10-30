-- S9-4 (Epic 5, Story 5.3 corrective): period-aware authenticated review.
--
-- Keep the Sprint 8 public-admissions marker as a compatibility boundary while
-- making first-class Admission Period lineage authoritative for review.

drop view if exists public.admissions_application_completeness;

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
  -- Story 9.5 adds assessment.admission_period_id. Until then this deliberately
  -- remains a prospect-level compatibility summary so legacy assessments are
  -- visible instead of being silently hidden under a fabricated period filter.
  select array_agg(distinct assessment.status order by assessment.status) as states
  from public.admissions_assessments assessment
  where assessment.prospect_id = prospect.id
    and assessment.tenant_id = prospect.tenant_id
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
  'RLS-invoker admissions review projection with completeness scoped to the effective Admission Period. Assessment state remains prospect-scoped until Story 9.5.';

-- The old five-argument overload cannot prove which period the operator
-- selected, so it is dropped outright rather than left revoked-but-present.
drop function if exists public.bulk_update_admissions_application_decisions(
  uuid, text, uuid[], text, text
);

create or replace function public.bulk_update_admissions_application_decisions(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_admission_period_id uuid,
  p_ids uuid[],
  p_status text,
  p_eligibility_status text
)
returns table(updated_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
  v_id uuid;
  v_existing public.prospects%rowtype;
  v_period public.admission_periods%rowtype;
  v_expected_count integer;
begin
  select *
  into v_period
  from public.admission_periods period
  where period.id = p_admission_period_id
    and period.tenant_id = p_tenant_id;

  if v_period.id is null then
    raise exception 'ADMISSIONS_BULK_DECISION_PERIOD_MISMATCH';
  end if;

  if v_period.status in ('closed', 'archived') then
    raise exception 'ADMISSION_PERIOD_READ_ONLY';
  end if;

  select coalesce(array_agg(distinct id_value), '{}'::uuid[])
  into v_ids
  from unnest(coalesce(p_ids, '{}'::uuid[])) as ids(id_value)
  where id_value is not null;

  if array_length(v_ids, 1) is null then
    raise exception 'ADMISSIONS_BULK_DECISION_EMPTY_SELECTION';
  end if;

  if array_length(v_ids, 1) > 100 then
    raise exception 'ADMISSIONS_BULK_DECISION_TOO_MANY';
  end if;

  if p_status not in ('inquiry', 'applied', 'under_review', 'accepted', 'waitlisted', 'rejected')
    or p_eligibility_status not in ('pending', 'eligible', 'ineligible') then
    raise exception 'ADMISSIONS_BULK_DECISION_INVALID_PAYLOAD';
  end if;

  select count(*)::integer
  into v_expected_count
  from public.prospects prospect
  where prospect.tenant_id = p_tenant_id
    and prospect.id = any(v_ids)
    and prospect.deleted_at is null
    and prospect.status not in ('archived', 'converted')
    and prospect.source_metadata->>'route' = '/api/public-admissions'
    and coalesce(
      prospect.admission_period_id,
      case
        when prospect.source_metadata->>'admission_period_id'
          ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (prospect.source_metadata->>'admission_period_id')::uuid
        else null
      end
    ) = p_admission_period_id;

  if v_expected_count <> array_length(v_ids, 1) then
    raise exception 'ADMISSIONS_BULK_DECISION_PERIOD_MISMATCH';
  end if;

  foreach v_id in array v_ids loop
    select * into v_existing
    from public.prospects prospect
    where prospect.tenant_id = p_tenant_id
      and prospect.id = v_id
      and prospect.deleted_at is null;

    perform updated.id
    from public.update_prospect_record(
      p_tenant_id,
      p_tenant_slug,
      v_id,
      jsonb_build_object(
        'first_name', v_existing.first_name,
        'last_name', v_existing.last_name,
        'email', v_existing.email,
        'phone', v_existing.phone,
        'date_of_birth', v_existing.date_of_birth,
        'status', p_status,
        'eligibility_status', p_eligibility_status
      )
    ) as updated(id);
  end loop;

  updated_count := array_length(v_ids, 1);
  return next;
end;
$$;

revoke all on function public.bulk_update_admissions_application_decisions(
  uuid, text, uuid, uuid[], text, text
) from public, anon, authenticated;
grant execute on function public.bulk_update_admissions_application_decisions(
  uuid, text, uuid, uuid[], text, text
) to authenticated;
