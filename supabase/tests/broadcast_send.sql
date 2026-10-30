begin;

select plan(51);

select has_table('public', 'broadcasts', 'broadcasts table exists');
select has_table('public', 'broadcast_recipients', 'broadcast_recipients table exists');

-- Signature widened by 000141 (p_attachments jsonb, defaulted) - the old
-- 7-arg signature was dropped, not overloaded (see that migration's own
-- comment), so this checks the new 8-arg one. Every queue_broadcast(...)
-- call below still passes only 7 positional args - valid, since the 8th
-- parameter has a default.
select has_function(
  'public', 'queue_broadcast',
  array['uuid', 'text', 'uuid', 'text', 'text', 'text', 'jsonb', 'jsonb'],
  'queue_broadcast function exists'
);

select ok(
  has_function_privilege('authenticated', 'public.queue_broadcast(uuid,text,uuid,text,text,text,jsonb,jsonb)', 'EXECUTE'),
  'authenticated can call queue_broadcast'
);
select ok(
  not has_function_privilege('anon', 'public.queue_broadcast(uuid,text,uuid,text,text,text,jsonb,jsonb)', 'EXECUTE'),
  'anon cannot call queue_broadcast'
);
select ok(
  not has_function_privilege('authenticated', 'public.complete_broadcast_send(uuid)', 'EXECUTE'),
  'authenticated cannot call complete_broadcast_send'
);
select ok(
  has_function_privilege('service_role', 'public.complete_broadcast_send(uuid)', 'EXECUTE'),
  'service_role can call complete_broadcast_send'
);
select ok(
  has_function_privilege('service_role', 'public.record_broadcast_send_results(uuid,jsonb)', 'EXECUTE'),
  'service_role can call record_broadcast_send_results'
);
select ok(
  not has_function_privilege('authenticated', 'public.record_broadcast_send_results(uuid,jsonb)', 'EXECUTE'),
  'authenticated cannot call record_broadcast_send_results'
);

