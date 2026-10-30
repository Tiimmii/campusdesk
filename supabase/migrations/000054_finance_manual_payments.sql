-- S10-3 (Epic 6, Story 6.3): Record manual payments.
--
-- Creates the `payments` table this codebase has been forward-designing for
-- since Story 6.1 (payment_categories, "consumed by Story 6.3") and Story
-- 6.2 (list_student_fee_balances' amount_paid hardcoded to 0 pending this
-- story). Makes Story 6.2's balances genuinely real.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.payments.record', 'finance', 'payments', 'record', 'Record manual payments against a tenant student.', 'sensitive'),
    ('finance.payments.read', 'finance', 'payments', 'read', 'Read tenant payment records.', 'standard')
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
    ('school_administrator', 'finance.payments.record', true),
    ('school_administrator', 'finance.payments.read', true),
    ('accountant', 'finance.payments.record', true),
    ('accountant', 'finance.payments.read', true)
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
-- payments
--
-- Recorded against a Student directly (not a specific fee_structures row) -
-- neither this story's ACs nor Story 6.1's fee-structure fields mention
-- "which fee structure", and Story 6.2's balance model sums amount_due
-- across ALL of a student's applicable fee structures into one running
-- total, not a per-fee-structure ledger. amount_paid is therefore
-- sum(payments.amount) per student.
--
-- Required before the composite FK to payment_categories below: Story 6.1
-- only created the equivalent unique index for fee_categories (only
-- fee_structures needed one then), not for payment_categories. Must appear
-- before `create table public.payments` - this exact ordering mistake
-- (index created after the table whose FK needed it) already happened once
-- this sprint (Story 10.1) and was only caught by a live db push.
-- ---------------------------------------------------------------------------

create unique index if not exists uidx_payment_categories_tenant_id
  on public.payment_categories (tenant_id, id);

-- uidx_students_tenant_id already exists (000041_admissions_prospect_conversion.sql,
-- for prospect conversion) - reused here, not recreated.

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  student_id uuid not null,
  payment_category_id uuid not null,
  amount numeric not null check (amount > 0),
  payment_date date not null check (payment_date <= current_date),
  reference text check (reference is null or char_length(reference) <= 200),
  note text check (note is null or char_length(note) <= 2000),
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payments_tenant_student_fk
    foreign key (tenant_id, student_id)
    references public.students(tenant_id, id) on delete restrict,
  constraint payments_tenant_category_fk
    foreign key (tenant_id, payment_category_id)
    references public.payment_categories(tenant_id, id) on delete restrict,
  constraint payments_tenant_idempotency_key unique (tenant_id, idempotency_key)
);

create index idx_payments_tenant_student on public.payments (tenant_id, student_id);
create index idx_payments_tenant_category on public.payments (tenant_id, payment_category_id);
create trigger payments_set_updated_at
before update on public.payments
for each row execute function public.set_updated_at();

alter table public.payments enable row level security;
create policy payments_select_permitted
on public.payments for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'finance')
  and public.has_tenant_permission(tenant_id, 'finance.payments.read')
);
revoke all on public.payments from public, anon, authenticated;
grant select on public.payments to authenticated;

