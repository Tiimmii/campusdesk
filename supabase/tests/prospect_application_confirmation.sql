begin;

select plan(41);

select has_table('public', 'prospect_application_confirmations', 'prospect_application_confirmations table exists');

select has_function(
  'public', 'bill_prospect_application_confirmation',
  array['uuid', 'uuid'],
  'bill_prospect_application_confirmation function exists'
);
select ok(
  has_function_privilege('service_role', 'public.bill_prospect_application_confirmation(uuid,uuid)', 'EXECUTE'),
  'service_role can call bill_prospect_application_confirmation'
);
select ok(
  not has_function_privilege('authenticated', 'public.bill_prospect_application_confirmation(uuid,uuid)', 'EXECUTE'),
  'authenticated cannot call bill_prospect_application_confirmation - no session exists for this system-triggered event'
);
select ok(
  not has_function_privilege('anon', 'public.bill_prospect_application_confirmation(uuid,uuid)', 'EXECUTE'),
  'anon cannot call bill_prospect_application_confirmation'
);

select has_function(
  'public', 'get_prospect_confirmation_send_payload',
  array['uuid'],
  'get_prospect_confirmation_send_payload function exists'
);
select ok(
  has_function_privilege('service_role', 'public.get_prospect_confirmation_send_payload(uuid)', 'EXECUTE'),
  'service_role can call get_prospect_confirmation_send_payload'
);
select ok(
  not has_function_privilege('authenticated', 'public.get_prospect_confirmation_send_payload(uuid)', 'EXECUTE'),
  'authenticated cannot call get_prospect_confirmation_send_payload'
);