-- admissions_officer has broadcast.send but the select RLS policies on
-- broadcasts/broadcast_recipients gate on broadcast_credits.view (reused,
-- not a new permission - see that policy's own comment) - without this
-- grant, an Admissions Officer could send a broadcast but never see it (a
-- real gap caught in code review).
select ok(
  exists (
    select 1 from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'admissions_officer'
      and p.code = 'broadcast_credits.view'
      and rtp.granted = true
  ),
  'admissions_officer is granted broadcast_credits.view'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'school-admin-broadcast-send@example.test', '', now(), now(), now(), '{}', '{}'),
  ('e1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'teacher-broadcast-send@example.test', '', now(), now(), now(), '{}', '{}'),
  ('e1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'staff-recipient-broadcast-send@example.test', '', now(), now(), now(), '{}', '{}'),
  ('e1000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cross-tenant-broadcast-send@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('e2000000-0000-0000-0000-000000000001', 'broadcast-send-school-a', 'Broadcast Send School A', 'school', 'active'),
  ('e2000000-0000-0000-0000-000000000002', 'broadcast-send-school-b', 'Broadcast Send School B', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t cross join public.modules m
where t.id in ('e2000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000002')
  and m.slug = 'email_broadcasting';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('e3000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001', 'school-admin-broadcast-send@example.test', 'School Admin', 'active'),
  ('e3000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000002', 'teacher-broadcast-send@example.test', 'Teacher', 'active'),
  ('e3000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000003', 'staff-recipient-broadcast-send@example.test', 'Staff Recipient', 'active'),
  ('e3000000-0000-0000-0000-000000000004', 'e1000000-0000-0000-0000-000000000004', 'cross-tenant-broadcast-send@example.test', 'Cross Tenant', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'e2000000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'e2000000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'e2000000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'e2000000-0000-0000-0000-000000000002', 'e3000000-0000-0000-0000-000000000004', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.prospects (id, tenant_id, first_name, last_name, email, status)
values
  ('e4000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'Real', 'Prospect', 'prospect-a@example.test', 'applied'),
  ('e4000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000002', 'Other', 'Prospect', 'prospect-b@example.test', 'applied');

insert into public.guardians (id, tenant_id, first_name, last_name, email, status)
values
  ('e5000000-0000-0000-0000-000000000001', 'e2000000-0000-0000-0000-000000000001', 'Real', 'Guardian', 'guardian-a@example.test', 'active'),
  ('e5000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000002', 'Other', 'Guardian', 'guardian-b@example.test', 'active');

-- Seed a starting balance for tenant A: enough for the happy-path send
-- (3 recipients) but not enough for a later, bigger attempt.
insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key)
values ('e2000000-0000-0000-0000-000000000001', 'grant', 4, 'e3000000-0000-0000-0000-000000000001', 'Test fixture grant', 'f1000000-0000-0000-0000-000000000001');

set local role authenticated;
set local "request.jwt.claim.sub" = 'e1000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Happy path: valid staff + guardian + prospect recipients, sufficient
-- balance. Covers all three recipient_type validation branches at once.
-- ---------------------------------------------------------------------------

create temporary table queue_result_1 as
select * from public.queue_broadcast(
  'e2000000-0000-0000-0000-000000000001',
  'broadcast-send-school-a',
  'f2000000-0000-0000-0000-000000000001',
  'Test broadcast subject',
  'Test broadcast body',
  'Staff',
  jsonb_build_array(
    jsonb_build_object('recipient_type', 'profile', 'recipient_id', 'e3000000-0000-0000-0000-000000000003', 'email', 'staff-recipient-broadcast-send@example.test', 'display_name', 'Staff Recipient'),
    jsonb_build_object('recipient_type', 'guardian', 'recipient_id', 'e5000000-0000-0000-0000-000000000001', 'email', 'guardian-a@example.test', 'display_name', 'Real Guardian'),
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'e4000000-0000-0000-0000-000000000001', 'email', 'prospect-a@example.test', 'display_name', 'Real Prospect')
  )
);

select is((select status from queue_result_1), 'queued', 'Happy-path broadcast is queued');
select is((select recipient_count from queue_result_1), 3, 'Happy-path recipient_count is 3');
select is((select credits_spent from queue_result_1), 3, 'Happy-path credits_spent is 3');
select is((select new_balance from queue_result_1), 1::numeric, 'Balance after a 3-credit spend on a 4-credit grant is 1');

select is(
  (select count(*)::integer from public.broadcast_recipients where broadcast_id = (select broadcast_id from queue_result_1)),
  3,
  'broadcast_recipients has exactly 3 rows for the queued broadcast'
);

select is(
  (select send_status from public.broadcast_recipients where broadcast_id = (select broadcast_id from queue_result_1) and recipient_type = 'guardian'),
  'pending',
  'The guardian recipient was accepted and persisted (no account/membership required)'
);

select is(
  (
    select count(*)::integer from public.broadcast_credit_ledger
    where tenant_id = 'e2000000-0000-0000-0000-000000000001' and entry_type = 'spend'
  ),
  1,
  'Exactly one spend ledger row was written for the broadcast'
);

-- ---------------------------------------------------------------------------
-- Idempotent replay: same key, same payload -> safe no-op.
-- ---------------------------------------------------------------------------

create temporary table queue_result_1_replay as
select * from public.queue_broadcast(
  'e2000000-0000-0000-0000-000000000001',
  'broadcast-send-school-a',
  'f2000000-0000-0000-0000-000000000001',
  'Test broadcast subject',
  'Test broadcast body',
  'Staff',
  jsonb_build_array(
    jsonb_build_object('recipient_type', 'profile', 'recipient_id', 'e3000000-0000-0000-0000-000000000003', 'email', 'staff-recipient-broadcast-send@example.test', 'display_name', 'Staff Recipient'),
    jsonb_build_object('recipient_type', 'guardian', 'recipient_id', 'e5000000-0000-0000-0000-000000000001', 'email', 'guardian-a@example.test', 'display_name', 'Real Guardian'),
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'e4000000-0000-0000-0000-000000000001', 'email', 'prospect-a@example.test', 'display_name', 'Real Prospect')
  )
);

select is(
  (select broadcast_id from queue_result_1_replay),
  (select broadcast_id from queue_result_1),
  'Replaying the same idempotency key and payload returns the original broadcast'
);

select is(
  (
    select count(*)::integer from public.broadcast_credit_ledger
    where tenant_id = 'e2000000-0000-0000-0000-000000000001' and entry_type = 'spend'
  ),
  1,
  'The replayed queue did not insert a second spend row'
);

select throws_ok(
  $$
    select * from public.queue_broadcast(
      'e2000000-0000-0000-0000-000000000001', 'broadcast-send-school-a', 'f2000000-0000-0000-0000-000000000001',
      'Different subject', 'Test broadcast body', 'Staff',
      '[{"recipient_type":"profile","recipient_id":"e3000000-0000-0000-0000-000000000003","email":"staff-recipient-broadcast-send@example.test","display_name":"Staff Recipient"}]'::jsonb
    )
  $$,
  'BROADCAST_QUEUE_IDEMPOTENCY_KEY_REUSED',
  'Reusing an idempotency key with a different subject is rejected'
);

-- ---------------------------------------------------------------------------
-- Insufficient credits: 1 remaining, attempt 1 more recipient than balance.
-- ---------------------------------------------------------------------------

create temporary table queue_result_blocked as
select * from public.queue_broadcast(
  'e2000000-0000-0000-0000-000000000001',
  'broadcast-send-school-a',
  'f2000000-0000-0000-0000-000000000002',
  'Blocked broadcast',
  'Body',
  'Staff',
  jsonb_build_array(
    jsonb_build_object('recipient_type', 'profile', 'recipient_id', 'e3000000-0000-0000-0000-000000000003', 'email', 'staff-recipient-broadcast-send@example.test', 'display_name', 'Staff Recipient'),
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'e4000000-0000-0000-0000-000000000001', 'email', 'prospect-a@example.test', 'display_name', 'Real Prospect')
  )
);

select is((select status from queue_result_blocked), 'blocked', 'Insufficient-balance broadcast is blocked, not an exception');
select is((select credits_spent from queue_result_blocked), 0, 'A blocked broadcast spends 0 credits');
select is(
  (
    select count(*)::integer from public.broadcast_credit_ledger
    where tenant_id = 'e2000000-0000-0000-0000-000000000001' and entry_type = 'blocked_attempt'
  ),
  1,
  'A blocked_attempt ledger row was recorded'
);
select is(
  (
    select count(*)::integer from public.broadcast_recipients
    where broadcast_id = (select broadcast_id from queue_result_blocked)
  ),
  0,
  'A blocked broadcast has no broadcast_recipients rows'
);

-- ---------------------------------------------------------------------------
-- Blocked-broadcast retry: top up credits, resubmit the same idempotency
-- key + payload that was previously blocked - a real bug caught in code
-- review was the replay logic returning the stale 'blocked' result forever,
-- even after credits were available. This must now actually succeed.
-- ---------------------------------------------------------------------------

-- Direct inserts into broadcast_credit_ledger require elevated privilege
-- (only grant_broadcast_credits, an Platform-only RPC, can write it as
-- `authenticated`) - same reason the original fixture grant above runs
-- before `set local role authenticated`, not after.
reset role;
insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key)
values ('e2000000-0000-0000-0000-000000000001', 'grant', 10, 'e3000000-0000-0000-0000-000000000001', 'Top-up for blocked retry test', 'f1000000-0000-0000-0000-000000000002');
set local role authenticated;
set local "request.jwt.claim.sub" = 'e1000000-0000-0000-0000-000000000001';

create temporary table queue_result_blocked_retry as
select * from public.queue_broadcast(
  'e2000000-0000-0000-0000-000000000001',
  'broadcast-send-school-a',
  'f2000000-0000-0000-0000-000000000002',
  'Blocked broadcast',
  'Body',
  'Staff',
  jsonb_build_array(
    jsonb_build_object('recipient_type', 'profile', 'recipient_id', 'e3000000-0000-0000-0000-000000000003', 'email', 'staff-recipient-broadcast-send@example.test', 'display_name', 'Staff Recipient'),
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'e4000000-0000-0000-0000-000000000001', 'email', 'prospect-a@example.test', 'display_name', 'Real Prospect')
  )
);

select is(
  (select status from queue_result_blocked_retry),
  'queued',
  'Resubmitting a previously-blocked broadcast after a credit top-up now succeeds'
);
select is(
  (select broadcast_id from queue_result_blocked_retry),
  (select broadcast_id from queue_result_blocked),
  'The retry updates the same broadcast row rather than creating a new one'
);
select is(
  (select credits_spent from queue_result_blocked_retry),
  2,
  'The retry spends the correct number of credits once it succeeds'
);
select is(
  (
    select count(*)::integer from public.broadcast_recipients
    where broadcast_id = (select broadcast_id from queue_result_blocked)
  ),
  2,
  'The retry persists broadcast_recipients rows the original blocked attempt never wrote'
);

-- ---------------------------------------------------------------------------
-- Validation failures.
-- ---------------------------------------------------------------------------

select throws_ok(
  $$
    select * from public.queue_broadcast(
      'e2000000-0000-0000-0000-000000000001', 'broadcast-send-school-a', 'f2000000-0000-0000-0000-000000000008',
      'Email mismatch', 'Body', 'Staff',
      '[{"recipient_type":"profile","recipient_id":"e3000000-0000-0000-0000-000000000003","email":"not-the-real-email@example.test","display_name":"Staff Recipient"}]'::jsonb
    )
  $$,
  'BROADCAST_QUEUE_INVALID_RECIPIENT',
  'A real recipient id paired with a mismatched email is rejected'
);

select throws_ok(
  format(
    $$
      select * from public.queue_broadcast(
        'e2000000-0000-0000-0000-000000000001', 'broadcast-send-school-a', 'f2000000-0000-0000-0000-000000000009',
        'Too many recipients', 'Body', 'Prospects', %L::jsonb
      )
    $$,
    (
      select jsonb_agg(
        jsonb_build_object(
          'recipient_type', 'prospect',
          'recipient_id', gen_random_uuid(),
          'email', 'nobody-' || g || '@example.test',
          'display_name', 'Nobody'
        )
      )
      from generate_series(1, 5001) as g
    )
  ),
  'BROADCAST_QUEUE_TOO_MANY_RECIPIENTS',
  'A recipient list over the 5000 cap is rejected before any per-row existence check runs'
);

select throws_ok(
  $$
    select * from public.queue_broadcast(
      'e2000000-0000-0000-0000-000000000001', 'broadcast-send-school-a', 'f2000000-0000-0000-0000-000000000003',
      'Empty', 'Body', 'Staff', '[]'::jsonb
    )
  $$,
  'BROADCAST_QUEUE_EMPTY_AUDIENCE',
  'An empty recipient list is rejected'
);

select throws_ok(
  $$
    select * from public.queue_broadcast(
      'e2000000-0000-0000-0000-000000000001', 'broadcast-send-school-a', 'f2000000-0000-0000-0000-000000000004',
      'Cross-tenant recipient', 'Body', 'Staff',
      '[{"recipient_type":"profile","recipient_id":"e3000000-0000-0000-0000-000000000004","email":"cross-tenant-broadcast-send@example.test","display_name":"Cross Tenant"}]'::jsonb
    )
  $$,
  'BROADCAST_QUEUE_INVALID_RECIPIENT',
  'A profile that is not an active member of this tenant is rejected'
);

select throws_ok(
  $$
    select * from public.queue_broadcast(
      'e2000000-0000-0000-0000-000000000001', 'broadcast-send-school-a', 'f2000000-0000-0000-0000-00000000004a',
      'Cross-tenant guardian', 'Body', 'Parents',
      '[{"recipient_type":"guardian","recipient_id":"e5000000-0000-0000-0000-000000000002","email":"guardian-b@example.test","display_name":"Other Guardian"}]'::jsonb
    )
  $$,
  'BROADCAST_QUEUE_INVALID_RECIPIENT',
  'A guardian belonging to a different tenant is rejected'
);

select throws_ok(
  $$
    select * from public.queue_broadcast(
      'e2000000-0000-0000-0000-000000000001', 'broadcast-send-school-a', 'f2000000-0000-0000-0000-000000000005',
      'Cross-tenant prospect', 'Body', 'Prospects',
      '[{"recipient_type":"prospect","recipient_id":"e4000000-0000-0000-0000-000000000002","email":"prospect-b@example.test","display_name":"Other Prospect"}]'::jsonb
    )
  $$,
  'BROADCAST_QUEUE_INVALID_RECIPIENT',
  'A prospect belonging to a different tenant is rejected'
);

-- ---------------------------------------------------------------------------
-- Forbidden actor and module gating.
-- ---------------------------------------------------------------------------

set local "request.jwt.claim.sub" = 'e1000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select * from public.queue_broadcast(
      'e2000000-0000-0000-0000-000000000001', 'broadcast-send-school-a', 'f2000000-0000-0000-0000-000000000006',
      'Forbidden', 'Body', 'Staff',
      '[{"recipient_type":"profile","recipient_id":"e3000000-0000-0000-0000-000000000003","email":"staff-recipient-broadcast-send@example.test","display_name":"Staff Recipient"}]'::jsonb
    )
  $$,
  'BROADCAST_QUEUE_FORBIDDEN',
  'A teacher (no broadcast.send) cannot queue a broadcast'
);