-- ---------------------------------------------------------------------------
-- record_payment
--
-- security definer, gated on resolve_finance_actor like every other Finance
-- write path. Idempotency-key-first: a resubmission with the same key and
-- the same payload (client retry after a network failure/ambiguous outcome,
-- AC2) returns the existing payment's id as a safe no-op rather than
-- creating a duplicate or raising an error. A key reused with a *different*
-- payload (a stale key resubmitted after the form was edited) raises
-- FINANCE_PAYMENT_IDEMPOTENCY_KEY_REUSED instead of silently returning the
-- old row's id, which would otherwise discard the edit. A genuine
-- concurrent double-submit (two transactions both passing the "no existing
-- row" check before either commits) is caught via the unique_violation
-- exception handler below, mirroring delete_fee_category's
-- foreign_key_violation handler (000051) - the same "concurrent-write race
-- -> friendly re-check" shape, applied to a different constraint.
-- ---------------------------------------------------------------------------

create or replace function public.record_payment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_idempotency_key uuid,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing_id uuid;
  v_existing_student_id uuid;
  v_existing_payment_category_id uuid;
  v_existing_amount numeric;
  v_existing_payment_date date;
  v_student_id uuid := nullif(p_payload->>'student_id', '')::uuid;
  v_payment_category_id uuid := nullif(p_payload->>'payment_category_id', '')::uuid;
  v_amount numeric := nullif(p_payload->>'amount', '')::numeric;
  v_payment_date date := nullif(p_payload->>'payment_date', '')::date;
  v_reference text := nullif(trim(p_payload->>'reference'), '');
  v_note text := nullif(trim(p_payload->>'note'), '');
  v_id uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.record');

  select payments.id, payments.student_id, payments.payment_category_id, payments.amount, payments.payment_date
    into v_existing_id, v_existing_student_id, v_existing_payment_category_id, v_existing_amount, v_existing_payment_date
  from public.payments
  where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key;

  if v_existing_id is not null then
    -- The same idempotency key can only be safely replayed if the payload
    -- still matches what was actually stored - otherwise this is a form
    -- resubmitted with edited values reusing a stale key (e.g. after a
    -- PAYMENT_OUTCOME_UNKNOWN retry where the original insert did succeed),
    -- and silently returning the old row's id would discard the edit.
    if v_existing_student_id is distinct from v_student_id
      or v_existing_payment_category_id is distinct from v_payment_category_id
      or v_existing_amount is distinct from v_amount
      or v_existing_payment_date is distinct from v_payment_date
    then
      raise exception 'FINANCE_PAYMENT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return query select v_existing_id;
    return;
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'FINANCE_PAYMENT_INVALID_AMOUNT';
  end if;
  if v_student_id is null or not exists (
    select 1 from public.students s
    where s.id = v_student_id and s.tenant_id = p_tenant_id and s.deleted_at is null
  ) then
    raise exception 'FINANCE_PAYMENT_INVALID_STUDENT';
  end if;
  if v_payment_category_id is null or not exists (
    select 1 from public.payment_categories pc
    where pc.id = v_payment_category_id and pc.tenant_id = p_tenant_id and pc.status = 'active'
  ) then
    raise exception 'FINANCE_PAYMENT_INVALID_CATEGORY';
  end if;
  if v_payment_date is null or v_payment_date > current_date then
    raise exception 'FINANCE_PAYMENT_INVALID_DATE';
  end if;

  begin
    insert into public.payments (
      tenant_id, student_id, payment_category_id, amount, payment_date, reference, note, idempotency_key
    ) values (
      p_tenant_id, v_student_id, v_payment_category_id, v_amount, v_payment_date, v_reference, v_note, p_idempotency_key
    ) returning payments.id into v_id;
  exception
    when unique_violation then
      -- Genuine concurrent double-submit with the same idempotency key: the
      -- other transaction's insert won the race. Return its id rather than
      -- raising - this is still a safe no-op from the caller's perspective.
      select payments.id into v_id
      from public.payments
      where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key;
      return query select v_id;
      return;
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.payment.recorded', 'payment', v_id, 'success', 'server_action',
    jsonb_build_object(
      'student_id', v_student_id,
      'payment_category_id', v_payment_category_id,
      'amount', v_amount,
      'payment_date', v_payment_date,
      'reference', v_reference,
      'note', v_note
    ),
    jsonb_build_object('description', 'Payment was recorded through the finance RPC.')
  );

  return query select v_id;
end;
$$;

revoke all on function public.record_payment(uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_payment(uuid, text, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- list_student_fee_balances: real amount_paid
--
-- Reproduces 000053_finance_student_balances_forward_fix.sql's definition
-- exactly (same signature, same return type, same logic) except the base
-- CTE's amount_paid line, which now sums this tenant's payments for each
-- student instead of a literal 0. 000052/000053 are never edited again -
-- see Story 10.2's Debug Log for why (a live production bug from editing an
-- already-applied migration in place).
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
        -- A payment recorded against a student with no assigned fee
        -- structure (amount_due = 0) but amount_paid > 0 must not read as
        -- 'no_fees' next to a negative balance_due - it falls through to
        -- the paid branch below instead (amount_paid >= amount_due holds
        -- whenever amount_due = 0 and amount_paid > 0), reading as a credit.
        when base.amount_due = 0 and base.amount_paid = 0 then 'no_fees'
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

comment on function public.list_student_fee_balances is 'Per-student fee balance report (amount due, amount paid, balance due/status), paginated. amount_paid now sums real payments (Story 6.3).';

comment on table public.payments is 'Tenant-owned manual payment records against students, Paystack-ready in data shape.';
