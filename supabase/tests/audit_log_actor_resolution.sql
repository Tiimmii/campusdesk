-- Live feedback (2026-09-03): "Are there no audits for who makes payments?"
-- Root cause was list_audit_events (000102) only ever resolving the actor
-- via `up.id = ae.actor_profile_id` - but confirm_online_payment
-- (000146_online_fee_payments.sql) and confirm_broadcast_credit_purchase
-- (000151) both deliberately leave actor_profile_id null on their
-- finance.payment.recorded / broadcast_credits.purchase.confirmed audit
-- rows, carrying the real payer's identity only in actor_auth_user_id. Every
-- such row showed no actor name/email at all in the Audit log UI. 000156
-- fixes this with an auth_user_id fallback join.

begin;

select plan(6);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('d9900000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'audit-actor-admin@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('d9900000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'audit-actor-payer@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status)
values ('d9910000-0000-0000-0000-000000000001', 'audit-actor-school', 'Audit Actor School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t
cross join public.modules m
where t.id = 'd9910000-0000-0000-0000-000000000001'
  and m.slug in ('finance', 'audit');

insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('d9920000-0000-0000-0000-000000000001', 'd9900000-0000-0000-0000-000000000001', 'audit-actor-admin@example.test', 'Audit Actor Admin', 'active'),
  ('d9920000-0000-0000-0000-000000000002', 'd9900000-0000-0000-0000-000000000002', 'audit-actor-payer@example.test', 'Audit Actor Payer', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'd9910000-0000-0000-0000-000000000001'::uuid, 'd9920000-0000-0000-0000-000000000001'::uuid, rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Two audit_events rows: one with actor_profile_id set (staff-initiated,
-- record_payment's own established pattern - a sanity check that this fix
-- doesn't disturb the already-working path), one with actor_profile_id NULL
-- and only actor_auth_user_id set - the exact shape confirm_online_payment
-- writes for a payer-initiated online payment.
insert into public.audit_events (
  tenant_id, actor_profile_id, actor_auth_user_id, module_id,
  action, entity_type, entity_id, outcome, source
)
select
  'd9910000-0000-0000-0000-000000000001'::uuid,
  'd9920000-0000-0000-0000-000000000001'::uuid,
  'd9900000-0000-0000-0000-000000000001'::uuid,
  m.id,
  'finance.payment.recorded', 'payment', gen_random_uuid(), 'success', 'server_action'
from public.modules m where m.slug = 'finance';

insert into public.audit_events (
  tenant_id, actor_profile_id, actor_auth_user_id, module_id,
  action, entity_type, entity_id, outcome, source
)
select
  'd9910000-0000-0000-0000-000000000001'::uuid,
  null,
  'd9900000-0000-0000-0000-000000000002'::uuid,
  m.id,
  'finance.payment.recorded', 'payment', gen_random_uuid(), 'success', 'paystack_webhook'
from public.modules m where m.slug = 'finance';

set local role authenticated;
set local "request.jwt.claim.sub" = 'd9900000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- list_audit_events - actor resolution
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::integer
    from public.list_audit_events('d9910000-0000-0000-0000-000000000001', null, null, 'finance.payment.recorded')
    where actor_display_name = 'Audit Actor Admin'
  ),
  1,
  'the staff-initiated row (actor_profile_id set) still resolves its actor by profile id - unaffected by the fallback'
);

select is(
  (
    select count(*)::integer
    from public.list_audit_events('d9910000-0000-0000-0000-000000000001', null, null, 'finance.payment.recorded')
    where actor_display_name = 'Audit Actor Payer'
  ),
  1,
  'the online-payment-shaped row (actor_profile_id null, actor_auth_user_id set) resolves the payer''s display_name via the auth_user_id fallback'
);

select is(
  (
    select count(*)::integer
    from public.list_audit_events('d9910000-0000-0000-0000-000000000001', null, null, 'finance.payment.recorded')
    where actor_email = 'audit-actor-payer@example.test'
  ),
  1,
  'the fallback also resolves actor_email, not just display_name'
);

select is(
  (
    select count(*)::integer
    from public.list_audit_events('d9910000-0000-0000-0000-000000000001', null, null, 'finance.payment.recorded')
    where actor_display_name is null
  ),
  0,
  'no finance.payment.recorded row for this tenant is left with a null actor_display_name after the fallback'
);

select is(
  (
    select count(*)::integer
    from public.list_audit_events('d9910000-0000-0000-0000-000000000001', null, 'Audit Actor Payer', 'finance.payment.recorded')
  ),
  1,
  'p_search matches against the fallback-resolved display_name too, not just profile-id-resolved rows'
);

select is(
  (
    select count(*)::integer
    from public.list_audit_events('d9910000-0000-0000-0000-000000000001', null, null, 'finance.payment.recorded')
  ),
  2,
  'both rows are still returned - the fallback join does not duplicate or drop rows'
);

select * from finish();
rollback;
