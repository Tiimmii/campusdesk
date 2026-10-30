-- S9-3 review patch: harden already-applied period lineage databases.
-- 000045 is corrected for clean resets; this forward migration updates
-- databases that already applied the first 000045 version during review.

do $$
declare
  v_constraint_name text;
begin
  select constraint_name
  into v_constraint_name
  from information_schema.table_constraints
  where table_schema = 'public'
    and table_name = 'admissions_application_answers'
    and constraint_type = 'FOREIGN KEY'
    and constraint_name in (
      select tc.constraint_name
      from information_schema.table_constraints tc
      join information_schema.key_column_usage kcu
        on kcu.constraint_schema = tc.constraint_schema
       and kcu.constraint_name = tc.constraint_name
      join information_schema.constraint_column_usage ccu
        on ccu.constraint_schema = tc.constraint_schema
       and ccu.constraint_name = tc.constraint_name
      where tc.table_schema = 'public'
        and tc.table_name = 'admissions_application_answers'
        and kcu.column_name = 'admission_period_id'
        and ccu.table_schema = 'public'
        and ccu.table_name = 'admission_periods'
        and ccu.column_name = 'id'
    )
  limit 1;

  if v_constraint_name is not null then
    execute format(
      'alter table public.admissions_application_answers drop constraint %I',
      v_constraint_name
    );
  end if;
end $$;

alter table public.admissions_application_answers
  add constraint admissions_application_answers_admission_period_id_fkey
  foreign key (admission_period_id)
  references public.admission_periods(id)
  on delete set null;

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

drop trigger if exists public_admissions_answer_period_tenant_guard
on public.admissions_application_answers;
create trigger public_admissions_answer_period_tenant_guard
before insert or update of tenant_id, prospect_id, requirement_id, admission_period_id
on public.admissions_application_answers
for each row execute function public.validate_public_admissions_answer_period_tenant();

revoke execute on function public.validate_public_admissions_answer_period_tenant()
from public, anon, authenticated;
