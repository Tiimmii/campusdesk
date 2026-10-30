-- S10-2 (Epic 6, Story 6.2): Calculate student balances.
--
-- Consumes Story 6.1's fee_categories/fee_structures configuration to build
-- the first real Finance report: per-student amount owed, derived from
-- fee_structures alone (no `payments` table exists yet - that is Story 6.3's
-- own scope/ownership). `amount_paid` is a literal 0 for every student today;
-- `balance_status` is nonetheless computed as a genuine paid/partial/unpaid/
-- no_fees state machine so Story 6.3 only has to change where amount_paid
-- comes from, not redesign the calculation. See the story file's Resolved
-- Decision 1.

-- ---------------------------------------------------------------------------
-- resolve_finance_actor: add an optional permission-code parameter
--
-- Story 6.1's own Task 1 anticipated this need. CREATE OR REPLACE FUNCTION
-- may add new trailing parameters as long as they have defaults - this
-- updates the function in place (same OID), so ownership/permissions (the
-- `revoke all` already applied below in Story 6.1's original migration)
-- carry over automatically and all 12 existing two-argument call sites keep
-- working unchanged. No new revoke/grant statement is needed for this
-- function.
-- ---------------------------------------------------------------------------

create or replace function public.resolve_finance_actor(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_permission_code text default 'finance.fees.manage'
)
returns table (
  actor_profile_id uuid,
  actor_auth_user_id uuid,
  membership_id uuid,
  module_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership_id uuid;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'FINANCE_PROFILE_REQUIRED';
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
    raise exception 'FINANCE_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'FINANCE_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'FINANCE_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'FINANCE_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, p_permission_code) then
    raise exception 'FINANCE_FORBIDDEN';
  end if;

  select m.id
  into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'finance'
    and mo.is_active = true;

  if v_module_id is null then
    raise exception 'FINANCE_AUDIT_MODULE_NOT_FOUND';
  end if;

  return query select v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.balances.read', 'finance', 'balances', 'read', 'Read tenant student fee balances.', 'standard')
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
    ('school_administrator', 'finance.balances.read', true),
    ('accountant', 'finance.balances.read', true)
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
-- list_student_fee_balances
--
-- security definer, not a security_invoker view: students_select_permitted
-- (000018) requires has_active_tenant_module(tenant_id, 'records') AND
-- records.student.read AND has_student_scope - none of which Accountants
-- hold today, and gating a Finance report on the Records module being
-- active would be a real cross-module coupling bug. This mirrors
-- fee_structure_affected_student_count's exact precedent (Story 6.1) for
-- reading `students` without requiring Records permissions, gated on
-- resolve_finance_actor like every other read/write path in this domain.
--
-- Pagination/search/filtering happen inside this function (count(*) over()
-- for total_count), not via PostgREST query-builder chaining, since this is
-- an RPC rather than a plain queryable table/view.
-- ---------------------------------------------------------------------------

create or replace function public.list_student_fee_balances(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_search text default null,
  p_status text default 'all',
  p_academic_level_id uuid default null,
  p_department_id uuid default null,
  p_balance_status text default 'all',
  p_page integer default 1,
  p_page_size integer default 20
)
returns table (
  student_id uuid,
  admission_number text,
  first_name text,
  last_name text,
  academic_level_id uuid,
  academic_level_name text,
  department_id uuid,
  department_name text,
  status text,
  amount_due numeric,
  amount_paid numeric,
  balance_due numeric,
  balance_status text,
  total_count bigint
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_search text;
  v_page integer := least(greatest(coalesce(p_page, 1), 1), 1000000);
  v_page_size integer := least(greatest(coalesce(p_page_size, 20), 1), 100);
  v_offset integer;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.balances.read');

  -- Mirror the client-side sanitizeSearchTerm behavior (strip LIKE-special
  -- characters, collapse whitespace) at the SQL layer too, since this RPC
  -- does its own filtering instead of delegating to PostgREST's .ilike().
  v_search := nullif(
    trim(regexp_replace(regexp_replace(coalesce(p_search, ''), '[%_,()]', ' ', 'g'), '\s+', ' ', 'g')),
    ''
  );
  v_offset := (v_page - 1) * v_page_size;

  return query
  with base as (
    select
      s.id as student_id,
      s.admission_number,
      s.first_name,
      s.last_name,
      s.academic_level_id,
      al.name as academic_level_name,
      s.department_id,
      d.name as department_name,
      s.status,
      coalesce(fs.amount_due, 0::numeric) as amount_due,
      -- Story 6.3 owns the `payments` table; until it exists this is the
      -- only line that needs to change to make paid/partial reachable (see
      -- Resolved Decision 1 in the story file).
      0::numeric as amount_paid
    from public.students s
    left join public.academic_levels al on al.id = s.academic_level_id
    left join public.departments d on d.id = s.department_id
    left join lateral (
      select sum(f.amount) as amount_due
      from public.fee_structures f
      where f.tenant_id = p_tenant_id
        and f.status = 'active'
        and (f.academic_level_id is null or f.academic_level_id = s.academic_level_id)
        and (f.department_id is null or f.department_id = s.department_id)
    ) fs on true
    where s.tenant_id = p_tenant_id
      and s.deleted_at is null
      and (p_status = 'all' or s.status = p_status)
      and (p_academic_level_id is null or s.academic_level_id = p_academic_level_id)
      and (p_department_id is null or s.department_id = p_department_id)
      and (
        v_search is null
        or s.first_name ilike '%' || v_search || '%'
        or s.last_name ilike '%' || v_search || '%'
        or s.admission_number ilike '%' || v_search || '%'
      )
  ),
  scored as (
    select
      base.*,
      (base.amount_due - base.amount_paid) as balance_due,
      case
        when base.amount_due = 0 then 'no_fees'
        when base.amount_paid >= base.amount_due then 'paid'
        when base.amount_paid > 0 then 'partial'
        else 'unpaid'
      end as balance_status
    from base
  )
  select
    scored.student_id,
    scored.admission_number,
    scored.first_name,
    scored.last_name,
    scored.academic_level_id,
    scored.academic_level_name,
    scored.department_id,
    scored.department_name,
    scored.status,
    scored.amount_due,
    scored.amount_paid,
    scored.balance_due,
    scored.balance_status,
    count(*) over() as total_count
  from scored
  where p_balance_status = 'all' or scored.balance_status = p_balance_status
  order by scored.last_name, scored.first_name
  limit v_page_size
  offset v_offset;
end;
$$;

revoke all on function public.list_student_fee_balances(uuid, text, text, text, uuid, uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.list_student_fee_balances(uuid, text, text, text, uuid, uuid, text, integer, integer) to authenticated;

comment on function public.list_student_fee_balances is 'Per-student fee balance report (amount due, amount paid, balance due/status), paginated. amount_paid is a stub literal 0 until Story 6.3 adds the payments table.';
