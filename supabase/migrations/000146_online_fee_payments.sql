-- S15-3 (Epic 11, Story 11.3): Pay a fee online.
--
-- Extends `payments` (000054/000056) with online-payment identity columns
-- rather than routing Paystack payments through `payment_categories`
-- (confirmed with the user directly during this story's creation -
-- payment_categories stays a pure MANUAL payment-method catalog). Adds a
-- new `online_payment_transactions` table to track a checkout intent from
-- initiation through webhook confirmation - kept separate from `payments`
-- so an abandoned/in-progress checkout never counts toward amount_paid.
--
-- Two forward-fixes discovered by actually reading the code this migration
-- touches (000054/000056/000058, all already pushed - see this sprint's
-- migration-immutability convention, `create or replace` here, not edits):
--   1. correct_payment's insert copies payment_category_id from the
--      original row but never sets source/provider - left alone, a
--      correction against an online payment would violate the new shape
--      constraint below and correct_payment would fail outright.
--   2. get_payment_receipt_detail INNER JOINs payment_categories - an
--      online payment (payment_category_id null) would silently return
--      zero rows, 404-ing every online payment's receipt page.
--   3. get_finance_dashboard_summary's categorySummary starts FROM
--      payment_categories and left-joins payments onto it - an online
--      payment's payment_category_id is null and can never match any
--      pc.id, so online payments were being silently excluded from the
--      dashboard's by-category revenue breakdown entirely.
--   4. get_own_student_fee_summary (000109/000110) never returned the
--      caller's own student_id - harmless for its original self-service
--      "just show me my balance" purpose, but this story's PayOnlineControl
--      needs a concrete student_id to pass to initiate_online_payment, and
--      no other self-service query exposes it. Additive column, safe for
--      every existing destructure-by-name caller.
-- All four are fixed below as part of this same migration.

-- ---------------------------------------------------------------------------
-- payments: online-payment identity columns
-- ---------------------------------------------------------------------------

alter table public.payments
  alter column payment_category_id drop not null,
  add column source text not null default 'manual' check (source in ('manual', 'online')),
  add column provider text check (provider is null or provider = 'paystack'),
  add column provider_reference text,
  add column commission_amount numeric not null default 0 check (commission_amount >= 0),
  add column service_fee_amount numeric not null default 0 check (service_fee_amount >= 0);

-- Correction rows are exempted (corrects_payment_id is not null) - see
-- header note #1 above and the correct_payment forward-fix below, which
-- together make a correction's own source/provider honestly reflect what
-- it's correcting rather than silently defaulting to 'manual'.
alter table public.payments add constraint payments_source_shape_check check (
  corrects_payment_id is not null
  or (source = 'manual' and payment_category_id is not null and provider is null)
  or (source = 'online' and payment_category_id is null and provider is not null)
);

create unique index uidx_payments_tenant_provider_reference
  on public.payments (tenant_id, provider_reference)
  where provider_reference is not null;

comment on table public.payments is 'Tenant-owned payment records against students - manual (payment_category_id, Story 6.3) or online via Paystack (source/provider/provider_reference/commission_amount/service_fee_amount, Story 11.3). One row per settled payment; corrections are additive rows referencing the original via corrects_payment_id (Story 6.4).';

