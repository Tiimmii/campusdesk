-- Live user follow-up (2026-09-05): review_assessment (000167) now notifies
-- the assessment's creator when a decision is actually made - approved or
-- sent back for changes - mirroring resolve_role_template_change's own
-- already-shipped "notify the original actor on both outcomes" pattern
-- (000164). Companion to assessment_review_notifications.sql, which covers
-- the SUBMIT-time fan-out to reviewers; this covers the RESOLVE-time
-- notification back to the creator.
--
-- Fixtures: one tenant (examinations module active), a Teacher (creator,
-- created_by_profile_id set) and a School Administrator (reviewer, holds
-- .approve), unrestricted scope so has_assessment_scope passes trivially.
-- Two separate pending_review assessments (one per decision, since
-- resolving moves review_status away from pending_review) plus a third
-- whose creator IS the reviewer, to check the self-notification guard.

begin;

select plan(6);

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('de100000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'arrn-teacher@example.test', '', now(), now(), now(), '{}', '{}'),
  ('de100000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'arrn-admin@example.test', '', now(), now(), now(), '{}', '{}');

insert into public.tenants (id, slug, display_name, tenant_type, status) values
  ('de200000-0000-0000-0000-000000000001', 'arrn-school', 'ARRN School', 'school', 'active');

insert into public.tenant_modules (tenant_id, module_id, status)
select t.id, m.id, 'active'
from public.tenants t, public.modules m
where t.id = 'de200000-0000-0000-0000-000000000001'
  and m.slug = 'examinations';

insert into public.user_profiles (id, auth_user_id, email, display_name, status) values
  ('de300000-0000-0000-0000-000000000001', 'de100000-0000-0000-0000-000000000001', 'arrn-teacher@example.test', 'ARRN Teacher', 'active'),
  ('de300000-0000-0000-0000-000000000002', 'de100000-0000-0000-0000-000000000002', 'arrn-admin@example.test', 'ARRN Admin', 'active');

insert into public.memberships (tenant_id, user_profile_id, role_template_id, status, scope)
select 'de200000-0000-0000-0000-000000000001'::uuid, 'de300000-0000-0000-0000-000000000001'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'teacher'
union all
select 'de200000-0000-0000-0000-000000000001'::uuid, 'de300000-0000-0000-0000-000000000002'::uuid, rt.id, 'active', '"*"'::jsonb
from public.role_templates rt where rt.slug = 'school_administrator';

insert into public.subjects (id, tenant_id, name) values
  ('de400000-0000-0000-0000-000000000001', 'de200000-0000-0000-0000-000000000001', 'ARRN Mathematics');

-- One assessment per case: approve, request-changes, and self-created (to
-- check the self-notification guard) - all already pending_review.
insert into public.assessments (id, tenant_id, title, subject_id, duration_minutes, status, review_status, created_by_profile_id) values
  ('de500000-0000-0000-0000-000000000001', 'de200000-0000-0000-0000-000000000001', 'ARRN Approve Case', 'de400000-0000-0000-0000-000000000001', 60, 'draft', 'pending_review', 'de300000-0000-0000-0000-000000000001'),
  ('de500000-0000-0000-0000-000000000002', 'de200000-0000-0000-0000-000000000001', 'ARRN Changes-Requested Case', 'de400000-0000-0000-0000-000000000001', 60, 'draft', 'pending_review', 'de300000-0000-0000-0000-000000000001'),
  ('de500000-0000-0000-0000-000000000003', 'de200000-0000-0000-0000-000000000001', 'ARRN Self-Created Case', 'de400000-0000-0000-0000-000000000001', 60, 'draft', 'pending_review', 'de300000-0000-0000-0000-000000000002');

-- ---------------------------------------------------------------------------
-- Approve - the creator is notified, category = examination.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'de100000-0000-0000-0000-000000000002';

select public.review_assessment(
  'de200000-0000-0000-0000-000000000001', 'arrn-school', 'de500000-0000-0000-0000-000000000001',
  (select updated_at from public.assessments where id = 'de500000-0000-0000-0000-000000000001'),
  'approved', null
);

reset role;

select is(
  (
    select count(*)::integer from public.notifications
    where tenant_id = 'de200000-0000-0000-0000-000000000001'
      and related_entity_type = 'assessment'
      and related_entity_id = 'de500000-0000-0000-0000-000000000001'
      and recipient_profile_id = 'de300000-0000-0000-0000-000000000001'
      and category = 'examination'
  ),
  1,
  'the creator is notified once their assessment is approved, category = examination'
);

select is(
  (
    select title from public.notifications
    where related_entity_id = 'de500000-0000-0000-0000-000000000001'
  ),
  'Your assessment was approved',
  'the approval notification has an outcome-specific title'
);

-- ---------------------------------------------------------------------------
-- Request changes - the creator is notified too, with the review notes
-- folded into the notification body.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'de100000-0000-0000-0000-000000000002';

select public.review_assessment(
  'de200000-0000-0000-0000-000000000001', 'arrn-school', 'de500000-0000-0000-0000-000000000002',
  (select updated_at from public.assessments where id = 'de500000-0000-0000-0000-000000000002'),
  'changes_requested', 'Fix question 3.'
);

reset role;

select is(
  (
    select count(*)::integer from public.notifications
    where tenant_id = 'de200000-0000-0000-0000-000000000001'
      and related_entity_id = 'de500000-0000-0000-0000-000000000002'
      and recipient_profile_id = 'de300000-0000-0000-0000-000000000001'
      and category = 'examination'
  ),
  1,
  'the creator is notified once changes are requested on their assessment too'
);

select is(
  (
    select body like '%Fix question 3.%' from public.notifications
    where related_entity_id = 'de500000-0000-0000-0000-000000000002'
  ),
  true,
  'the changes-requested notification includes the actual review notes'
);

-- ---------------------------------------------------------------------------
-- Self-notification guard: a reviewer resolving their OWN assessment
-- (creator = actor) does not notify themselves.
-- ---------------------------------------------------------------------------

set local role authenticated;
set local "request.jwt.claim.sub" = 'de100000-0000-0000-0000-000000000002';

select public.review_assessment(
  'de200000-0000-0000-0000-000000000001', 'arrn-school', 'de500000-0000-0000-0000-000000000003',
  (select updated_at from public.assessments where id = 'de500000-0000-0000-0000-000000000003'),
  'approved', null
);

reset role;

select is(
  (
    select count(*)::integer from public.notifications
    where tenant_id = 'de200000-0000-0000-0000-000000000001'
      and related_entity_id = 'de500000-0000-0000-0000-000000000003'
  ),
  0,
  'a reviewer resolving their OWN assessment does not notify themselves'
);

-- ---------------------------------------------------------------------------
-- Sanity: exactly 2 notifications total across the whole suite (approve +
-- changes-requested cases only - the self-created case created none).
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::integer from public.notifications
    where tenant_id = 'de200000-0000-0000-0000-000000000001'
  ),
  2,
  'exactly 2 notifications exist in total across this suite'
);

select * from finish();

rollback;
