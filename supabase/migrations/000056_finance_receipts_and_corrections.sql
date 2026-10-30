-- S10-4 (Epic 6, Story 6.4): Generate and view receipts.
--
-- Adds receipt numbering to payments (so a receipt has something stable and
-- sequential to display, AC1) and additive, audited payment corrections
-- (AC3 - "corrections are additive and audited rather than silently
-- overwriting history"). Both extend the existing `payments` table from
-- 000054 rather than introducing a parallel corrections table: a
-- correction is just another payments row, self-referencing the row it
-- corrects, which means `list_student_fee_balances`'s existing
-- `sum(p.amount)` aggregate for amount_paid needs no changes at all.
--
-- 000054 and 000055 have both already been pushed to the remote database
-- (confirmed this session) - per this sprint's migration-immutability
-- rule, record_payment's receipt_number addition is a create-or-replace
-- here, not an edit to 000054 itself.

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('finance.payments.correct', 'finance', 'payments', 'correct', 'Record an additive correction against an existing payment.', 'sensitive')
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
    ('school_administrator', 'finance.payments.correct', true),
    ('accountant', 'finance.payments.correct', true)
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
-- payments: corrects_payment_id + receipt_number
--
-- corrects_payment_id is null for an original payment, set (to the payment
-- it corrects) for a correction row. receipt_number is a per-tenant
-- sequential number, computed inside record_payment/correct_payment as
-- max(receipt_number)+1 for that tenant - safe against concurrent inserts
-- because resolve_finance_actor already takes a `for update` lock on the
-- tenant row before either RPC computes it, so two calls for the same
-- tenant can never be mid-flight at once.
-- ---------------------------------------------------------------------------

alter table public.payments
  add column corrects_payment_id uuid references public.payments(id) on delete restrict,
  add column receipt_number bigint;

-- Backfill before adding NOT NULL/uniqueness - Story 10.3 was live-tested
-- by the user this session, so real rows already exist without a
-- receipt_number. Numbered by insertion order (created_at, id), not
-- payment_date, since payment_date is user-entered/backdatable and a
-- receipt number must never retroactively change once issued.
with numbered as (
  select id, row_number() over (partition by tenant_id order by created_at, id) as rn
  from public.payments
)
update public.payments p
set receipt_number = numbered.rn
from numbered
where numbered.id = p.id;

alter table public.payments alter column receipt_number set not null;
alter table public.payments add constraint uidx_payments_tenant_receipt_number unique (tenant_id, receipt_number);

-- The original `amount > 0` check (unnamed inline check on 000054's create
-- table, so Postgres gave it the default name payments_amount_check) must
-- become conditional: an original payment stays positive-only, a
-- correction may be positive (under-recorded original) or negative
-- (over-recorded/refund) but never zero.
alter table public.payments drop constraint payments_amount_check;
alter table public.payments add constraint payments_amount_check check (
  (corrects_payment_id is null and amount > 0)
  or (corrects_payment_id is not null and amount <> 0)
);

create index idx_payments_corrects_payment_id on public.payments (corrects_payment_id) where corrects_payment_id is not null;

-- ---------------------------------------------------------------------------
-- record_payment: now also computes receipt_number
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
  v_receipt_number bigint;
  v_id uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.payments.record');

  select payments.id, payments.student_id, payments.payment_category_id, payments.amount, payments.payment_date
    into v_existing_id, v_existing_student_id, v_existing_payment_category_id, v_existing_amount, v_existing_payment_date
  from public.payments
  where payments.tenant_id = p_tenant_id and payments.idempotency_key = p_idempotency_key;

  if v_existing_id is not null then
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

  v_receipt_number := coalesce((select max(p.receipt_number) from public.payments p where p.tenant_id = p_tenant_id), 0) + 1;

  begin
    insert into public.payments (
      tenant_id, student_id, payment_category_id, amount, payment_date, reference, note, idempotency_key, receipt_number
    ) values (
      p_tenant_id, v_student_id, v_payment_category_id, v_amount, v_payment_date, v_reference, v_note, p_idempotency_key, v_receipt_number
    ) returning payments.id into v_id;
  exception
    when unique_violation then
      -- Almost certainly the tenant_id+idempotency_key constraint (a
      -- genuine concurrent double-submit) - the tenant-row lock already
      -- held via resolve_finance_actor makes a receipt_number collision
      -- practically unreachable, but re-check rather than assume: if no
      -- row with this idempotency key exists, something else caused the
      -- violation and the original error should propagate, not a
      -- silently-null id.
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
    'finance.payment.recorded', 'payment', v_id, 'success', 'server_action',
    jsonb_build_object(
      'student_id', v_student_id,
      'payment_category_id', v_payment_category_id,
      'amount', v_amount,
      'payment_date', v_payment_date,
      'reference', v_reference,
      'note', v_note,
      'receipt_number', v_receipt_number
    ),
    jsonb_build_object('description', 'Payment was recorded through the finance RPC.')
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- correct_payment
--
-- security definer, gated on resolve_finance_actor with the new
-- finance.payments.correct permission. Mirrors record_payment's
-- idempotency-key-first, payload-mismatch-guarded shape exactly (the same
-- protections Story 10.3's code review added there). Inserts a new
-- payments row referencing the original via corrects_payment_id rather
-- than mutating it - the original stays exactly as recorded, forever.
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
    -- Not FINANCE_PAYMENT_INVALID_AMOUNT: that code's client-side message
    -- says "greater than zero," which is wrong here - a correction amount
    -- may legitimately be negative (a reversal/refund).
    raise exception 'FINANCE_PAYMENT_CORRECTION_INVALID_AMOUNT';
  end if;
  if v_reason is null then
    raise exception 'FINANCE_PAYMENT_CORRECTION_REASON_REQUIRED';
  end if;

  v_receipt_number := coalesce((select max(p.receipt_number) from public.payments p where p.tenant_id = p_tenant_id), 0) + 1;

  begin
    insert into public.payments (
      tenant_id, student_id, payment_category_id, amount, payment_date, reference, note, idempotency_key, receipt_number, corrects_payment_id
    ) values (
      p_tenant_id, v_original.student_id, v_original.payment_category_id, p_adjustment_amount, current_date, null, v_reason, p_idempotency_key, v_receipt_number, p_payment_id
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

comment on function public.record_payment is 'Records a manual payment against a tenant student. Idempotency-key-guarded (Story 6.3), now also assigns a per-tenant sequential receipt_number (Story 6.4).';
comment on function public.correct_payment is 'Records an additive, audited correction against an existing payment (Story 6.4) - never mutates or deletes the original row.';

-- ---------------------------------------------------------------------------
-- get_payment_receipt_detail
--
-- Code-review fix: the receipt page originally read `students` via a direct
-- PostgREST embedded select, which is subject to `students_select_permitted`
-- RLS (000018) - that policy requires `records.student.read` + an active
-- `records` module + student scope, none of which Accountants hold. Under
-- RLS the embedded row silently came back null for an Accountant, and the
-- page's own "not found" guard turned a real payment into a fake 404. This
-- is the exact cross-module coupling bug `000052`'s own comment already
-- warned about for `list_student_fee_balances` - same fix here: a
-- security definer RPC gated on resolve_finance_actor, reading `students`
-- and `payment_categories` without requiring the caller to hold Records or
-- Fees permissions. Returns zero rows (not an exception) for "not found,
-- wrong tenant, or is a correction" - resolve_finance_actor is the only
-- thing that raises, so a thrown error from this RPC always means a real
-- authorization failure, never an ambiguous not-found.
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
    pc.name
  from public.payments p
  join public.students s on s.id = p.student_id and s.tenant_id = p.tenant_id
  join public.payment_categories pc on pc.id = p.payment_category_id and pc.tenant_id = p.tenant_id
  where p.id = p_payment_id
    and p.tenant_id = p_tenant_id
    and p.corrects_payment_id is null;
end;
$$;

revoke all on function public.get_payment_receipt_detail(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.get_payment_receipt_detail(uuid, text, uuid) to authenticated;

comment on function public.get_payment_receipt_detail is 'Reads a single original payment plus student/category context for the receipt page, bypassing students/payment_categories RLS via security definer so an Accountant (who lacks records.student.read) can still view receipts (Story 6.4 code-review fix).';
