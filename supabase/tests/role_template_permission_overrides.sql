begin;

select plan(17);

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
    '15000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'rtp-admin-one@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '15000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'rtp-admin-two@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '15000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'rtp-teacher-one@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '15000000-0000-0000-0000-000000000004',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'rtp-ict-one@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  ),
  (
    '15000000-0000-0000-0000-000000000005',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'rtp-platform-one@example.test',
    '',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb
  );

insert into public.tenants (id, slug, display_name, tenant_type, status, school_type)
values
  ('26000000-0000-0000-0000-000000000001', 'rtp-school-one', 'RTP School One', 'school', 'setup', 'primary'),
  ('26000000-0000-0000-0000-000000000002', 'rtp-school-two', 'RTP School Two', 'school', 'active', 'secondary'),
  ('26000000-0000-0000-0000-000000000003', 'rtp-platform', 'RTP Platform', 'platform', 'active', null);

insert into public.user_profiles (id, auth_user_id, email, display_name)
values
  ('36000000-0000-0000-0000-000000000001', '15000000-0000-0000-0000-000000000001', 'rtp-admin-one@example.test', 'RTP Admin One'),
  ('36000000-0000-0000-0000-000000000002', '15000000-0000-0000-0000-000000000002', 'rtp-admin-two@example.test', 'RTP Admin Two'),
  ('36000000-0000-0000-0000-000000000003', '15000000-0000-0000-0000-000000000003', 'rtp-teacher-one@example.test', 'RTP Teacher One'),
  ('36000000-0000-0000-0000-000000000004', '15000000-0000-0000-0000-000000000004', 'rtp-ict-one@example.test', 'RTP ICT One'),
  ('36000000-0000-0000-0000-000000000005', '15000000-0000-0000-0000-000000000005', 'rtp-platform-one@example.test', 'RTP Platform One');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '26000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '26000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '26000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '26000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000004', rt.id, 'active'
from public.role_templates rt where rt.slug = 'ict_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '26000000-0000-0000-0000-000000000003', '36000000-0000-0000-0000-000000000005', rt.id, 'active'
from public.role_templates rt where rt.slug = 'platform_super_admin';

set local role authenticated;
set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000001';

-- 1. Own-tenant unlocked toggle succeeds.
select is(
  (
    select granted
    from public.update_role_template_permission_override(
      '26000000-0000-0000-0000-000000000001',
      'rtp-school-one',
      'ict_administrator',
      'academic_structure.manage',
      false
    )
  ),
  false,
  'School Administrator can toggle an unlocked permission for another role template in their own tenant'
);

-- 2. The shared global catalog row is never mutated - only the tenant override.
select is(
  (
    select rtp.granted
    from public.role_template_permissions rtp
    join public.role_templates rt on rt.id = rtp.role_template_id
    join public.permissions p on p.id = rtp.permission_id
    where rt.slug = 'ict_administrator'
      and p.code = 'academic_structure.manage'
  ),
  true,
  'Global role_template_permissions catalog is seeded as granted=true (locked=false); toggling a tenant override must not change it'
);

select is(
  (
    select o.granted
    from public.tenant_role_permission_overrides o
    join public.role_templates rt on rt.id = o.role_template_id
    join public.permissions p on p.id = o.permission_id
    where o.tenant_id = '26000000-0000-0000-0000-000000000001'
      and rt.slug = 'ict_administrator'
      and p.code = 'academic_structure.manage'
  ),
  false,
  'The toggle is persisted as a tenant-scoped override row'
);

-- 3. Audit event recorded with previous/new values.
select is(
  (
    select count(*)::integer
    from public.audit_events ae
    where ae.tenant_id = '26000000-0000-0000-0000-000000000001'
      and ae.action = 'role_template_permission.updated'
      and ae.previous_values->>'roleTemplateSlug' = 'ict_administrator'
      and ae.previous_values->>'permissionCode' = 'academic_structure.manage'
      and (ae.previous_values->>'granted')::boolean = true
      and (ae.new_values->>'granted')::boolean = false
  ),
  1,
  'RPC writes a role_template_permission.updated audit event with previous and new values'
);

-- 4. Resubmitting the identical value is a no-op (no duplicate audit row).
select is(
  (
    select count(*)::integer
    from public.update_role_template_permission_override(
      '26000000-0000-0000-0000-000000000001',
      'rtp-school-one',
      'ict_administrator',
      'academic_structure.manage',
      false
    )
  ),
  1,
  'Resubmitting an identical value still returns the current row'
);

select is(
  (
    select count(*)::integer
    from public.audit_events ae
    where ae.tenant_id = '26000000-0000-0000-0000-000000000001'
      and ae.action = 'role_template_permission.updated'
  ),
  1,
  'Resubmitting an identical value does not write a duplicate audit event'
);

-- 5. Locked mappings cannot be overridden.
select throws_ok(
  $$
    select * from public.update_role_template_permission_override(
      '26000000-0000-0000-0000-000000000001',
      'rtp-school-one',
      'school_administrator',
      'institution_profile.manage',
      false
    )
  $$,
  'ROLE_TEMPLATE_PERMISSION_LOCKED',
  'RPC rejects toggling a locked mapping'
);

