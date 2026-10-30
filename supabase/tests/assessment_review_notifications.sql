-- Post-launch enhancement (2026-09-05): submit_assessment_for_review now
-- notifies every OTHER active school_administrator/hod (never the
-- submitter) via the existing 'examination' notification category.
--
-- Fixtures: one tenant (examinations module active), a Teacher (submits -
-- holds .manage, not .approve), a School Administrator and an HOD (both
-- reviewers), all with unrestricted scope ('"*"'::jsonb) so
-- has_assessment_scope passes trivially - this suite is about the
-- notification fan-out, not scope-restriction behavior (already covered
-- elsewhere, untouched by this migration).

begin;

select plan(6);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('dc100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'arn-teacher@example.test', '', now(), now(), now(), '{}', '{}'),
  ('dc100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'arn-admin@example.test', '', now(), now(), now(), '{}', '{}'),
  ('dc100000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'arn-hod@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('dc200000-0000-0000-0000-000000000001', 'arn-school', 'ARN School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t, public.modules m
where t.id = 'dc200000-0000-0000-0000-000000000001'
  and m.slug = 'examinations';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('dc300000-0000-0000-0000-000000000001', 'dc100000-0000-0000-0000-000000000001', 'arn-teacher@example.test', 'ARN Teacher', 'active'),
  ('dc300000-0000-0000-0000-000000000002', 'dc100000-0000-0000-0000-000000000002', 'arn-admin@example.test', 'ARN Admin', 'active'),
  ('dc300000-0000-0000-0000-000000000003', 'dc100000-0000-0000-0000-000000000003', 'arn-hod@example.test', 'ARN HOD', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'dc200000-0000-0000-0000-000000000001'::uuid, 'dc300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'teacher'
union all
select 'dc200000-0000-0000-0000-000000000001'::uuid, 'dc300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator'
union all
select 'dc200000-0000-0000-0000-000000000001'::uuid, 'dc300000-0000-0000-0000-000000000003'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'hod';

insert into public.subjects (id, tenant_id, name) values
  ('dc400000-0000-0000-0000-000000000001', 'dc200000-0000-0000-0000-000000000001', 'ARN Mathematics');

insert into public.assessments (id, tenant_id, title, subject_id, duration_minutes, status, review_status) values
  ('dc500000-0000-0000-0000-000000000001', 'dc200000-0000-0000-0000-000000000001', 'ARN Mid-Term Assessment', 'dc400000-0000-0000-0000-000000000001', 60, 'draft', 'not_submitted');

-- ---------------------------------------------------------------------------
-- Submit for review - the Teacher submits their own assessment.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'dc100000-0000-0000-0000-000000000001';

create temporary table arn_submit as
select * from public.submit_assessment_for_review(
  'dc200000-0000-0000-0000-000000000001', 'arn-school', 'dc500000-0000-0000-0000-000000000001',
  (select updated_at from public.assessments where id = 'dc500000-0000-0000-0000-000000000001')
);

reset role;

select is(
  (select id from arn_submit), 'dc500000-0000-0000-0000-000000000001'::uuid,
  'submitting for review succeeds and returns the assessment id'
);

select is(
  (select review_status from public.assessments where id = 'dc500000-0000-0000-0000-000000000001'),
  'pending_review',
  'the assessment is now pending_review'
);

-- ---------------------------------------------------------------------------
-- Notification fan-out: both reviewers notified, submitter is not.
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::integer from public.notifications
    where tenant_id = 'dc200000-0000-0000-0000-000000000001'
      and related_entity_type = 'assessment'
      and related_entity_id = 'dc500000-0000-0000-0000-000000000001'
  ),
  2,
  'exactly 2 notifications were created - one per reviewer, none for the submitter'
);

select is(
  (
    select count(*)::integer from public.notifications
    where tenant_id = 'dc200000-0000-0000-0000-000000000001'
      and related_entity_id = 'dc500000-0000-0000-0000-000000000001'
      and recipient_profile_id = 'dc300000-0000-0000-0000-000000000002'
      and category = 'examination'
  ),
  1,
  'the School Administrator was notified, category = examination'
);

select is(
  (
    select count(*)::integer from public.notifications
    where tenant_id = 'dc200000-0000-0000-0000-000000000001'
      and related_entity_id = 'dc500000-0000-0000-0000-000000000001'
      and recipient_profile_id = 'dc300000-0000-0000-0000-000000000003'
      and category = 'examination'
  ),
  1,
  'the HOD was notified, category = examination'
);

select is(
  (
    select count(*)::integer from public.notifications
    where tenant_id = 'dc200000-0000-0000-0000-000000000001'
      and related_entity_id = 'dc500000-0000-0000-0000-000000000001'
      and recipient_profile_id = 'dc300000-0000-0000-0000-000000000001'
  ),
  0,
  'the submitting Teacher was NOT notified about their own submission'
);

select * from finish();

rollback;