reset role;

-- ---------------------------------------------------------------------------
-- Completion flow: record results, complete_broadcast_send.
-- ---------------------------------------------------------------------------

select mark_broadcast_sending((select broadcast_id from queue_result_1));
select is(
  (select status from public.broadcasts where id = (select broadcast_id from queue_result_1)),
  'sending',
  'mark_broadcast_sending flips queued -> sending'
);

select throws_ok(
  format('select * from public.complete_broadcast_send(%L)', (select broadcast_id from queue_result_1)),
  'BROADCAST_COMPLETE_RECIPIENTS_STILL_PENDING',
  'complete_broadcast_send refuses to finalize while recipients are still pending'
);

select record_broadcast_send_results(
  (select broadcast_id from queue_result_1),
  jsonb_build_array(
    jsonb_build_object('recipient_type', 'profile', 'recipient_id', 'e3000000-0000-0000-0000-000000000003', 'send_status', 'sent', 'send_error', null),
    jsonb_build_object('recipient_type', 'guardian', 'recipient_id', 'e5000000-0000-0000-0000-000000000001', 'send_status', 'sent', 'send_error', null),
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'e4000000-0000-0000-0000-000000000001', 'send_status', 'failed', 'send_error', 'bounced')
  )
);

select is(
  (select send_status from public.broadcast_recipients where broadcast_id = (select broadcast_id from queue_result_1) and recipient_type = 'profile'),
  'sent',
  'record_broadcast_send_results updates the profile recipient to sent'
);
select is(
  (select send_status from public.broadcast_recipients where broadcast_id = (select broadcast_id from queue_result_1) and recipient_type = 'guardian'),
  'sent',
  'record_broadcast_send_results updates the guardian recipient to sent'
);
select is(
  (select send_error from public.broadcast_recipients where broadcast_id = (select broadcast_id from queue_result_1) and recipient_type = 'prospect'),
  'bounced',
  'record_broadcast_send_results records the failure reason for the prospect recipient'
);

