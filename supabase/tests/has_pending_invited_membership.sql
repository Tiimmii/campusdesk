begin;

select plan(7);

select has_function(
  'public',
  'has_pending_invited_membership',
  array[]::text[],
  'has_pending_invited_membership function exists'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.has_pending_invited_membership()',
    'EXECUTE'
  ),
  'authenticated can check their own pending-invitation status'
);
select ok(
  not has_function_privilege(
    'public',
    'public.has_pending_invited_membership()',
    'EXECUTE'
  ),
  'public cannot check pending-invitation status'
);
select ok(
  not has_function_privilege(
    'anon',
    'public.has_pending_invited_membership()',
    'EXECUTE'
  ),
  'anon cannot check pending-invitation status'
);

insert into auth.users (
  id,
  instance_id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  created_at,
  updated_at,
  raw_app_meta_data,
  raw_user_meta_data
) values
  (
    '71000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'pending-check-first-time@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '71000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'pending-check-already-active@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '71000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'pending-check-nothing-pending@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, tenant_type, status)
values
  ('72000000-0000-0000-0000-000000000001', 'pending-check-school', 'Pending Check School', 'school', 'active'),
  ('72000000-0000-0000-0000-000000000002', 'pending-check-platform', 'Pending Check Platform', 'platform', 'active');

-- Live bug fix (000134, admin-two@example.test incident): status = 'invited', the
-- overwhelmingly common real-world state for anyone who hasn't accepted
-- their first-ever invite yet. Before this fix, current_user_profile_id()
-- (which memberships' own self-select RLS policy depends on) requires
-- status = 'active' and returns null here, so a direct RLS-bound query
-- against `memberships` could never see this profile's own row.
insert into public.user_profiles (id, auth_user_id, email, display_name, status)
values
  ('73000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-000000000001', 'pending-check-first-time@example.test', 'Pending Check First Time', 'invited'),
  -- Mirrors the 000133 admin-one@example.test case: already active at one tenant,
  -- separately invited to a second - must keep working after this fix.
  ('73000000-0000-0000-0000-000000000002', '71000000-0000-0000-0000-000000000002', 'pending-check-already-active@example.test', 'Pending Check Already Active', 'active'),
  ('73000000-0000-0000-0000-000000000003', '71000000-0000-0000-0000-000000000003', 'pending-check-nothing-pending@example.test', 'Pending Check Nothing Pending', 'active');

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '74000000-0000-0000-0000-000000000001', '72000000-0000-0000-0000-000000000002', '73000000-0000-0000-0000-000000000001', rt.id, 'invited', 'pending-check-first-time@example.test', 'pending'
from public.role_templates rt where rt.slug = 'platform_super_admin';

insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '74000000-0000-0000-0000-000000000002', '72000000-0000-0000-0000-000000000001', '73000000-0000-0000-0000-000000000002', rt.id, 'invited', 'pending-check-already-active@example.test', 'pending'
from public.role_templates rt where rt.slug = 'school_administrator';

-- pending-check-nothing-pending@example.test has an ACTIVE membership only,
-- nothing invited - the function must correctly say false, not just always
-- true for anyone with any membership at all.
insert into public.memberships (id, tenant_id, user_profile_id, role_template_id, status, invitation_email, invitation_status)
select '74000000-0000-0000-0000-000000000003', '72000000-0000-0000-0000-000000000001', '73000000-0000-0000-0000-000000000003', rt.id, 'active', 'pending-check-nothing-pending@example.test', 'accepted'
from public.role_templates rt where rt.slug = 'school_administrator';

set local role authenticated;

set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000001';
select ok(
  public.has_pending_invited_membership(),
  'a first-time invitee (profile status invited) is detected despite RLS hiding their own membership row from a direct select - the exact admin-two@example.test bug'
);

set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000002';
select ok(
  public.has_pending_invited_membership(),
  'an already-active profile with a separate pending invited membership is still detected (000133 case must keep working)'
);

set local "request.jwt.claim.sub" = '71000000-0000-0000-0000-000000000003';
select ok(
  not public.has_pending_invited_membership(),
  'a profile with only an active membership and nothing invited returns false'
);

reset role;

select * from finish();

rollback;
