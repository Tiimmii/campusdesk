begin;

select plan(23);

select has_table('public', 'broadcast_attachments', 'broadcast_attachments table exists');

select has_function(
  'public', 'get_broadcast_attachments',
  array['uuid'],
  'get_broadcast_attachments function exists'
);
select ok(
  has_function_privilege('service_role', 'public.get_broadcast_attachments(uuid)', 'EXECUTE'),
  'service_role can call get_broadcast_attachments'
);
select ok(
  not has_function_privilege('authenticated', 'public.get_broadcast_attachments(uuid)', 'EXECUTE'),
  'authenticated cannot call get_broadcast_attachments'
);
select ok(
  not has_function_privilege('anon', 'public.get_broadcast_attachments(uuid)', 'EXECUTE'),
  'anon cannot call get_broadcast_attachments'
);

-- Storage bucket: private, 5MB cap, the confirmed allowlist (PDF, images,
-- .docx, .xlsx).
select ok(
  exists (
    select 1 from storage.buckets
    where id = 'broadcast-attachments'
      and public = false
      and file_size_limit = 5242880
      and allowed_mime_types @> array['application/pdf', 'image/png', 'image/jpeg']::text[]
      and allowed_mime_types @> array[
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      ]::text[]
  ),
  'broadcast-attachments bucket exists, is private, and allows the confirmed 5 mime types at 5MB'
);

