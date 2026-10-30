-- S8 quick-dev: bulk decision updates for the authenticated admissions review
-- queue. This deliberately wraps the existing audited prospect update RPC so
-- selected rows update atomically in one PostgreSQL transaction.

create or replace function public.bulk_update_admissions_application_decisions(
  p_tenant_id uuid,
  p_tenant_slug text,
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
  v_expected_count integer;
begin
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

  if p_status not in ('inquiry', 'applied', 'under_review', 'accepted', 'waitlisted', 'rejected') then
    raise exception 'ADMISSIONS_BULK_DECISION_INVALID_PAYLOAD';
  end if;

  if p_eligibility_status not in ('pending', 'eligible', 'ineligible') then
    raise exception 'ADMISSIONS_BULK_DECISION_INVALID_PAYLOAD';
  end if;

  select count(*)::integer
  into v_expected_count
  from public.prospects p
  where p.tenant_id = p_tenant_id
    and p.id = any(v_ids)
    and p.deleted_at is null
    and p.status not in ('archived', 'converted')
    and p.source_metadata->>'route' = '/api/public-admissions';

  if v_expected_count <> array_length(v_ids, 1) then
    raise exception 'ADMISSIONS_BULK_DECISION_INVALID_SELECTION';
  end if;

  foreach v_id in array v_ids loop
    select *
    into v_existing
    from public.prospects
    where tenant_id = p_tenant_id
      and id = v_id
      and deleted_at is null;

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

revoke execute on function public.bulk_update_admissions_application_decisions(uuid, text, uuid[], text, text) from public, anon;
grant execute on function public.bulk_update_admissions_application_decisions(uuid, text, uuid[], text, text) to authenticated;
