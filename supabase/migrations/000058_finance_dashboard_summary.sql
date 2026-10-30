-- S10-5 (Epic 6, Story 6.5): Build finance summaries and visibility.
--
-- Extracts the per-student balance computation that has lived inline in
-- list_student_fee_balances since 000052 into a shared helper,
-- finance_student_balances_base, so this story's new dashboard summary RPC
-- and the existing balances table RPC can never independently drift on
-- what "amount due"/"amount paid"/"balance status" mean for a student.
-- list_student_fee_balances's own signature and return shape are
-- unchanged - this is a body-only refactor, verified against 000054 (the
-- current authoritative definition; 000052/000053 are superseded in place
-- and immutable, per this sprint's repeatedly-relearned migration
-- discipline).

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.reports.read', 'finance', 'reports', 'read', 'View finance summary dashboards and reports.', 'standard')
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
    ('school_administrator', 'finance.reports.read', true),
    ('accountant', 'finance.reports.read', true)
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
-- finance_student_balances_base
--
-- Internal helper only - never called directly via client RPC, matching
-- resolve_finance_actor's own access pattern. Extracted verbatim from
-- 000054's list_student_fee_balances base/scored CTEs (including the
-- no_fees/paid CASE ordering fix from that same migration's code review -
-- do not regress that fix while extracting).
-- ---------------------------------------------------------------------------

create or replace function public.finance_student_balances_base(p_tenant_id uuid)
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
  balance_status text
)
language sql
security definer
set search_path = public
stable
as $$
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
      coalesce(
        (select sum(p.amount) from public.payments p where p.tenant_id = p_tenant_id and p.student_id = s.id),
        0::numeric
      ) as amount_paid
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
  )
  select
    base.*,
    (base.amount_due - base.amount_paid) as balance_due,
    case
      when base.amount_due = 0 and base.amount_paid = 0 then 'no_fees'
      when base.amount_paid >= base.amount_due then 'paid'
      when base.amount_paid > 0 then 'partial'
      else 'unpaid'
    end as balance_status
  from base;
$$;

revoke all on function public.finance_student_balances_base(uuid) from public, anon, authenticated;

comment on function public.finance_student_balances_base is 'Internal helper: per-student amount_due/amount_paid/balance_due/balance_status for a tenant. Shared by list_student_fee_balances and get_finance_dashboard_summary so their numbers can never independently drift (Story 6.5). Not callable directly - security definer, no grant to authenticated.';

-- ---------------------------------------------------------------------------
-- list_student_fee_balances: rewritten to use the shared base helper
--
-- Signature and return shape are byte-for-byte unchanged from 000054 - only
-- the body changed, from inlining the base/scored CTEs to selecting from
-- finance_student_balances_base and applying the same filters/pagination
-- on top.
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

  v_search := nullif(
    trim(regexp_replace(regexp_replace(coalesce(p_search, ''), '[%_,()]', ' ', 'g'), '\s+', ' ', 'g')),
    ''
  );
  v_offset := (v_page - 1) * v_page_size;

  return query
  select
    b.student_id,
    b.admission_number,
    b.first_name,
    b.last_name,
    b.academic_level_id,
    b.academic_level_name,
    b.department_id,
    b.department_name,
    b.status,
    b.amount_due,
    b.amount_paid,
    b.balance_due,
    b.balance_status,
    count(*) over() as total_count
  from public.finance_student_balances_base(p_tenant_id) b
  where (p_status = 'all' or b.status = p_status)
    and (p_academic_level_id is null or b.academic_level_id = p_academic_level_id)
    and (p_department_id is null or b.department_id = p_department_id)
    and (
      v_search is null
      or b.first_name ilike '%' || v_search || '%'
      or b.last_name ilike '%' || v_search || '%'
      or b.admission_number ilike '%' || v_search || '%'
    )
    and (p_balance_status = 'all' or b.balance_status = p_balance_status)
  order by b.last_name, b.first_name
  limit v_page_size
  offset v_offset;