select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'broadcast_attachments_select_tenant_member'
  ),
  'broadcast-attachments SELECT storage policy exists'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'broadcast_attachments_insert_permitted'
  ),
  'broadcast-attachments INSERT storage policy exists'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'broadcast_attachments_delete_permitted'
  ),
  'broadcast-attachments DELETE storage policy exists'
);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'school-admin-broadcast-attach@example.test', '', now(), now(), now(), '{}', '{}'),
  ('b1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'teacher-broadcast-attach@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('b2000000-0000-0000-0000-000000000001', 'broadcast-attach-school-a', 'Broadcast Attach School A', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t cross join public.modules m
where t.id = 'b2000000-0000-0000-0000-000000000001'
  and m.slug = 'email_broadcasting';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('b3000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'school-admin-broadcast-attach@example.test', 'School Admin', 'active'),
  ('b3000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000002', 'teacher-broadcast-attach@example.test', 'Teacher', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'b2000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select 'b2000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

-- Three real prospects: one for the happy-path attach test (1 credit), all
-- three for the blocked/retry test below (3 credits) - matches
-- broadcast_send.sql's own "grant just enough for the happy path" fixture
-- shape, not a pile of nonexistent recipient ids (queue_broadcast validates
-- every recipient actually exists, same as production).
insert into public.prospects (id, tenant_id, first_name, last_name, email, status)
values
  ('b5000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000001', 'Real', 'Prospect', 'prospect-attach@example.test', 'applied'),
  ('b5000000-0000-0000-0000-000000000002', 'b2000000-0000-0000-0000-000000000001', 'Real', 'Prospect Two', 'prospect-attach-2@example.test', 'applied'),
  ('b5000000-0000-0000-0000-000000000003', 'b2000000-0000-0000-0000-000000000001', 'Real', 'Prospect Three', 'prospect-attach-3@example.test', 'applied');

insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key)
values ('b2000000-0000-0000-0000-000000000001', 'grant', 3, 'b3000000-0000-0000-0000-000000000001', 'Test fixture grant', 'f1000000-0000-0000-0000-000000000010');

set local role authenticated;
set local "request.jwt.claim.sub" = 'b1000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Happy path: two attachments, uploaded (by this fixture's own convention)
-- under the exact tenant/idempotency-key prefix queue_broadcast requires.
-- ---------------------------------------------------------------------------

create temporary table queue_result_attach as
select * from public.queue_broadcast(
  'b2000000-0000-0000-0000-000000000001',
  'broadcast-attach-school-a',
  'f2000000-0000-0000-0000-000000000010',
  'Circular with attachments',
  'Please see the attached documents.',
  'Prospects',
  jsonb_build_array(
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'b5000000-0000-0000-0000-000000000001', 'email', 'prospect-attach@example.test', 'display_name', 'Real Prospect')
  ),
  jsonb_build_array(
    jsonb_build_object(
      'storage_path', 'tenants/b2000000-0000-0000-0000-000000000001/broadcasts/f2000000-0000-0000-0000-000000000010/file-1.pdf',
      'file_name', 'Circular.pdf', 'content_type', 'application/pdf', 'file_size_bytes', 102400
    ),
    jsonb_build_object(
      'storage_path', 'tenants/b2000000-0000-0000-0000-000000000001/broadcasts/f2000000-0000-0000-0000-000000000010/file-2.png',
      'file_name', 'Photo.png', 'content_type', 'image/png', 'file_size_bytes', 204800
    )
  )
);

select is((select status from queue_result_attach), 'queued', 'Broadcast with valid attachments is queued');

select is(
  (select count(*)::integer from public.broadcast_attachments where broadcast_id = (select broadcast_id from queue_result_attach)),
  2,
  'Both attachments were persisted against the broadcast'
);
select is(
  (select file_name from public.broadcast_attachments where broadcast_id = (select broadcast_id from queue_result_attach) and content_type = 'application/pdf'),
  'Circular.pdf',
  'The PDF attachment retains its original file name'
);

reset role;
select is(
  (select count(*)::integer from public.get_broadcast_attachments((select broadcast_id from queue_result_attach))),
  2,
  'get_broadcast_attachments (service-role read used by the Inngest job) returns both rows'
);
set local role authenticated;
set local "request.jwt.claim.sub" = 'b1000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------------------
-- Validation failures.
-- ---------------------------------------------------------------------------

select throws_ok(
  format(
    $$
      select * from public.queue_broadcast(
        'b2000000-0000-0000-0000-000000000001', 'broadcast-attach-school-a', 'f2000000-0000-0000-0000-000000000011',
        'Too many files', 'Body', 'Prospects',
        '[{"recipient_type":"prospect","recipient_id":"b5000000-0000-0000-0000-000000000001","email":"prospect-attach@example.test","display_name":"Real Prospect"}]'::jsonb,
        %L::jsonb
      )
    $$,
    (
      select jsonb_agg(
        jsonb_build_object(
          'storage_path', 'tenants/b2000000-0000-0000-0000-000000000001/broadcasts/f2000000-0000-0000-0000-000000000011/file-' || g || '.pdf',
          'file_name', 'File' || g || '.pdf', 'content_type', 'application/pdf', 'file_size_bytes', 1024
        )
      )
      from generate_series(1, 4) as g
    )
  ),
  'BROADCAST_QUEUE_TOO_MANY_ATTACHMENTS',
  'More than 3 attachments is rejected'
);

select throws_ok(
  $$
    select * from public.queue_broadcast(
      'b2000000-0000-0000-0000-000000000001', 'broadcast-attach-school-a', 'f2000000-0000-0000-0000-000000000012',
      'Oversized file', 'Body', 'Prospects',
      '[{"recipient_type":"prospect","recipient_id":"b5000000-0000-0000-0000-000000000001","email":"prospect-attach@example.test","display_name":"Real Prospect"}]'::jsonb,
      '[{"storage_path":"tenants/b2000000-0000-0000-0000-000000000001/broadcasts/f2000000-0000-0000-0000-000000000012/file.pdf","file_name":"Big.pdf","content_type":"application/pdf","file_size_bytes":9999999}]'::jsonb
    )
  $$,
  'BROADCAST_QUEUE_INVALID_ATTACHMENTS',
  'An attachment over the 5MB cap is rejected (defense in depth alongside the bucket''s own limit)'
);

select throws_ok(
  $$
    select * from public.queue_broadcast(
      'b2000000-0000-0000-0000-000000000001', 'broadcast-attach-school-a', 'f2000000-0000-0000-0000-000000000013',
      'Disallowed type', 'Body', 'Prospects',
      '[{"recipient_type":"prospect","recipient_id":"b5000000-0000-0000-0000-000000000001","email":"prospect-attach@example.test","display_name":"Real Prospect"}]'::jsonb,
      '[{"storage_path":"tenants/b2000000-0000-0000-0000-000000000001/broadcasts/f2000000-0000-0000-0000-000000000013/file.exe","file_name":"App.exe","content_type":"application/x-msdownload","file_size_bytes":1024}]'::jsonb
    )
  $$,
  'BROADCAST_QUEUE_INVALID_ATTACHMENTS',
  'A disallowed content type is rejected'
);

select throws_ok(
  $$
    select * from public.queue_broadcast(
      'b2000000-0000-0000-0000-000000000001', 'broadcast-attach-school-a', 'f2000000-0000-0000-0000-000000000014',
      'Mismatched path', 'Body', 'Prospects',
      '[{"recipient_type":"prospect","recipient_id":"b5000000-0000-0000-0000-000000000001","email":"prospect-attach@example.test","display_name":"Real Prospect"}]'::jsonb,
      '[{"storage_path":"tenants/b2000000-0000-0000-0000-000000000001/broadcasts/some-other-idempotency-key/file.pdf","file_name":"Sneaky.pdf","content_type":"application/pdf","file_size_bytes":1024}]'::jsonb
    )
  $$,
  'BROADCAST_QUEUE_INVALID_ATTACHMENTS',
  'A storage_path outside this tenant/idempotency-key prefix is rejected, even though the mime/size are otherwise valid'
);

-- ---------------------------------------------------------------------------
-- Blocked-then-retry: attachments uploaded up front must survive a retry
-- without violating broadcast_attachments' unique(broadcast_id, storage_path)
-- constraint (on conflict do nothing).
-- ---------------------------------------------------------------------------

create temporary table queue_result_attach_blocked as
select * from public.queue_broadcast(
  'b2000000-0000-0000-0000-000000000001',
  'broadcast-attach-school-a',
  'f2000000-0000-0000-0000-000000000015',
  'Needs 3 credits',
  'Body',
  'Prospects',
  jsonb_build_array(
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'b5000000-0000-0000-0000-000000000001', 'email', 'prospect-attach@example.test', 'display_name', 'Real Prospect'),
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'b5000000-0000-0000-0000-000000000002', 'email', 'prospect-attach-2@example.test', 'display_name', 'Real Prospect Two'),
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'b5000000-0000-0000-0000-000000000003', 'email', 'prospect-attach-3@example.test', 'display_name', 'Real Prospect Three')
  ),
  jsonb_build_array(
    jsonb_build_object(
      'storage_path', 'tenants/b2000000-0000-0000-0000-000000000001/broadcasts/f2000000-0000-0000-0000-000000000015/file-1.pdf',
      'file_name', 'Retry.pdf', 'content_type', 'application/pdf', 'file_size_bytes', 1024
    )
  )
);

