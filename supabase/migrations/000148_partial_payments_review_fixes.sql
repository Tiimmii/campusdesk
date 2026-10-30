-- S15-4 (Epic 11, Story 11.4) code review fixes.
--
-- 000147 is already pushed to the remote database (confirmed via
-- `npx supabase migration list` before writing this file) - every fix here
-- is a fresh `create or replace`/`alter table` from this new migration,
-- never an edit to 000147 itself, per this project's own established
-- migration-immutability rule.

-- ---------------------------------------------------------------------------
-- set_fee_category_payment_plan: a NULL element in p_installment_percentages
-- silently bypassed both the "no non-positive values" check (`pct <= 0` is
-- NULL, not TRUE, for a NULL element - exists() never sees it) and the
-- "sums to 100" check (sum() ignores NULLs), so an array like [50, 50, NULL]
-- was accepted and stored. Downstream, fee_category_next_installment_amount
-- would then accumulate a NULL into v_cumulative the moment a NULL appears
-- in any non-last position, silently corrupting every subsequent threshold
-- in that walk (NULL > anything is never TRUE) until the forced-exact last
-- step - which would then demand the ENTIRE remaining balance as the "next
-- installment," defeating the whole point of the configured split. Fixed by
-- rejecting any NULL element explicitly, not just non-positive ones.
-- ---------------------------------------------------------------------------

create or replace function public.set_fee_category_payment_plan(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_fee_category_id uuid,
  p_installment_percentages numeric[]
)
returns table (plan_id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_category public.fee_categories%rowtype;
  v_sum numeric;
  v_id uuid;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug, 'finance.fees.manage');

  select * into v_category
  from public.fee_categories fc
  where fc.id = p_fee_category_id and fc.tenant_id = p_tenant_id and fc.status = 'active';

  if v_category.id is null then
    raise exception 'FEE_CATEGORY_PAYMENT_PLAN_CATEGORY_NOT_FOUND';
  end if;

  if p_installment_percentages is null or array_length(p_installment_percentages, 1) is null then
    raise exception 'FEE_CATEGORY_PAYMENT_PLAN_INVALID_PERCENTAGE';
  end if;

  -- Code review fix: no upper bound previously existed here at all - an
  -- arbitrarily long array would be accepted and stored, then walked in
  -- full by fee_category_next_installment_amount on every balance read for
  -- that category. 12 mirrors the same cap the client schema enforces
  -- (finance-schemas.ts) - a hand-typed plan has no legitimate reason to
  -- need more steps than that.
  if array_length(p_installment_percentages, 1) > 12 then
    raise exception 'FEE_CATEGORY_PAYMENT_PLAN_INVALID_PERCENTAGE';
  end if;

  if exists (select 1 from unnest(p_installment_percentages) pct where pct is null or pct <= 0) then
    raise exception 'FEE_CATEGORY_PAYMENT_PLAN_INVALID_PERCENTAGE';
  end if;

  select sum(pct) into v_sum from unnest(p_installment_percentages) pct;
  if v_sum is distinct from 100 then
    raise exception 'FEE_CATEGORY_PAYMENT_PLAN_MUST_SUM_TO_100';
  end if;

  insert into public.fee_category_payment_plans (tenant_id, fee_category_id, installment_percentages)
  values (p_tenant_id, p_fee_category_id, p_installment_percentages)
  on conflict (tenant_id, fee_category_id)
  do update set installment_percentages = excluded.installment_percentages, updated_at = now()
  returning id into v_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_category_payment_plan.set', 'fee_category_payment_plan', v_id, 'success', 'server_action',
    jsonb_build_object('fee_category_id', p_fee_category_id, 'installment_percentages', p_installment_percentages),
    jsonb_build_object('description', 'Fee category installment plan was set through the finance RPC.')
  );

  return query select v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- online_payment_transactions.fee_category_id: 000147 added this as a plain
-- `references public.fee_categories(id)` - unlike payments' own new
-- fee_category_id column (and every other tenant-scoped FK in this
-- migration set), it never verified the referenced category belongs to the
-- SAME tenant as the transaction. initiate_online_payment's own application-
-- level check already prevents this in practice (it validates
-- fc.tenant_id = p_tenant_id before ever inserting), but the schema itself
-- should not rely on that alone - hardened to the same composite
-- (tenant_id, fee_category_id) -> fee_categories(tenant_id, id) shape used
-- everywhere else, for defense-in-depth and consistency.
-- ---------------------------------------------------------------------------

alter table public.online_payment_transactions
  drop constraint online_payment_transactions_fee_category_id_fkey,
  add constraint online_payment_transactions_tenant_fee_category_fk
    foreign key (tenant_id, fee_category_id)
    references public.fee_categories(tenant_id, id);

-- ---------------------------------------------------------------------------
-- delete_fee_category (000051): its generic `when foreign_key_violation`
-- handler always re-raised FINANCE_FEE_CATEGORY_HAS_FEE_STRUCTURES,
-- regardless of which foreign key actually fired. 000147's new
-- payments_tenant_fee_category_fk (on delete restrict) can now ALSO trigger
-- this same handler for a category that has online payments but zero
-- fee_structures rows - which would show the school administrator a
-- misleading "has fee structures" message for a category that, in fact,
-- has payment history. Fixed with an upfront payments-existence check
-- (mirroring the existing fee_structures check) plus GET STACKED
-- DIAGNOSTICS in the race-condition fallback, so the correct reason is
-- always reported.
-- ---------------------------------------------------------------------------

create or replace function public.delete_fee_category(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_existing public.fee_categories%rowtype;
  v_fee_structure_count integer;
  v_payment_count integer;
  v_constraint_name text;
begin
  select * into v_actor from public.resolve_finance_actor(p_tenant_id, p_tenant_slug);

  select * into v_existing
  from public.fee_categories fc
  where fc.id = p_id and fc.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'FINANCE_FEE_CATEGORY_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'FINANCE_FEE_CATEGORY_STALE';
  end if;

  select count(*) into v_fee_structure_count
  from public.fee_structures fs
  where fs.tenant_id = p_tenant_id and fs.fee_category_id = p_id;

  if v_fee_structure_count > 0 then
    raise exception 'FINANCE_FEE_CATEGORY_HAS_FEE_STRUCTURES';
  end if;

  select count(*) into v_payment_count
  from public.payments p
  where p.tenant_id = p_tenant_id and p.fee_category_id = p_id;

  if v_payment_count > 0 then
    raise exception 'FINANCE_FEE_CATEGORY_HAS_PAYMENTS';
  end if;

  begin
    delete from public.fee_categories where id = p_id and tenant_id = p_tenant_id;
  exception
    when foreign_key_violation then
      -- A fee structure or an online payment could have been created
      -- referencing this category between the count checks above and this
      -- delete (concurrent write) - disambiguate via the constraint that
      -- actually fired rather than guessing, so the friendly error always
      -- matches the true cause.
      get stacked diagnostics v_constraint_name = constraint_name;
      if v_constraint_name = 'payments_tenant_fee_category_fk' then
        raise exception 'FINANCE_FEE_CATEGORY_HAS_PAYMENTS';
      else
        raise exception 'FINANCE_FEE_CATEGORY_HAS_FEE_STRUCTURES';
      end if;
  end;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'finance.fee_category.deleted', 'fee_category', p_id, 'success', 'server_action',
    to_jsonb(v_existing), null,
    jsonb_build_object('description', 'Fee category was deleted through the finance RPC (no fee structures or payments referenced it).')
  );

  return query select p_id;
end;
$$;