end;
$$;

comment on function public.list_student_fee_balances is 'Per-student fee balance report (amount due, amount paid, balance due/status), paginated. Body rewritten to use finance_student_balances_base (Story 6.5) - signature/return shape unchanged.';

-- ---------------------------------------------------------------------------
-- get_finance_dashboard_summary
--
-- One RPC, one audit event per dashboard view (Resolved Decision 5/AC3) -
-- computes all three summary shapes (balance-status breakdown, per-category
-- totals, per-academic-level breakdown) in a single call and returns them
-- as a single jsonb payload, rather than three separate RPCs each auditing
-- separately.
-- ---------------------------------------------------------------------------

create or replace function public.get_finance_dashboard_summary(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_balance_summary jsonb;
  v_category_summary jsonb;
  v_academic_level_summary jsonb;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.reports.read');

  select coalesce(jsonb_agg(jsonb_build_object(
    'balanceStatus', t.balance_status,
    'studentCount', t.student_count,
    'totalAmountDue', t.total_amount_due,
    'totalAmountPaid', t.total_amount_paid,
    'totalBalanceDue', t.total_balance_due
  )), '[]'::jsonb)
  into v_balance_summary
  from (
    select
      b.balance_status,
      count(*) as student_count,
      coalesce(sum(b.amount_due), 0) as total_amount_due,
      coalesce(sum(b.amount_paid), 0) as total_amount_paid,
      coalesce(sum(b.balance_due), 0) as total_balance_due
    from public.finance_student_balances_base(p_tenant_id) b
    group by b.balance_status
  ) t;

  -- left join, not filtered to status = 'active': an archived category with
  -- historical payments must not vanish from the dashboard (Resolved
  -- Decision 8).
  select coalesce(jsonb_agg(jsonb_build_object(
    'paymentCategoryId', t.payment_category_id,
    'paymentCategoryName', t.payment_category_name,
    'totalAmount', t.total_amount,
    'paymentCount', t.payment_count
  )), '[]'::jsonb)
  into v_category_summary
  from (
    select
      pc.id as payment_category_id,
      pc.name as payment_category_name,
      coalesce(sum(p.amount), 0) as total_amount,
      count(p.id) as payment_count
    from public.payment_categories pc
    left join public.payments p on p.payment_category_id = pc.id and p.tenant_id = p_tenant_id
    where pc.tenant_id = p_tenant_id
    group by pc.id, pc.name
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'academicLevelId', t.academic_level_id,
    'academicLevelName', t.academic_level_name,
    'studentCount', t.student_count,
    'totalAmountDue', t.total_amount_due,
    'totalAmountPaid', t.total_amount_paid
  )), '[]'::jsonb)
  into v_academic_level_summary
  from (
    select
      b.academic_level_id,
      b.academic_level_name,
      count(*) as student_count,
      coalesce(sum(b.amount_due), 0) as total_amount_due,
      coalesce(sum(b.amount_paid), 0) as total_amount_paid
    from public.finance_student_balances_base(p_tenant_id) b
    group by b.academic_level_id, b.academic_level_name
  ) t;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.report.viewed', 'finance_dashboard', null, 'success', 'server_action',
    '{}'::jsonb,
    jsonb_build_object('description', 'Finance dashboard summary was viewed.')
  );

  return jsonb_build_object(
    'balanceSummary', v_balance_summary,
    'categorySummary', v_category_summary,
    'academicLevelSummary', v_academic_level_summary
  );
end;
$$;

revoke all on function public.get_finance_dashboard_summary(uuid, text) from public, anon, authenticated;
grant execute on function public.get_finance_dashboard_summary(uuid, text) to authenticated;

comment on function public.get_finance_dashboard_summary is 'Returns balance-status, per-category, and per-academic-level finance summaries as one jsonb payload for the dashboard. Audits exactly once per call (Story 6.5, AC3).';