-- ---------------------------------------------------------------------------
-- correct_payment forward-fix (header note #1)
-- ---------------------------------------------------------------------------

create or replace function public.correct_payment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_idempotency_key uuid,
  p_payment_id uuid,
  p_adjustment_amount numeric,
  p_reason text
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
  v_existing_payment_id uuid;
  v_existing_amount numeric;
  v_existing_note text;
  v_original public.payments%rowtype;
  v_reason text := nullif(trim(p_reason), '');
  v_receipt_number bigint;
  v_id uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.correct');

  select payments.id, payments.corrects_payment_id, payments.amount, payments.note
    into v_existing_id, v_existing_payment_id, v_existing_amount, v_existing_note
  from public.payments
  where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key;

  if v_existing_id is not null then
    if v_existing_payment_id is distinct from p_payment_id
      or v_existing_amount is distinct from p_adjustment_amount
      or v_existing_note is distinct from v_reason
    then
      raise exception 'FINANCE_PAYMENT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return query select v_existing_id;
    return;
  end if;

  select * into v_original
  from public.payments
  where payments.id = p_payment_id and payments.tenant_id = p_tenant_id;

  if v_original.id is null then
    raise exception 'FINANCE_PAYMENT_NOT_FOUND';
  end if;
  if v_original.corrects_payment_id is not null then
    raise exception 'FINANCE_PAYMENT_CANNOT_CORRECT_A_CORRECTION';
  end if;
  if p_adjustment_amount is null or p_adjustment_amount = 0 then
    raise exception 'FINANCE_PAYMENT_CORRECTION_INVALID_AMOUNT';
  end if;
  if v_reason is null then
    raise exception 'FINANCE_PAYMENT_CORRECTION_REASON_REQUIRED';
  end if;

  v_receipt_number := coalesce((select max(p.receipt_number) from public.payments p where p.tenant_id = p_tenant_id), 0) + 1;

  begin
    insert into public.payments (
      tenant_id, student_id, payment_category_id, amount, payment_date, reference, note, idempotency_key, receipt_number, corrects_payment_id,
      source, provider
    ) values (
      p_tenant_id, v_original.student_id, v_original.payment_category_id, p_adjustment_amount, current_date, null, v_reason, p_idempotency_key, v_receipt_number, p_payment_id,
      v_original.source, v_original.provider
    ) returning payments.id into v_id;
  exception
    when unique_violation then
      if exists (
        select 1 from public.payments
        where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key
      ) then
        select payments.id into v_id
        from public.payments
        where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key;
        return query select v_id;
        return;
      end if;
      raise;
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.payment.corrected', 'payment', v_id, 'success', 'server_action',
    jsonb_build_object(
      'corrects_payment_id', p_payment_id,
      'adjustment_amount', p_adjustment_amount,
      'reason', v_reason,
      'receipt_number', v_receipt_number
    ),
    jsonb_build_object('description', 'Payment correction was recorded through the finance RPC.')
  );

  return query select v_id;
end;
$$;