-- 6. A role template / permission pair with no existing mapping row is rejected.
select throws_ok(
  $$
    select * from public.update_role_template_permission_override(
      '26000000-0000-0000-0000-000000000001',
      'rtp-school-one',
      'teacher',
      'academic_structure.manage',
      true
    )
  $$,
  'ROLE_TEMPLATE_PERMISSION_MAPPING_NOT_FOUND',
  'RPC rejects a role template/permission pair with no existing catalog mapping'
);

-- 7. Platform-scope role templates can never be targeted.
select throws_ok(
  $$
    select * from public.update_role_template_permission_override(
      '26000000-0000-0000-0000-000000000001',
      'rtp-school-one',
      'platform_super_admin',
      'tenant.manage',
      false
    )
  $$,
  'ROLE_TEMPLATE_PERMISSION_ROLE_TEMPLATE_NOT_FOUND',
  'RPC rejects targeting a platform-scope role template'
);

-- 8. Self-lockout: disabling one's own role_template_permission.manage is blocked.
select throws_ok(
  $$
    select * from public.update_role_template_permission_override(
      '26000000-0000-0000-0000-000000000001',
      'rtp-school-one',
      'school_administrator',
      'role_template_permission.manage',
      false
    )
  $$,
  'ROLE_TEMPLATE_PERMISSION_SELF_LOCKOUT',
  'RPC blocks a School Administrator from disabling their own role_template_permission.manage'
);

-- 9. Non-admin tenant members are forbidden.
set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000003';

select throws_ok(
  $$
    select * from public.update_role_template_permission_override(
      '26000000-0000-0000-0000-000000000001',
      'rtp-school-one',
      'ict_administrator',
      'membership.manage',
      true
    )
  $$,
  'ROLE_TEMPLATE_PERMISSION_FORBIDDEN',
  'Non-admin tenant members (Teacher) cannot manage role-template permissions'
);

-- 10. A read-only ICT Administrator cannot mutate either.
set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000004';

select throws_ok(
  $$
    select * from public.update_role_template_permission_override(
      '26000000-0000-0000-0000-000000000001',
      'rtp-school-one',
      'ict_administrator',
      'membership.manage',
      true
    )
  $$,
  'ROLE_TEMPLATE_PERMISSION_FORBIDDEN',
  'A read-only ICT Administrator (role_template_permission.read only) cannot manage role-template permissions'
);

-- Live bug fix (000112): has_tenant_permission previously only ever read
-- role_template_permissions.granted and never consulted
-- tenant_role_permission_overrides at all - meaning test 1's override
-- above (ict_administrator's academic_structure.manage set to false for
-- this tenant) changed what the UI showed this ICT Administrator but not
-- what any RPC/RLS check actually enforced for them. Still in this ICT
-- Administrator's own JWT context (set for test 10 above) - the real,
-- concrete proof this fix closes: has_tenant_permission must now agree
-- with the override, not the stale global default.
select is(
  public.has_tenant_permission(
    '26000000-0000-0000-0000-000000000001',
    'academic_structure.manage'
  ),
  false,
  'has_tenant_permission now honors a tenant-scoped override (000112) - the ICT Administrator whose academic_structure.manage was overridden to false in test 1 is actually denied, not just hidden from in the UI'
);

-- No-regression proof: a permission this same actor holds with NO override
-- row (academic_structure.read, never touched by any RPC call above) must
-- still resolve exactly as it did before 000112 - the left join/coalesce
-- must be a pure precedence rule, not a behavior change for the common
-- "tenant never touched this toggle" case.
select is(
  public.has_tenant_permission(
    '26000000-0000-0000-0000-000000000001',
    'academic_structure.read'
  ),
  true,
  'has_tenant_permission still falls back to the global default when no tenant override row exists for that (tenant, role, permission)'
);

-- 11. School Administrator from another tenant cannot target this tenant.
set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000002';

select throws_ok(
  $$
    select * from public.update_role_template_permission_override(
      '26000000-0000-0000-0000-000000000001',
      'rtp-school-one',
      'ict_administrator',
      'membership.manage',
      true
    )
  $$,
  'ROLE_TEMPLATE_PERMISSION_FORBIDDEN',
  'School Administrator from another tenant cannot target a different tenant''s role-template permissions'
);

-- 12. Platform platform actor without a matching school tenant membership is forbidden.
set local "request.jwt.claim.sub" = '15000000-0000-0000-0000-000000000005';

select throws_ok(
  $$
    select * from public.update_role_template_permission_override(
      '26000000-0000-0000-0000-000000000001',
      'rtp-school-one',
      'ict_administrator',
      'membership.manage',
      true
    )
  $$,
  'ROLE_TEMPLATE_PERMISSION_FORBIDDEN',
  'Platform platform actor cannot use the school role-template permission RPC without a matching tenant membership'
);

reset role;

-- 13. Cross-tenant isolation proof: tenant one's override never affects tenant two.
select is(
  (
    select count(*)::integer
    from public.tenant_role_permission_overrides o
    join public.role_templates rt on rt.id = o.role_template_id
    join public.permissions p on p.id = o.permission_id
    where o.tenant_id = '26000000-0000-0000-0000-000000000002'
      and rt.slug = 'ict_administrator'
      and p.code = 'academic_structure.manage'
  ),
  0,
  'Tenant one''s override creates no row at all for tenant two - effective permissions for other tenants are unaffected'
);

select * from finish();

rollback;