create temporary table complete_result_1 as
select * from public.complete_broadcast_send((select broadcast_id from queue_result_1));

select is((select status from complete_result_1), 'sent', 'A broadcast with at least one successful send completes as sent');
select is((select sent_count from complete_result_1), 2, 'complete_broadcast_send reports 2 sent recipients');
select is((select failed_count from complete_result_1), 1, 'complete_broadcast_send reports 1 failed recipient');

-- ---------------------------------------------------------------------------
-- Service-role read helpers for the Inngest job.
-- ---------------------------------------------------------------------------

select is(
  (select display_name from public.get_tenant_branding_for_send('e2000000-0000-0000-0000-000000000001')),
  'Broadcast Send School A',
  'get_tenant_branding_for_send returns the tenant''s display name'
);

-- fail_all_pending_broadcast_recipients: the job's own top-level
-- catch-all for a crash before any per-recipient send was attempted.
set local role authenticated;
set local "request.jwt.claim.sub" = 'e1000000-0000-0000-0000-000000000001';

create temporary table queue_result_2 as
select * from public.queue_broadcast(
  'e2000000-0000-0000-0000-000000000001',
  'broadcast-send-school-a',
  'f2000000-0000-0000-0000-000000000007',
  'Second broadcast',
  'Body',
  'Staff',
  jsonb_build_array(
    jsonb_build_object('recipient_type', 'profile', 'recipient_id', 'e3000000-0000-0000-0000-000000000003', 'email', 'staff-recipient-broadcast-send@example.test', 'display_name', 'Staff Recipient')
  )
);