revoke all on function public.correct_payment(uuid, text, uuid, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.correct_payment(uuid, text, uuid, uuid, numeric, text) to authenticated;

comment on function public.correct_payment is 'Records an additive, audited correction against an existing payment (Story 6.4) - never mutates or deletes the original row. Now also carries the original''s source/provider forward (Story 11.3), so a correction against an online payment reads honestly instead of defaulting to manual.';

-- ---------------------------------------------------------------------------
-- get_payment_receipt_detail forward-fix (header note #2)
-- ---------------------------------------------------------------------------

create or replace function public.get_payment_receipt_detail(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_payment_id uuid
)
returns table (
  id uuid,
  amount numeric,
  payment_date date,
  reference text,
  note text,
  receipt_number bigint,
  student_first_name text,
  student_last_name text,
  student_admission_number text,
  payment_category_name text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.read');

  return query
  select
    p.id,
    p.amount,
    p.payment_date,
    p.reference,
    p.note,
    p.receipt_number,
    s.first_name,
    s.last_name,
    s.admission_number,
    coalesce(pc.name, case when p.source = 'online' then 'Online Payment (Paystack)' else null end)
  from public.payments p
  join public.students s on s.id = p.student_id and s.tenant_id = p.tenant_id
  left join public.payment_categories pc on pc.id = p.payment_category_id and pc.tenant_id = p.tenant_id
  where p.id = p_payment_id
    and p.tenant_id = p_tenant_id
    and p.corrects_payment_id is null;
end;
$$;

revoke all on function public.get_payment_receipt_detail(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.get_payment_receipt_detail(uuid, text, uuid) to authenticated;

comment on function public.get_payment_receipt_detail is 'Reads a single original payment plus student/category context for the receipt page, bypassing students/payment_categories RLS via security definer (Story 6.4 code-review fix). payment_categories join is now LEFT (Story 11.3): an online payment has no payment_category_id and would otherwise vanish from its own receipt page.';

-- ---------------------------------------------------------------------------
-- get_finance_dashboard_summary forward-fix (header note #3)
--
-- Reproduces 000058's definition exactly except categorySummary, which now
-- unions a synthetic "Online Payment (Paystack)" aggregate row alongside
-- the real payment_categories rows - online payments can never match a
-- payment_categories.id (payment_category_id is null for them), so the
-- original left-join-from-categories query silently excluded their amounts
-- from this breakdown entirely. Gated on the tenant's subaccount being
-- verified, matching Task 5's identical visibility rule for the settings
-- page's own virtual row - don't imply online payment is live before it is.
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
  v_department_summary jsonb;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.balances.read');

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

    union all

    -- Code review fix: the verification-status gate must be a HAVING
    -- clause, not a WHERE clause. This is an aggregate with no GROUP BY -
    -- it always collapses to exactly one row regardless of the WHERE
    -- filter (COALESCE/COUNT simply produce 0/0 for zero matching input
    -- rows), so a WHERE-based gate never actually hid this row when
    -- unverified, and - worse - would have zeroed out real historical
    -- online revenue for a tenant if its subaccount were ever
    -- un-verified after payments already existed, since WHERE also
    -- controls which `p` rows get summed. HAVING filters the resulting
    -- single aggregate row itself without touching which rows feed the
    -- sum, so verified tenants still see their real total and
    -- unverified tenants correctly get zero rows from this branch.
    select
      null::uuid as payment_category_id,
      'Online Payment (Paystack)' as payment_category_name,
      coalesce(sum(p.amount), 0) as total_amount,
      count(p.id) as payment_count
    from public.payments p
    where p.tenant_id = p_tenant_id
      and p.source = 'online'
    having exists (
      select 1 from public.payment_subaccounts ps
      where ps.tenant_id = p_tenant_id and ps.verification_status = 'verified'
    )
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

  select coalesce(jsonb_agg(jsonb_build_object(
    'departmentId', t.department_id,
    'departmentName', t.department_name,
    'studentCount', t.student_count,
    'totalAmountDue', t.total_amount_due,
    'totalAmountPaid', t.total_amount_paid
  )), '[]'::jsonb)
  into v_department_summary
  from (
    select
      b.department_id,
      b.department_name,
      count(*) as student_count,
      coalesce(sum(b.amount_due), 0) as total_amount_due,
      coalesce(sum(b.amount_paid), 0) as total_amount_paid
    from public.finance_student_balances_base(p_tenant_id) b
    group by b.department_id, b.department_name
  ) t;

  return jsonb_build_object(
    'balanceSummary', v_balance_summary,
    'categorySummary', v_category_summary,
    'academicLevelSummary', v_academic_level_summary,
    'departmentSummary', v_department_summary
  );
end;
$$;

revoke all on function public.get_finance_dashboard_summary(uuid, text) from public, anon, authenticated;
grant execute on function public.get_finance_dashboard_summary(uuid, text) to authenticated;

comment on function public.get_finance_dashboard_summary is 'Staff-facing finance dashboard aggregate (Story 6.5/10.5). categorySummary now includes a synthetic "Online Payment (Paystack)" row (Story 11.3) once the tenant''s subaccount is verified - online payments have no payment_category_id and would otherwise be silently excluded from this breakdown.';

-- ---------------------------------------------------------------------------
-- get_own_student_fee_summary forward-fix (header note #4) - reproduces
-- 000110's definition exactly, adding student_id to the return columns.
-- Postgres refuses `create or replace` when the OUT-parameter row type
-- itself changes (a new returns-table column) - an explicit drop first is
-- required, not an oversight.
-- ---------------------------------------------------------------------------

drop function if exists public.get_own_student_fee_summary(uuid, text);

create or replace function public.get_own_student_fee_summary(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  student_id uuid,
  amount_due numeric,
  amount_paid numeric,
  balance_due numeric,
  balance_status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_student_account public.student_accounts%rowtype;
  v_student public.students%rowtype;
begin
  if v_auth_user_id is null then
    raise exception 'STUDENT_FEE_SUMMARY_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'STUDENT_FEE_SUMMARY_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'STUDENT_FEE_SUMMARY_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_FEE_SUMMARY_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'STUDENT_FEE_SUMMARY_MODULE_DISABLED';
  end if;

  select sa.*
  into v_student_account
  from public.student_accounts sa
  where sa.user_profile_id = v_profile_id
    and sa.tenant_id = p_tenant_id;

  if v_student_account.id is null then
    raise exception 'STUDENT_FEE_SUMMARY_NO_STUDENT_ACCOUNT';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_student_account.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'STUDENT_FEE_SUMMARY_STUDENT_NOT_FOUND';
  end if;

  return query
    select v_student_account.student_id, b.amount_due, b.amount_paid, b.balance_due, b.balance_status
    from public.finance_student_balances_base(p_tenant_id) b
    where b.student_id = v_student_account.student_id;
end;
$$;

revoke all on function public.get_own_student_fee_summary(uuid, text) from public, anon, authenticated;
grant execute on function public.get_own_student_fee_summary(uuid, text) to authenticated;

comment on function public.get_own_student_fee_summary(uuid, text)
is 'Self-service (auth.uid()) fee-balance summary for the caller''s own linked student record. Now also returns student_id (Story 11.3 - PayOnlineControl needs a concrete id to pass to initiate_online_payment). Reads one row from finance_student_balances_base, never recomputes balance logic independently.';

-- ---------------------------------------------------------------------------
-- online_payment_transactions
--
-- Tracks a checkout intent from initiation through webhook confirmation.
-- Kept separate from `payments` (rather than a `status` column on payments
-- itself) so an in-progress or abandoned checkout never counts toward
-- amount_paid - a payment isn't real until Paystack confirms it (AC2/AC3).
-- ---------------------------------------------------------------------------

create table public.online_payment_transactions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  student_id uuid not null,
  initiated_by_profile_id uuid not null references public.user_profiles(id),
  initiated_by_auth_user_id uuid not null,
  base_amount numeric not null check (base_amount > 0),
  commission_amount numeric not null check (commission_amount >= 0),
  service_fee_amount numeric not null check (service_fee_amount >= 0),
  total_amount numeric not null check (total_amount > 0),
  paystack_reference text not null,
  authorization_url text,
  status text not null default 'initiated' check (status in ('initiated', 'confirmed', 'failed')),
  failure_reason text,
  payment_id uuid references public.payments(id),
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz,
  constraint online_payment_transactions_tenant_student_fk
    foreign key (tenant_id, student_id)
    references public.students(tenant_id, id) on delete restrict,
  constraint online_payment_transactions_tenant_reference unique (tenant_id, paystack_reference),
  constraint online_payment_transactions_tenant_idempotency_key unique (tenant_id, idempotency_key)
);

create index idx_online_payment_transactions_tenant_student on public.online_payment_transactions (tenant_id, student_id);
create index idx_online_payment_transactions_initiator on public.online_payment_transactions (initiated_by_auth_user_id);

create trigger online_payment_transactions_set_updated_at
before update on public.online_payment_transactions
for each row execute function public.set_updated_at();

alter table public.online_payment_transactions enable row level security;

create policy online_payment_transactions_select_own
on public.online_payment_transactions for select to authenticated
using (initiated_by_auth_user_id = auth.uid());

revoke all on public.online_payment_transactions from public, anon, authenticated;
grant select on public.online_payment_transactions to authenticated;

comment on table public.online_payment_transactions is 'Pre-confirmation lifecycle of a Paystack checkout (Story 11.3) - initiated/confirmed/failed. Confirmed rows get a real public.payments row via confirm_online_payment; unconfirmed/failed rows never affect amount_paid or any balance.';

-- ---------------------------------------------------------------------------
-- initiate_online_payment
--
-- Self-service auth chain (auth.uid() -> profile -> student_accounts OR
-- guardian_accounts/student_guardians), mirroring get_own_student_fee_summary
-- / get_own_linked_students_fee_summary exactly - NOT resolve_finance_actor,
-- which is the staff-permission path and wrong for a payer-initiated action.
-- ---------------------------------------------------------------------------

-- Code review fix: the RETURNS TABLE row type is changing (status/
-- authorization_url added below) - Postgres refuses create or replace
-- across a row-type change, an explicit drop is required first.
drop function if exists public.initiate_online_payment(uuid, text, uuid, uuid);

create or replace function public.initiate_online_payment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_idempotency_key uuid
)
returns table (
  transaction_id uuid,
  paystack_reference text,
  base_amount numeric,
  commission_amount numeric,
  service_fee_amount numeric,
  total_amount numeric,
  subaccount_code text,
  payer_email text,
  status text,
  authorization_url text
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_payer_email text;
  v_tenant public.tenants%rowtype;
  v_student public.students%rowtype;
  v_is_own_student boolean := false;
  v_existing record;
  v_balance_due numeric;
  v_commission_percentage numeric;
  v_service_fee_percentage numeric;
  v_service_fee_cap_amount numeric;
  v_subaccount_code text;
  v_base_amount numeric;
  v_commission_amount numeric;
  v_service_fee_amount numeric;
  v_total_amount numeric;
  v_reference text;
  v_transaction_id uuid;
begin
  if v_auth_user_id is null then
    raise exception 'ONLINE_PAYMENT_AUTH_REQUIRED';
  end if;

  select up.id, up.email
  into v_profile_id, v_payer_email
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'ONLINE_PAYMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ONLINE_PAYMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ONLINE_PAYMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'finance') then
    raise exception 'ONLINE_PAYMENT_MODULE_DISABLED';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = p_student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'ONLINE_PAYMENT_STUDENT_NOT_FOUND';
  end if;

  -- Caller is either the student themself...
  if exists (
    select 1 from public.student_accounts sa
    where sa.user_profile_id = v_profile_id
      and sa.tenant_id = p_tenant_id
      and sa.student_id = p_student_id
  ) then
    v_is_own_student := true;
  end if;

  -- ...or an active guardian linked to that student.
  if not v_is_own_student and exists (
    select 1
    from public.guardian_accounts ga
    join public.student_guardians sg on sg.guardian_id = ga.guardian_id and sg.tenant_id = ga.tenant_id
    where ga.user_profile_id = v_profile_id
      and ga.tenant_id = p_tenant_id
      and sg.student_id = p_student_id
  ) then
    v_is_own_student := true;
  end if;

  if not v_is_own_student then
    raise exception 'ONLINE_PAYMENT_FORBIDDEN';
  end if;

  -- Idempotency-key-first, mirroring record_payment's exact shape: same
  -- key + same student_id is a safe no-op regardless of current status
  -- (this just re-shows the same intent, it never re-validates/recomputes).
  -- Code review fix: also returns status/authorization_url now, so the
  -- caller (the Server Action) can tell an already-resolved replay apart
  -- from a fresh 'initiated' one instead of blindly re-calling Paystack's
  -- initialize action and record_online_payment_authorization_url for a
  -- transaction that's already confirmed/failed.
  select opt.id, opt.student_id, opt.paystack_reference, opt.base_amount, opt.commission_amount,
         opt.service_fee_amount, opt.total_amount, opt.status, opt.authorization_url
    into v_existing
  from public.online_payment_transactions opt
  where opt.tenant_id = p_tenant_id and opt.idempotency_key = p_idempotency_key;

  if v_existing.id is not null then
    if v_existing.student_id is distinct from p_student_id then
      raise exception 'ONLINE_PAYMENT_IDEMPOTENCY_KEY_REUSED';
    end if;

    -- Code review fix: this lookup previously had no verification_status
    -- filter, bypassing the same gate the fresh-submission path enforces
    -- a few lines below.
    select ps.subaccount_code into v_subaccount_code
    from public.payment_subaccounts ps
    where ps.tenant_id = p_tenant_id and ps.verification_status = 'verified';

    return query select
      v_existing.id, v_existing.paystack_reference, v_existing.base_amount, v_existing.commission_amount,
      v_existing.service_fee_amount, v_existing.total_amount, v_subaccount_code, v_payer_email,
      v_existing.status, v_existing.authorization_url;
    return;
  end if;

  if not exists (
    select 1 from public.payment_subaccounts ps
    where ps.tenant_id = p_tenant_id and ps.verification_status = 'verified'
  ) then
    raise exception 'ONLINE_PAYMENT_SUBACCOUNT_NOT_VERIFIED';
  end if;

  -- Code review fix: without this guard, two simultaneous online-payment
  -- attempts for the same student (double-click, two tabs) could both
  -- reach a real Paystack checkout and both get confirmed, since
  -- confirm_online_payment operates per-reference and never re-validates
  -- against the student's balance at confirmation time - a genuine
  -- double-payment risk. Known tradeoff, not a full fix: a payer who
  -- abandons checkout leaves a permanent 'initiated' row with no expiry,
  -- which now actively blocks retrying online payment until that row
  -- resolves - logged in deferred-work.md as real follow-up (a scheduled
  -- sweep or a payer-facing cancel affordance), not solved here.
  if exists (
    select 1 from public.online_payment_transactions opt
    where opt.tenant_id = p_tenant_id and opt.student_id = p_student_id and opt.status = 'initiated'
  ) then
    raise exception 'ONLINE_PAYMENT_ALREADY_INITIATED';
  end if;

  select b.balance_due
  into v_balance_due
  from public.finance_student_balances_base(p_tenant_id) b
  where b.student_id = p_student_id;

  if v_balance_due is null or v_balance_due <= 0 then
    raise exception 'ONLINE_PAYMENT_NO_BALANCE_DUE';
  end if;
  v_base_amount := v_balance_due;

  select gcs.commission_percentage, gcs.service_fee_percentage, gcs.service_fee_cap_amount
  into v_commission_percentage, v_service_fee_percentage, v_service_fee_cap_amount
  from public.get_effective_payment_commission_settings(p_tenant_id) gcs;

  v_commission_amount := round(v_base_amount * v_commission_percentage / 100, 2);
  -- A service_fee_cap_amount of 0 (Story 11.2's inert seed default) falls
  -- out to a 0 service fee via plain least() - no special-casing needed,
  -- and this is the first place this cap is actually applied.
  v_service_fee_amount := round(
    least(
      v_base_amount * v_service_fee_percentage / 100,
      case when v_service_fee_cap_amount > 0 then v_service_fee_cap_amount else v_base_amount * v_service_fee_percentage / 100 end
    ),
    2
  );
  v_total_amount := v_base_amount + v_service_fee_amount;

  v_reference := 'ams_' || replace(gen_random_uuid()::text, '-', '');

  select ps.subaccount_code into v_subaccount_code
  from public.payment_subaccounts ps
  where ps.tenant_id = p_tenant_id;

  begin
    insert into public.online_payment_transactions (
      tenant_id, student_id, initiated_by_profile_id, initiated_by_auth_user_id,
      base_amount, commission_amount, service_fee_amount, total_amount,
      paystack_reference, idempotency_key
    ) values (
      p_tenant_id, p_student_id, v_profile_id, v_auth_user_id,
      v_base_amount, v_commission_amount, v_service_fee_amount, v_total_amount,
      v_reference, p_idempotency_key
    ) returning id into v_transaction_id;
  exception
    when unique_violation then
      -- A genuine concurrent double-submit with the same idempotency key -
      -- mirrors record_payment/correct_payment/confirm_online_payment's own
      -- unique_violation handling in this same migration. The
      -- ONLINE_PAYMENT_ALREADY_INITIATED guard above closes the "two
      -- different keys" race; this closes the much narrower "same key,
      -- truly simultaneous requests" race the earlier select-then-insert
      -- can't fully prevent by itself.
      select opt.id into v_transaction_id
      from public.online_payment_transactions opt
      where opt.tenant_id = p_tenant_id and opt.idempotency_key = p_idempotency_key;
  end;

  return query select
    v_transaction_id, v_reference, v_base_amount, v_commission_amount,
    v_service_fee_amount, v_total_amount, v_subaccount_code, v_payer_email,
    'initiated'::text, null::text;
end;
$$;

revoke all on function public.initiate_online_payment(uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.initiate_online_payment(uuid, text, uuid, uuid) to authenticated;

comment on function public.initiate_online_payment is 'Self-service (auth.uid()) online-payment initiation for the caller''s own student or a linked student (Story 11.3) - never a staff action, no permission code. Computes base_amount from the student''s real balance server-side (never client-supplied) and the split from get_effective_payment_commission_settings; never reimplements either.';

-- ---------------------------------------------------------------------------
-- record_online_payment_authorization_url
-- ---------------------------------------------------------------------------

create or replace function public.record_online_payment_authorization_url(
  p_transaction_id uuid,
  p_authorization_url text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_txn public.online_payment_transactions%rowtype;
begin
  select * into v_txn
  from public.online_payment_transactions
  where id = p_transaction_id;

  if v_txn.id is null then
    raise exception 'ONLINE_PAYMENT_TRANSACTION_NOT_FOUND';
  end if;
  if v_txn.initiated_by_auth_user_id is distinct from v_auth_user_id then
    raise exception 'ONLINE_PAYMENT_FORBIDDEN';
  end if;
  if v_txn.status <> 'initiated' then
    raise exception 'ONLINE_PAYMENT_TRANSACTION_NOT_INITIATED';
  end if;

  update public.online_payment_transactions
  set authorization_url = p_authorization_url
  where id = p_transaction_id;
end;
$$;

revoke all on function public.record_online_payment_authorization_url(uuid, text) from public, anon, authenticated;
grant execute on function public.record_online_payment_authorization_url(uuid, text) to authenticated;

comment on function public.record_online_payment_authorization_url is 'Stores the Paystack authorization_url on an online_payment_transactions row once /transaction/initialize succeeds (Story 11.3), ownership-checked against the initiator.';

-- ---------------------------------------------------------------------------
-- get_online_payment_transaction_status
--
-- Code review fix: now also returns the transaction's own amounts/
-- subaccount_code/payer_email - the paystack Edge Function's
-- initialize-transaction action previously trusted these as raw,
-- client-forwarded request-body fields with only a *separate* ownership
-- check on transactionId, not on the money figures themselves. A payer
-- could call that action directly with a manipulated (e.g. near-zero)
-- totalAmount/commissionAmount/serviceFeeAmount, get Paystack to charge
-- that instead of their real balance, while confirm_online_payment would
-- still record the original base_amount as paid in full. This RPC is now
-- the single authoritative, ownership-verified source for those values;
-- initialize-transaction reads them from here instead of the request body.
-- ---------------------------------------------------------------------------

drop function if exists public.get_online_payment_transaction_status(uuid);

create or replace function public.get_online_payment_transaction_status(
  p_transaction_id uuid
)
returns table (
  status text,
  payment_id uuid,
  paystack_reference text,
  authorization_url text,
  base_amount numeric,
  commission_amount numeric,
  service_fee_amount numeric,
  total_amount numeric,
  subaccount_code text,
  payer_email text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_txn public.online_payment_transactions%rowtype;
  v_subaccount_code text;
  v_payer_email text;
begin
  select * into v_txn
  from public.online_payment_transactions
  where id = p_transaction_id;

  if v_txn.id is null then
    raise exception 'ONLINE_PAYMENT_TRANSACTION_NOT_FOUND';
  end if;
  if v_txn.initiated_by_auth_user_id is distinct from v_auth_user_id then
    raise exception 'ONLINE_PAYMENT_FORBIDDEN';
  end if;

  select ps.subaccount_code into v_subaccount_code
  from public.payment_subaccounts ps
  where ps.tenant_id = v_txn.tenant_id;

  select up.email into v_payer_email
  from public.user_profiles up
  where up.id = v_txn.initiated_by_profile_id;

  return query select
    v_txn.status, v_txn.payment_id, v_txn.paystack_reference, v_txn.authorization_url,
    v_txn.base_amount, v_txn.commission_amount, v_txn.service_fee_amount, v_txn.total_amount,
    v_subaccount_code, v_payer_email;
end;
$$;

revoke all on function public.get_online_payment_transaction_status(uuid) from public, anon, authenticated;
grant execute on function public.get_online_payment_transaction_status(uuid) to authenticated;

comment on function public.get_online_payment_transaction_status is 'Self-service, ownership-checked status read for a single online_payment_transactions row (Story 11.3) - used for the payer''s own status polling, and as the sole authoritative source of amounts/subaccount_code/payer_email the paystack Edge Function''s initialize-transaction/verify-transaction actions use instead of trusting client-forwarded request-body fields.';

-- ---------------------------------------------------------------------------
-- confirm_online_payment
--
-- security definer, service_role ONLY - the one RPC in this story with no
-- auth.uid() check at all, by design. Called server-to-server (webhook, or
-- the browser-return verify-transaction fallback) holding the service-role
-- key, never by an end-user session. Check-and-apply in one atomic
-- transaction (architecture.md's explicit requirement) - row-locks the
-- transaction first, so a retried/duplicate delivery is a pure no-op.
-- ---------------------------------------------------------------------------

create or replace function public.confirm_online_payment(
  p_paystack_reference text,
  p_paystack_status text,
  p_gateway_response jsonb default null
)
returns table (
  payment_id uuid,
  already_processed boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_txn public.online_payment_transactions%rowtype;
  v_payment_id uuid;
  v_receipt_number bigint;
  v_module_id uuid;
begin
  select * into v_txn
  from public.online_payment_transactions
  where paystack_reference = p_paystack_reference
  for update;

  if v_txn.id is null then
    raise exception 'ONLINE_PAYMENT_TRANSACTION_NOT_FOUND';
  end if;

  if v_txn.status = 'confirmed' then
    return query select v_txn.payment_id, true;
    return;
  end if;

  if p_paystack_status is distinct from 'success' then
    update public.online_payment_transactions
    set status = 'failed', failure_reason = coalesce(p_paystack_status, 'unknown')
    where id = v_txn.id;

    return query select null::uuid, false;
    return;
  end if;

  -- Code review fix: defense-in-depth cross-check. Paystack's own hosted
  -- checkout fixes the amount at /transaction/initialize (a payer cannot
  -- alter it there), so this is not expected to fire in normal operation -
  -- but confirm_online_payment previously trusted p_paystack_status alone
  -- and never looked at what was actually settled, so a genuine mismatch
  -- (partial capture, a future Paystack behavior change) would have
  -- silently confirmed the original requested amount regardless of what
  -- was actually collected. Only checked when the gateway response
  -- actually carries an amount field - never invented or assumed.
  if p_gateway_response is not null and p_gateway_response ? 'amount' then
    if (p_gateway_response->>'amount')::numeric is distinct from round(v_txn.total_amount * 100) then
      update public.online_payment_transactions
      set status = 'failed', failure_reason = 'amount_mismatch'
      where id = v_txn.id;

      return query select null::uuid, false;
      return;
    end if;
  end if;

  -- Tenant-row lock for receipt_number sequencing only - record_payment
  -- gets this for free via resolve_finance_actor's own lock; this RPC has
  -- no actor resolver to borrow it from, so it takes it explicitly. This
  -- never runs concurrently with resolve_finance_actor's own lock attempt
  -- on the same row in a way that could deadlock - both simply take a
  -- `for update` lock on the same single tenant row, in isolation from
  -- each other's other locks (the transaction row locked just above is
  -- never touched by record_payment's own call path).
  perform 1 from public.tenants where id = v_txn.tenant_id for update;

  select coalesce(max(p.receipt_number), 0) + 1
  into v_receipt_number
  from public.payments p
  where p.tenant_id = v_txn.tenant_id;

  begin
    insert into public.payments (
      tenant_id, student_id, payment_category_id, amount, payment_date, reference, note,
      idempotency_key, receipt_number, source, provider, provider_reference,
      commission_amount, service_fee_amount
    ) values (
      v_txn.tenant_id, v_txn.student_id, null, v_txn.base_amount, current_date, p_paystack_reference, null,
      v_txn.id, v_receipt_number, 'online', 'paystack', p_paystack_reference,
      v_txn.commission_amount, v_txn.service_fee_amount
    ) returning payments.id into v_payment_id;
  exception
    when unique_violation then
      -- A genuine concurrent double-confirm (two deliveries for the same
      -- reference both passing the transaction-row lock in sequence) -
      -- the other call already won; re-select and return its id as a
      -- safe no-op, mirroring record_payment's own unique_violation
      -- handler.
      select p.id into v_payment_id
      from public.payments p
      where p.tenant_id = v_txn.tenant_id and p.provider_reference = p_paystack_reference;
  end;

  update public.online_payment_transactions
  set status = 'confirmed', payment_id = v_payment_id, confirmed_at = now()
  where id = v_txn.id;

  select m.id into v_module_id from public.modules m where m.slug = 'finance';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    v_txn.tenant_id, null, v_txn.initiated_by_auth_user_id, null, v_module_id,
    'finance.payment.recorded', 'payment', v_payment_id, 'success', 'paystack_webhook',
    jsonb_build_object(
      'student_id', v_txn.student_id,
      'source', 'online',
      'amount', v_txn.base_amount,
      'commission_amount', v_txn.commission_amount,
      'service_fee_amount', v_txn.service_fee_amount,
      'provider_reference', p_paystack_reference,
      'receipt_number', v_receipt_number
    ),
    jsonb_build_object('description', 'Payment was confirmed via the Paystack webhook.', 'gatewayResponse', p_gateway_response)
  );

  return query select v_payment_id, false;
end;
$$;

revoke all on function public.confirm_online_payment(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_online_payment(text, text, jsonb) to service_role;

comment on function public.confirm_online_payment is 'Atomic check-and-apply webhook confirmation (Story 11.3) - service_role ONLY, no auth.uid() check by design. A confirmed transaction short-circuits to a no-op (AC3''s duplicate-delivery guarantee); anything other than a literal ''success'' status marks the transaction failed without ever touching payments or any balance (AC3''s ambiguous-outcome guarantee).';

-- No new `permissions` row in this migration: every RPC above is either
-- self-service (auth.uid()-gated, no permission code - initiate/record-url/
-- get-status) or service_role-only (confirm_online_payment). There is
-- deliberately no finance.* permission for any of this flow.