select has_function(
  'public', 'mark_prospect_confirmation_email_result',
  array['uuid', 'text', 'text'],
  'mark_prospect_confirmation_email_result function exists'
);
select ok(
  has_function_privilege('service_role', 'public.mark_prospect_confirmation_email_result(uuid,text,text)', 'EXECUTE'),
  'service_role can call mark_prospect_confirmation_email_result'
);
select ok(
  not has_function_privilege('authenticated', 'public.mark_prospect_confirmation_email_result(uuid,text,text)', 'EXECUTE'),
  'authenticated cannot call mark_prospect_confirmation_email_result'
);
select ok(
  not has_function_privilege('anon', 'public.mark_prospect_confirmation_email_result(uuid,text,text)', 'EXECUTE'),
  'anon cannot call mark_prospect_confirmation_email_result'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('c4000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'school-admin-prospect-confirm@example.test', '', now(), now(), now(), '{}', '{}'),
  ('c4000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'school-admin-prospect-confirm-b@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('c6000000-0000-0000-0000-000000000001', 'prospect-confirm-school-a', 'Prospect Confirm School A', 'school', 'active'),
  ('c6000000-0000-0000-0000-000000000002', 'prospect-confirm-school-b', 'Prospect Confirm School B', 'school', 'active');

-- School A has the module active; School B does not - covers AC3.
insert into public.tenant_modules (tenant_id, module_id, status)
select 'c6000000-0000-0000-0000-000000000001', m.id, 'active'
from public.modules m where m.slug = 'email_broadcasting';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('c7000000-0000-0000-0000-000000000001', 'c4000000-0000-0000-0000-000000000001', 'school-admin-prospect-confirm@example.test', 'School Admin', 'active'),
  ('c7000000-0000-0000-0000-000000000002', 'c4000000-0000-0000-0000-000000000002', 'school-admin-prospect-confirm-b@example.test', 'School Admin B', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'c6000000-0000-0000-0000-000000000001', 'c7000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

-- Tenant B's own staff - for the RLS cross-tenant isolation test below.
-- Deliberately does NOT get email_broadcasting activated - tenant B stays
-- module-inactive so the AC3 fixture below (which relies on exactly that)
-- is untouched. The negative cross-tenant check doesn't need it active
-- either: has_tenant_permission alone already blocks a non-member from
-- seeing tenant A's rows, regardless of tenant A's own module state.
insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'c6000000-0000-0000-0000-000000000002', 'c7000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.prospects (id, tenant_id, first_name, last_name, email, status)
values
  ('c8000000-0000-0000-0000-000000000001', 'c6000000-0000-0000-0000-000000000001', 'Fresh', 'Applicant', 'applicant-a@example.test', 'applied'),
  ('c8000000-0000-0000-0000-000000000002', 'c6000000-0000-0000-0000-000000000001', 'Second', 'Applicant', 'applicant-b@example.test', 'applied'),
  ('c8000000-0000-0000-0000-000000000003', 'c6000000-0000-0000-0000-000000000002', 'NoModule', 'Applicant', 'applicant-c@example.test', 'applied'),
  -- No email of their own - resolution must fall back to a guardian's.
  ('c8000000-0000-0000-0000-000000000004', 'c6000000-0000-0000-0000-000000000001', 'NoOwnEmail', 'Applicant', null, 'applied');

-- Guardian fallback fixture: the PRIMARY-contact guardian has no email at
-- all, but a SECONDARY guardian does - the fix must pick the secondary's
-- email, not just return null because the primary contact lacks one.
insert into public.guardians (id, tenant_id, first_name, last_name, email, status)
values
  ('caa00000-0000-0000-0000-000000000001', 'c6000000-0000-0000-0000-000000000001', 'Primary', 'NoEmail', null, 'active'),
  ('caa00000-0000-0000-0000-000000000002', 'c6000000-0000-0000-0000-000000000001', 'Secondary', 'HasEmail', 'secondary-guardian@example.test', 'active');

insert into public.prospect_guardians (tenant_id, prospect_id, guardian_id, relationship_label, is_primary_contact)
values
  ('c6000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000004', 'caa00000-0000-0000-0000-000000000001', 'Parent', true),
  ('c6000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000004', 'caa00000-0000-0000-0000-000000000002', 'Parent', false);

-- ---------------------------------------------------------------------------
-- AC3: module not active - no-op, no ledger row.
-- ---------------------------------------------------------------------------

create temporary table bill_result_no_module as
select * from public.bill_prospect_application_confirmation(
  'c6000000-0000-0000-0000-000000000002', 'c8000000-0000-0000-0000-000000000003'
);

select is((select status from bill_result_no_module), 'module_inactive', 'A tenant without the email_broadcasting module active gets module_inactive, not blocked or sent');
select is(
  (select count(*)::integer from public.broadcast_credit_ledger where tenant_id = 'c6000000-0000-0000-0000-000000000002'),
  0,
  'No ledger row is written when the module is inactive'
);
select is(
  (select ledger_entry_id from public.prospect_application_confirmations where prospect_id = 'c8000000-0000-0000-0000-000000000003'),
  null::uuid,
  'The persisted row has no ledger_entry_id when the module is inactive'
);
select is((select was_fresh from bill_result_no_module), true, 'A first-ever attempt is reported as fresh');

-- ---------------------------------------------------------------------------
-- AC2: insufficient credits - blocked, blocked_attempt ledger row.
-- ---------------------------------------------------------------------------

create temporary table bill_result_blocked as
select * from public.bill_prospect_application_confirmation(
  'c6000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000001'
);

select is((select status from bill_result_blocked), 'blocked', 'Zero balance blocks the confirmation exactly like a manual broadcast would be blocked');
select is(
  (select confirmation_id from bill_result_blocked),
  (select id from public.prospect_application_confirmations where prospect_id = 'c8000000-0000-0000-0000-000000000001'),
  'confirmation_id in the RPC result matches the persisted row - the trigger caller needs this id directly since it cannot read the table itself (service_role has no SELECT grant on it)'
);
select is(
  (select entry_type from public.broadcast_credit_ledger where id = (select ledger_entry_id from bill_result_blocked)),
  'blocked_attempt',
  'A blocked_attempt ledger row is recorded'
);
select is(
  (select amount from public.broadcast_credit_ledger where id = (select ledger_entry_id from bill_result_blocked)),
  0::numeric,
  'A blocked_attempt amount is 0, spending no credits'
);
select ok(
  (select note from public.broadcast_credit_ledger where id = (select ledger_entry_id from bill_result_blocked)) like 'Prospect application confirmation blocked:%',
  'The blocked ledger note is distinguishable from a manually-blocked broadcast attempt'
);
select is((select was_fresh from bill_result_blocked), true, 'A first-ever blocked attempt is reported as fresh');

-- ---------------------------------------------------------------------------
-- AC1: sufficient credits - sent, spend ledger row, balance decrements by 1.
-- ---------------------------------------------------------------------------

insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key)
values ('c6000000-0000-0000-0000-000000000001', 'grant', 5, 'c7000000-0000-0000-0000-000000000001', 'Test fixture grant', 'c9000000-0000-0000-0000-000000000001');

create temporary table bill_result_sent as
select * from public.bill_prospect_application_confirmation(
  'c6000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000002'
);

select is((select status from bill_result_sent), 'sent', 'Sufficient balance bills and sends');
select is((select new_balance from bill_result_sent), 4::numeric, 'Balance decrements by exactly 1 credit (5 granted - 1 spent)');
select is(
  (select entry_type from public.broadcast_credit_ledger where id = (select ledger_entry_id from bill_result_sent)),
  'spend',
  'A spend ledger row is recorded'
);
select is(
  (select amount from public.broadcast_credit_ledger where id = (select ledger_entry_id from bill_result_sent)),
  -1::numeric,
  'Exactly 1 credit is spent, not the recipient_count-based amount a broadcast would spend'
);
select is(
  (select granted_by_profile_id from public.broadcast_credit_ledger where id = (select ledger_entry_id from bill_result_sent)),
  null::uuid,
  'granted_by_profile_id is null - no human actor triggers this system event'
);
select is((select was_fresh from bill_result_sent), true, 'A first-ever successful bill is reported as fresh');

-- ---------------------------------------------------------------------------
-- Idempotent replay: billing the same prospect a second time must not
-- double-spend or insert a second row.
-- ---------------------------------------------------------------------------

create temporary table bill_result_replay as
select * from public.bill_prospect_application_confirmation(
  'c6000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000002'
);

select is((select status from bill_result_replay), 'sent', 'Replaying a prospect that already billed successfully returns the same outcome');
select is(
  (select ledger_entry_id from bill_result_replay),
  (select ledger_entry_id from bill_result_sent),
  'The replay returns the original ledger entry id, not a new one'
);
select is(
  (select count(*)::integer from public.broadcast_credit_ledger where tenant_id = 'c6000000-0000-0000-0000-000000000001' and entry_type = 'spend'),
  1,
  'Exactly one spend row exists after the replay - no double-spend'
);
select is(
  (select count(*)::integer from public.prospect_application_confirmations where prospect_id = 'c8000000-0000-0000-0000-000000000002'),
  1,
  'Exactly one confirmation row exists per prospect - the unique(prospect_id) constraint held'
);
select is(
  (select was_fresh from bill_result_replay),
  false,
  'A replay is reported as NOT fresh - this is what the trigger uses to avoid re-firing the send job and double-emailing the applicant'
);

-- ---------------------------------------------------------------------------
-- Code review fix: p_prospect_id must actually belong to p_tenant_id.
-- ---------------------------------------------------------------------------

select throws_ok(
  $$
    select * from public.bill_prospect_application_confirmation(
      'c6000000-0000-0000-0000-000000000002', 'c8000000-0000-0000-0000-000000000001'
    )
  $$,
  'PROSPECT_CONFIRMATION_TENANT_MISMATCH',
  'A prospect_id belonging to a different tenant than p_tenant_id is rejected'
);

-- ---------------------------------------------------------------------------
-- Code review fix: guardian-email fallback must skip a primary-contact
-- guardian with no email and use a secondary guardian's email instead.
-- ---------------------------------------------------------------------------

insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key)
values ('c6000000-0000-0000-0000-000000000001', 'grant', 5, 'c7000000-0000-0000-0000-000000000001', 'Test fixture grant for guardian fallback', 'c9000000-0000-0000-0000-000000000002');

create temporary table bill_result_guardian_fallback as
select * from public.bill_prospect_application_confirmation(
  'c6000000-0000-0000-0000-000000000001', 'c8000000-0000-0000-0000-000000000004'
);

select is((select status from bill_result_guardian_fallback), 'sent', 'Fixture: the no-own-email prospect still bills successfully');

select is(
  (select email from public.get_prospect_confirmation_send_payload(
    (select confirmation_id from bill_result_guardian_fallback)
  )),
  null::text,
  'The prospect has no email of their own'
);
select is(
  (select guardian_email from public.get_prospect_confirmation_send_payload(
    (select confirmation_id from bill_result_guardian_fallback)
  )),
  'secondary-guardian@example.test',
  'The resolved guardian email skips the email-less primary contact and uses the secondary guardian who actually has one'
);

-- ---------------------------------------------------------------------------
-- get_prospect_confirmation_send_payload / mark_prospect_confirmation_email_result
-- ---------------------------------------------------------------------------

select is(
  (select email from public.get_prospect_confirmation_send_payload(
    (select id from public.prospect_application_confirmations where prospect_id = 'c8000000-0000-0000-0000-000000000002')
  )),
  'applicant-b@example.test',
  'get_prospect_confirmation_send_payload returns the prospect''s own email'
);

select mark_prospect_confirmation_email_result(
  (select id from public.prospect_application_confirmations where prospect_id = 'c8000000-0000-0000-0000-000000000002'),
  'sent',
  null
);

select is(
  (select email_status from public.prospect_application_confirmations where prospect_id = 'c8000000-0000-0000-0000-000000000002'),
  'sent',
  'mark_prospect_confirmation_email_result updates email_status'
);

-- ---------------------------------------------------------------------------
-- RLS: same gate as broadcasts/broadcast_attachments. Code review fix: the
-- original test only proved a school_administrator sees their OWN tenant's
-- rows - it never proved a DIFFERENT tenant's staff cannot see them, the
-- negative case that actually matters for a brand-new tenant-scoped table.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'c4000000-0000-0000-0000-000000000001';

select is(
  (select count(*)::integer from public.prospect_application_confirmations where tenant_id = 'c6000000-0000-0000-0000-000000000001'),
  3,
  'school_administrator with broadcast_credits.view sees all 3 confirmation rows for their own tenant'
);

set local "request.jwt.claim.sub" = 'c4000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.prospect_application_confirmations where tenant_id = 'c6000000-0000-0000-0000-000000000001'),
  0,
  'A different tenant''s school_administrator sees none of tenant A''s confirmation rows - cross-tenant isolation holds'
);

reset role;

select * from finish();

rollback;
