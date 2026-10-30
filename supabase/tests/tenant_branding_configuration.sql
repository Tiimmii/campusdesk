begin;

-- 1: school admin update succeeds and returns new values
-- 2: metadata.branding updated correctly
-- 3: metadata.institution_profile preserved (not clobbered)
-- 4: audit event recorded with previous/new values
-- 5: no-op returns current state (resubmit same values)
-- 6: no-op does not write a duplicate audit event
-- 7: empty accent color accepted (clears the value)
-- 8: ICT admin update succeeds
-- 9: invalid hex color rejected
-- 10: logo path not starting with tenants/ rejected
-- 11: cross-tenant school admin rejected
-- 12: teacher (no manage permission) rejected
-- 13: Platform platform actor without membership rejected
select plan(13);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values
  ('18000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'brand-admin-one@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('18000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'brand-ict-one@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('18000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'brand-teacher-one@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('18000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'brand-admin-two@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb),
  ('18000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'brand-platform@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb);

insert into public.tenants (id, slug, display_name, tenant_type, status, school_type)
values
  ('28000000-0000-0000-0000-000000000001', 'brand-school-one', 'Brand School One', 'school', 'active', 'primary'),
  ('28000000-0000-0000-0000-000000000002', 'brand-school-two', 'Brand School Two', 'school', 'active', 'secondary'),
  ('28000000-0000-0000-0000-000000000003', 'brand-platform', 'Brand Platform', 'platform', 'active', null);

-- Seed institution_profile metadata on school one to confirm it's preserved after branding update.
update public.tenants
set metadata = jsonb_build_object(
  'institution_profile', jsonb_build_object('institutionTypes', '["primary"]'::jsonb)
)
where id = '28000000-0000-0000-0000-000000000001';

insert into public.user_profiles (id, auth_user_id, email, display_name)
values
  ('38000000-0000-0000-0000-000000000001', '18000000-0000-0000-0000-000000000001', 'brand-admin-one@example.test', 'Brand Admin One'),
  ('38000000-0000-0000-0000-000000000002', '18000000-0000-0000-0000-000000000002', 'brand-ict-one@example.test', 'Brand ICT One'),
  ('38000000-0000-0000-0000-000000000003', '18000000-0000-0000-0000-000000000003', 'brand-teacher-one@example.test', 'Brand Teacher One'),
  ('38000000-0000-0000-0000-000000000004', '18000000-0000-0000-0000-000000000004', 'brand-admin-two@example.test', 'Brand Admin Two'),
  ('38000000-0000-0000-0000-000000000005', '18000000-0000-0000-0000-000000000005', 'brand-platform@example.test', 'Brand Platform One');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '28000000-0000-0000-0000-000000000001', '38000000-0000-0000-0000-000000000001', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '28000000-0000-0000-0000-000000000001', '38000000-0000-0000-0000-000000000002', rt.id, 'active'
from public.role_templates rt where rt.slug = 'ict_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '28000000-0000-0000-0000-000000000001', '38000000-0000-0000-0000-000000000003', rt.id, 'active'
from public.role_templates rt where rt.slug = 'teacher';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '28000000-0000-0000-0000-000000000002', '38000000-0000-0000-0000-000000000004', rt.id, 'active'
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status)
select '28000000-0000-0000-0000-000000000003', '38000000-0000-0000-0000-000000000005', rt.id, 'active'
from public.role_templates rt where rt.slug = 'platform_super_admin';

set local role authenticated;
set local "request.jwt.claim.sub" = '18000000-0000-0000-0000-000000000001';

-- 1. School admin can update branding.
select is(
  (
    select accent_color
    from public.update_tenant_branding(
      '28000000-0000-0000-0000-000000000001',
      'brand-school-one',
      'tenants/28000000-0000-0000-0000-000000000001/branding/logo.png',
      '#1E7E74',
      '', '', '', ''
    )
  ),
  '#1E7E74',
  'School Administrator can update branding accent color'
);

-- 2. Metadata.branding updated with new values.
select is(
  (
    select metadata #>> '{branding,accentColor}'
    from public.tenants
    where id = '28000000-0000-0000-0000-000000000001'
  ),
  '#1E7E74',
  'metadata.branding.accentColor is persisted correctly'
);

-- 3. metadata.institution_profile is preserved (not clobbered by jsonb_set).
select is(
  (
    select metadata #>> '{institution_profile,institutionTypes}'
    from public.tenants
    where id = '28000000-0000-0000-0000-000000000001'
  ),
  '["primary"]',
  'metadata.institution_profile is preserved after branding update'
);

-- 4. Audit event recorded with previous and new values.
select is(
  (
    select count(*)::integer
    from public.audit_events ae
    where ae.tenant_id = '28000000-0000-0000-0000-000000000001'
      and ae.action = 'tenant_branding.updated'
      and ae.previous_values->>'accentColor' is null
      and ae.new_values->>'accentColor' = '#1E7E74'
  ),
  1,
  'Audit event recorded with previous null and new accentColor'
);

-- 5. Resubmitting identical values is a no-op (returns current state).
select is(
  (
    select audit_event_id
    from public.update_tenant_branding(
      '28000000-0000-0000-0000-000000000001',
      'brand-school-one',
      'tenants/28000000-0000-0000-0000-000000000001/branding/logo.png',
      '#1E7E74',
      '', '', '', ''
    )
  ),
  null::uuid,
  'Resubmitting identical values returns null audit_event_id (no-op)'
);

-- 6. No duplicate audit event on no-op.
select is(
  (
    select count(*)::integer
    from public.audit_events ae
    where ae.tenant_id = '28000000-0000-0000-0000-000000000001'
      and ae.action = 'tenant_branding.updated'
  ),
  1,
  'No duplicate audit event written on no-op resubmission'
);

-- 7. Empty accent color clears the value.
select is(
  (
    select accent_color
    from public.update_tenant_branding(
      '28000000-0000-0000-0000-000000000001',
      'brand-school-one',
      '',
      '',
      '', '', '', ''
    )
  ),
  '',
  'Empty accent color is accepted and clears the stored value'
);

-- 8. ICT Administrator can also update branding.
set local "request.jwt.claim.sub" = '18000000-0000-0000-0000-000000000002';

select is(
  (
    select accent_color
    from public.update_tenant_branding(
      '28000000-0000-0000-0000-000000000001',
      'brand-school-one',
      '',
      '#0F766E',
      '', '', '', ''
    )
  ),
  '#0F766E',
  'ICT Administrator can update branding'
);

-- 9. Invalid hex color is rejected.
savepoint t9;
select throws_ok(
  $$
    select * from public.update_tenant_branding(
      '28000000-0000-0000-0000-000000000001',
      'brand-school-one',
      '',
      'notacolor',
      '', '', '', ''
    )
  $$,
  'TENANT_BRANDING_INVALID_ACCENT_COLOR',
  'RPC rejects non-hex accent color'
);
rollback to savepoint t9;

-- 10. Logo path not starting with tenants/ is rejected.
savepoint t10;
select throws_ok(
  $$
    select * from public.update_tenant_branding(
      '28000000-0000-0000-0000-000000000001',
      'brand-school-one',
      'evil/path/logo.png',
      '',
      '', '', '', ''
    )
  $$,
  'TENANT_BRANDING_INVALID_LOGO_PATH',
  'RPC rejects logo path not starting with tenants/'
);
rollback to savepoint t10;

-- 11. Cross-tenant school admin rejected.
set local "request.jwt.claim.sub" = '18000000-0000-0000-0000-000000000004';

savepoint t11;
select throws_ok(
  $$
    select * from public.update_tenant_branding(
      '28000000-0000-0000-0000-000000000001',
      'brand-school-one',
      '',
      '#0F766E',
      '', '', '', ''
    )
  $$,
  'TENANT_BRANDING_FORBIDDEN',
  'School Administrator from another tenant cannot update branding'
);
rollback to savepoint t11;

-- 12. Teacher (no tenant_branding.manage) is rejected.
set local "request.jwt.claim.sub" = '18000000-0000-0000-0000-000000000003';

savepoint t12;
select throws_ok(
  $$
    select * from public.update_tenant_branding(
      '28000000-0000-0000-0000-000000000001',
      'brand-school-one',
      '',
      '#0F766E',
      '', '', '', ''
    )
  $$,
  'TENANT_BRANDING_FORBIDDEN',
  'Teacher without tenant_branding.manage cannot update branding'
);
rollback to savepoint t12;

-- 13. Platform platform actor without matching school membership is rejected.
set local "request.jwt.claim.sub" = '18000000-0000-0000-0000-000000000005';

savepoint t13;
select throws_ok(
  $$
    select * from public.update_tenant_branding(
      '28000000-0000-0000-0000-000000000001',
      'brand-school-one',
      '',
      '#0F766E',
      '', '', '', ''
    )
  $$,
  'TENANT_BRANDING_FORBIDDEN',
  'Platform platform actor without school membership cannot update branding'
);
rollback to savepoint t13;

select * from finish();

rollback;
