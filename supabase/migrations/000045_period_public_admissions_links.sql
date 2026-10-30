-- S9-3 (Epic 5, Story 5.2 corrective): period-specific public admissions links.
--
-- Public submissions now need first-class Admission Period lineage while
-- preserving the legacy `source_metadata.route = '/api/public-admissions'`
-- marker used by Sprint 8/Sprint 9 review, assessment, conversion, and
-- Records > Prospects filters.

alter table public.prospects
  add column if not exists admission_period_id uuid references public.admission_periods(id) on delete set null;

alter table public.admissions_application_answers
  add column if not exists admission_period_id uuid references public.admission_periods(id) on delete set null;

create index if not exists idx_prospects_tenant_admission_period
  on public.prospects (tenant_id, admission_period_id);

create index if not exists idx_admissions_application_answers_tenant_period_prospect
  on public.admissions_application_answers (tenant_id, admission_period_id, prospect_id);

create or replace function public.validate_public_admissions_prospect_period_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.admission_period_id is null then
    return new;
  end if;

  if not exists (
    select 1
    from public.admission_periods ap
    where ap.id = new.admission_period_id
      and ap.tenant_id = new.tenant_id
  ) then
    raise exception 'PUBLIC_ADMISSIONS_PERIOD_TENANT_MISMATCH';
  end if;

  return new;
end;
$$;

create or replace function public.validate_public_admissions_answer_period_tenant()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prospect_period_id uuid;
begin
  if new.admission_period_id is null then
    return new;
  end if;

  if not exists (
    select 1
    from public.admission_periods ap
    where ap.id = new.admission_period_id
      and ap.tenant_id = new.tenant_id
  ) then
    raise exception 'PUBLIC_ADMISSIONS_ANSWER_PERIOD_TENANT_MISMATCH';
  end if;

  select p.admission_period_id
  into v_prospect_period_id
  from public.prospects p
  where p.id = new.prospect_id
    and p.tenant_id = new.tenant_id;

  if v_prospect_period_id is not null and v_prospect_period_id <> new.admission_period_id then
    raise exception 'PUBLIC_ADMISSIONS_ANSWER_PROSPECT_PERIOD_MISMATCH';
  end if;

  if new.requirement_id is not null and not exists (
    select 1
    from public.admissions_requirements requirement
    where requirement.id = new.requirement_id
      and requirement.tenant_id = new.tenant_id
      and requirement.admission_period_id = new.admission_period_id
  ) then
    raise exception 'PUBLIC_ADMISSIONS_ANSWER_REQUIREMENT_PERIOD_MISMATCH';
  end if;

  return new;
end;
$$;

drop trigger if exists public_admissions_prospect_period_tenant_guard
on public.prospects;
create trigger public_admissions_prospect_period_tenant_guard
before insert or update of tenant_id, admission_period_id on public.prospects
for each row execute function public.validate_public_admissions_prospect_period_tenant();

drop trigger if exists public_admissions_answer_period_tenant_guard
on public.admissions_application_answers;
create trigger public_admissions_answer_period_tenant_guard
before insert or update of tenant_id, prospect_id, requirement_id, admission_period_id
on public.admissions_application_answers
for each row execute function public.validate_public_admissions_answer_period_tenant();

-- Backfill period lineage from metadata when Story 9.1/9.2 preview paths or
-- newer submissions already stored the period ID in source_metadata.
with public_admissions_metadata_periods as (
  select
    p.id as prospect_id,
    p.tenant_id,
    case
      when p.source_metadata->>'admission_period_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (p.source_metadata->>'admission_period_id')::uuid
      else null
    end as admission_period_id
  from public.prospects p
  where p.admission_period_id is null
    and p.source_metadata->>'route' = '/api/public-admissions'
)
update public.prospects p
set admission_period_id = metadata_period.admission_period_id
from public_admissions_metadata_periods metadata_period
where p.id = metadata_period.prospect_id
  and metadata_period.admission_period_id is not null
  and exists (
    select 1
    from public.admission_periods ap
    where ap.id = metadata_period.admission_period_id
      and ap.tenant_id = p.tenant_id
  );

-- Backfill remaining legacy public admissions prospects to the deterministic
-- current/backfill period created by Story 9.1.
update public.prospects p
set admission_period_id = ap.id
from public.admission_periods ap
where p.admission_period_id is null
  and p.source_metadata->>'route' = '/api/public-admissions'
  and ap.tenant_id = p.tenant_id
  and ap.slug = 'current-admissions';

-- Persist the backfilled lineage into source_metadata too, without changing
-- the legacy route marker that downstream Sprint 8 screens still use.
update public.prospects p
set source_metadata = jsonb_set(
    jsonb_set(
      coalesce(p.source_metadata, '{}'::jsonb),
      '{admission_period_id}',
      to_jsonb(p.admission_period_id::text),
      true
    ),
    '{admission_period_slug}',
    to_jsonb(ap.slug),
    true
  )
from public.admission_periods ap
where p.source_metadata->>'route' = '/api/public-admissions'
  and p.admission_period_id = ap.id
  and p.tenant_id = ap.tenant_id;

update public.admissions_application_answers aa
set admission_period_id = p.admission_period_id
from public.prospects p
where aa.admission_period_id is null
  and aa.prospect_id = p.id
  and aa.tenant_id = p.tenant_id
  and p.admission_period_id is not null;

revoke execute on function public.validate_public_admissions_prospect_period_tenant()
from public, anon, authenticated;
revoke execute on function public.validate_public_admissions_answer_period_tenant()
from public, anon, authenticated;