select is((select status from queue_result_attach_blocked), 'blocked', 'Fixture broadcast is blocked (needs 3 credits, only 2 remain after the happy-path spend)');
select is(
  (select count(*)::integer from public.broadcast_attachments where broadcast_id = (select broadcast_id from queue_result_attach_blocked)),
  1,
  'The attachment is persisted even though the broadcast itself was blocked'
);

reset role;
insert into public.broadcast_credit_ledger (tenant_id, entry_type, amount, granted_by_profile_id, note, idempotency_key)
values ('b2000000-0000-0000-0000-000000000001', 'grant', 100, 'b3000000-0000-0000-0000-000000000001', 'Top-up for attachment retry test', 'f1000000-0000-0000-0000-000000000011');
set local role authenticated;
set local "request.jwt.claim.sub" = 'b1000000-0000-0000-0000-000000000001';

create temporary table queue_result_attach_retry as
select * from public.queue_broadcast(
  'b2000000-0000-0000-0000-000000000001',
  'broadcast-attach-school-a',
  'f2000000-0000-0000-0000-000000000015',
  'Needs 3 credits',
  'Body',
  'Prospects',
  jsonb_build_array(
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'b5000000-0000-0000-0000-000000000001', 'email', 'prospect-attach@example.test', 'display_name', 'Real Prospect'),
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'b5000000-0000-0000-0000-000000000002', 'email', 'prospect-attach-2@example.test', 'display_name', 'Real Prospect Two'),
    jsonb_build_object('recipient_type', 'prospect', 'recipient_id', 'b5000000-0000-0000-0000-000000000003', 'email', 'prospect-attach-3@example.test', 'display_name', 'Real Prospect Three')
  ),
  jsonb_build_array(
    jsonb_build_object(
      'storage_path', 'tenants/b2000000-0000-0000-0000-000000000001/broadcasts/f2000000-0000-0000-0000-000000000015/file-1.pdf',
      'file_name', 'Retry.pdf', 'content_type', 'application/pdf', 'file_size_bytes', 1024
    )
  )
);

select is((select status from queue_result_attach_retry), 'queued', 'The retry now succeeds once enough credits are available');
select is(
  (select count(*)::integer from public.broadcast_attachments where broadcast_id = (select broadcast_id from queue_result_attach_blocked)),
  1,
  'The retry does not duplicate the already-persisted attachment row (on conflict do nothing)'
);

-- ---------------------------------------------------------------------------
-- RLS: same gate as broadcasts/broadcast_recipients (broadcast_credits.view).
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::integer from public.broadcast_attachments where tenant_id = 'b2000000-0000-0000-0000-000000000001'),
  3,
  'school_administrator with broadcast_credits.view sees all 3 real attachment rows (2 happy-path + 1 blocked-then-retried, deduplicated)'
);

set local "request.jwt.claim.sub" = 'b1000000-0000-0000-0000-000000000002';

select is(
  (select count(*)::integer from public.broadcast_attachments where tenant_id = 'b2000000-0000-0000-0000-000000000001'),
  0,
  'A teacher without broadcast_credits.view sees no attachment rows'
);

reset role;

select * from finish();

rollback;
