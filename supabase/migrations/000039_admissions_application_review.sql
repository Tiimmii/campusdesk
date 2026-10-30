-- Story 5.3: efficient, RLS-aware application completeness for admissions review.
create view public.admissions_application_completeness
with (security_invoker = true)
as
select
  p.id as prospect_id,
  p.tenant_id,
  p.first_name,
  p.last_name,
  p.email,
  p.phone,
  p.date_of_birth,
  p.status,
  p.eligibility_status,
  p.created_at,
  count(r.id)::integer as required_count,
  count(r.id) filter (
    where case
      when r.kind = 'field' and r.field_key = 'email' then nullif(trim(p.email), '') is not null
      when r.kind = 'field' and r.field_key = 'phone' then nullif(trim(p.phone), '') is not null
      when r.kind = 'field' and r.field_key = 'date_of_birth' then p.date_of_birth is not null
      when r.kind in ('document', 'question') then a.id is not null
      else false
    end
  )::integer as answered_required_count,
  (count(r.id) - count(r.id) filter (
    where case
      when r.kind = 'field' and r.field_key = 'email' then nullif(trim(p.email), '') is not null
      when r.kind = 'field' and r.field_key = 'phone' then nullif(trim(p.phone), '') is not null
      when r.kind = 'field' and r.field_key = 'date_of_birth' then p.date_of_birth is not null
      when r.kind in ('document', 'question') then a.id is not null
      else false
    end
  ))::integer as missing_required_count
from public.prospects p
left join public.admissions_requirements r
  on r.tenant_id = p.tenant_id
 and r.status = 'active'
 and r.is_required = true
left join public.admissions_application_answers a
  on a.prospect_id = p.id
 and a.requirement_id = r.id
where public.has_active_tenant_module(p.tenant_id, 'admissions')
  and public.has_tenant_permission(p.tenant_id, 'records.prospect.read')
  and p.source_metadata->>'route' = '/api/public-admissions'
group by p.id;

revoke all on public.admissions_application_completeness from public, anon;
revoke insert, update, delete, truncate, references, trigger
  on public.admissions_application_completeness
  from authenticated, service_role;
grant select on public.admissions_application_completeness to authenticated;

-- Application reviewers need requirement labels/completeness without receiving
-- requirement-management authority. This mirrors the answers-table read shape.
create policy admissions_requirements_select_application_review
on public.admissions_requirements for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_tenant_permission(tenant_id, 'records.prospect.read')
);

comment on view public.admissions_application_completeness is
  'RLS-invoker admissions review projection with current required-item completeness per prospect.';