reset role;

select fail_all_pending_broadcast_recipients((select broadcast_id from queue_result_2), 'Simulated crash before send');

select is(
  (select send_status from public.broadcast_recipients where broadcast_id = (select broadcast_id from queue_result_2)),
  'failed',
  'fail_all_pending_broadcast_recipients marks a still-pending recipient as failed'
);
select is(
  (select send_error from public.broadcast_recipients where broadcast_id = (select broadcast_id from queue_result_2)),
  'Simulated crash before send',
  'fail_all_pending_broadcast_recipients records the given error message'
);

select is(
  (select count(*)::integer from public.get_broadcast_send_payload((select broadcast_id from queue_result_1))),
  3,
  'get_broadcast_send_payload returns one row per recipient'
);

select ok(
  not has_function_privilege('authenticated', 'public.get_tenant_branding_for_send(uuid)', 'EXECUTE'),
  'authenticated cannot call get_tenant_branding_for_send'
);
select ok(
  not has_function_privilege('authenticated', 'public.get_broadcast_send_payload(uuid)', 'EXECUTE'),
  'authenticated cannot call get_broadcast_send_payload'
);

-- ---------------------------------------------------------------------------
-- RLS: same shape as broadcast_credit_ledger's own tests.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'e1000000-0000-0000-0000-000000000001';

select is(
  (select count(*)::integer from public.broadcasts where tenant_id = 'e2000000-0000-0000-0000-000000000001'),
  3,
  'school_administrator with broadcast_credits.view sees all 3 real broadcasts for this tenant (queued, blocked-then-retried-to-queued, second-queued; the earlier replay correctly did not create its own row)'
);

set local "request.jwt.claim.sub" = 'e1000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.broadcasts where tenant_id = 'e2000000-0000-0000-0000-000000000001'),
  0,
  'A teacher without broadcast_credits.view sees no broadcasts'
);

reset role;

select * from finish();

rollback;
