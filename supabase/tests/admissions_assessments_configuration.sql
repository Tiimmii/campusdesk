begin;
select plan(40);

select has_table('public', 'admissions_assessments', 'assessment table exists');
select policies_are('public', 'admissions_assessments', array['admissions_assessments_select_permitted'], 'assessment table has one read-only RLS policy');
select ok(has_function_privilege('authenticated', 'public.create_admissions_assessment(uuid,text,uuid,jsonb)', 'execute'), 'authenticated can invoke create RPC');
select ok(has_function_privilege('authenticated', 'public.update_admissions_assessment(uuid,text,uuid,uuid,timestamptz,jsonb)', 'execute'), 'authenticated can invoke update RPC');
select ok(has_function_privilege('authenticated', 'public.cancel_admissions_assessment(uuid,text,uuid,uuid,timestamptz)', 'execute'), 'authenticated can invoke narrow cancel RPC');
select ok(not has_function_privilege('anon', 'public.create_admissions_assessment(uuid,text,uuid,jsonb)', 'execute'), 'anon cannot invoke create RPC');
select ok(not has_table_privilege('authenticated', 'public.admissions_assessments', 'insert,update,delete'), 'authenticated has no direct assessment DML');
select has_column('public', 'admissions_application_completeness', 'assessment_states', 'review projection exposes retained assessment states');
select ok(exists(select 1 from pg_policies where schemaname='public' and tablename='academic_sessions' and policyname='academic_sessions_select_admissions_review'), 'reviewers receive academic session label access');
select ok(exists(select 1 from pg_policies where schemaname='public' and tablename='academic_terms' and policyname='academic_terms_select_admissions_review'), 'reviewers receive academic term label access');
select ok(exists(select 1 from pg_policies where schemaname='public' and tablename='academic_levels' and policyname='academic_levels_select_admissions_review'), 'reviewers receive academic level label access');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data) values
('b4000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','assessment-admin@example.test','',now(),now(),now(),'{}','{}'),
('b4000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','assessment-other@example.test','',now(),now(),now(),'{}','{}'),
('b4000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','assessment-teacher@example.test','',now(),now(),now(),'{}','{}');
insert into public.tenants(id,slug,display_name,tenant_type,status) values
('b4100000-0000-0000-0000-000000000001','assessment-school','Assessment School','school','active'),
('b4100000-0000-0000-0000-000000000002','assessment-other','Assessment Other','school','active');
insert into public.tenant_modules(tenant_id,module_id,status)
select t.id,m.id,'active' from public.tenants t cross join public.modules m
where t.id in ('b4100000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000002') and m.slug in ('records','admissions');
insert into public.user_profiles(id,auth_user_id,email,display_name,status) values
('b4200000-0000-0000-0000-000000000001','b4000000-0000-0000-0000-000000000001','assessment-admin@example.test','Assessment Admin','active'),
('b4200000-0000-0000-0000-000000000002','b4000000-0000-0000-0000-000000000002','assessment-other@example.test','Assessment Other','active'),
('b4200000-0000-0000-0000-000000000003','b4000000-0000-0000-0000-000000000003','assessment-teacher@example.test','Assessment Teacher','active');
insert into public.role_templates(id,slug,display_name,template_scope,is_system_template,is_assignable)
values ('b4700000-0000-0000-0000-000000000001','assessment_reader','Assessment Reader','tenant',false,true);
insert into public.role_template_permissions(role_template_id,permission_id,granted)
select 'b4700000-0000-0000-0000-000000000001',id,true
from public.permissions where code='records.prospect.read';
insert into public.memberships(tenant_id,user_profile_id,role_template_id,status)
select 'b4100000-0000-0000-0000-000000000001','b4200000-0000-0000-0000-000000000001',id,'active' from public.role_templates where slug='school_administrator';
insert into public.memberships(tenant_id,user_profile_id,role_template_id,status)
select 'b4100000-0000-0000-0000-000000000002','b4200000-0000-0000-0000-000000000002',id,'active' from public.role_templates where slug='school_administrator';
insert into public.memberships(tenant_id,user_profile_id,role_template_id,status)
values ('b4100000-0000-0000-0000-000000000001','b4200000-0000-0000-0000-000000000003','b4700000-0000-0000-0000-000000000001','active');
insert into public.prospects(id,tenant_id,first_name,last_name,source_metadata) values
('b4300000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000001','Public','Applicant','{"route":"/api/public-admissions"}'),
('b4300000-0000-0000-0000-000000000002','b4100000-0000-0000-0000-000000000001','Manual','Prospect','{}'),
('b4300000-0000-0000-0000-000000000003','b4100000-0000-0000-0000-000000000002','Other','Applicant','{"route":"/api/public-admissions"}');
insert into public.academic_sessions(id,tenant_id,name,status) values
('b4400000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000001','2026/27','active'),
('b4400000-0000-0000-0000-000000000003','b4100000-0000-0000-0000-000000000001','2027/28','active'),
('b4400000-0000-0000-0000-000000000002','b4100000-0000-0000-0000-000000000002','Other Session','active');
insert into public.academic_terms(id,tenant_id,session_id,name,sequence,status) values
('b4500000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000001','b4400000-0000-0000-0000-000000000001','First',1,'active'),
('b4500000-0000-0000-0000-000000000003','b4100000-0000-0000-0000-000000000001','b4400000-0000-0000-0000-000000000003','Later First',1,'active');
insert into public.academic_levels(id,tenant_id,name,status) values
('b4600000-0000-0000-0000-000000000001','b4100000-0000-0000-0000-000000000001','JSS 1','active');

select throws_ok(
  $$insert into public.admissions_assessments(tenant_id,prospect_id,title) values ('b4100000-0000-0000-0000-000000000001','b4300000-0000-0000-0000-000000000003','Cross-tenant direct write')$$,
  '23503', null, 'tenant-qualified prospect foreign key rejects trusted cross-tenant writes'
);

set local role authenticated;
select throws_ok($$select * from public.create_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000001','{"title":"Entrance test"}')$$,'P0001','UNAUTHORIZED','unauthenticated caller is rejected');
set local "request.jwt.claim.sub"='b4000000-0000-0000-0000-000000000001';
select ok(public.has_tenant_permission('b4100000-0000-0000-0000-000000000001','records.prospect.manage'),'manager fixture has prospect manage permission');
select id assessment_id from public.create_admissions_assessment(
  'b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000001',
  '{"title":"Entrance test","status":"scheduled","scheduled_at":"2026-08-01T09:00:00Z","academic_session_id":"b4400000-0000-0000-0000-000000000001","academic_term_id":"b4500000-0000-0000-0000-000000000001","academic_level_id":"b4600000-0000-0000-0000-000000000001"}'
) \gset
select isnt(:'assessment_id'::uuid,null,'manager creates a scheduled assessment');
select updated_at assessment_updated_at from public.admissions_assessments where id=:'assessment_id'::uuid \gset
select is((select count(*)::integer from public.audit_events where entity_id=:'assessment_id'::uuid and action='admissions_assessment.created'),1,'create writes one atomic audit event');
select ok((select assessment_states @> array['scheduled'] from public.admissions_application_completeness where prospect_id='b4300000-0000-0000-0000-000000000001'),'review projection reflects scheduled assessment');
select throws_ok($$select * from public.create_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000002','{"title":"Manual lead"}')$$,'P0001','NOT_FOUND','non-public prospect is rejected');
select throws_ok($$select * from public.create_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000003','{"title":"Other tenant"}')$$,'P0001','NOT_FOUND','cross-tenant prospect is rejected');
select throws_ok($$select * from public.create_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000001','{"title":"Bad context","academic_session_id":"b4400000-0000-0000-0000-000000000002"}')$$,'P0001','INVALID_ACADEMIC_CONTEXT','cross-tenant academic context is rejected');
select throws_ok($$select * from public.create_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000001','{"title":"Term without session","academic_term_id":"b4500000-0000-0000-0000-000000000001"}')$$,'P0001','INVALID_ACADEMIC_CONTEXT','an academic term requires its session');
select throws_ok($$select * from public.create_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000001','{"title":"Mismatched term","academic_session_id":"b4400000-0000-0000-0000-000000000001","academic_term_id":"b4500000-0000-0000-0000-000000000003"}')$$,'P0001','INVALID_ACADEMIC_CONTEXT','an academic term must belong to its selected session');
select throws_ok($$select * from public.create_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000001','{"title":"No result","status":"completed"}')$$,'P0001','INVALID_ASSESSMENT_TRANSITION','new assessments must begin in the scheduled state');
select throws_ok(
  format($fmt$select * from public.update_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','%s'::uuid,'b4300000-0000-0000-0000-000000000001','%s'::timestamptz,'{"title":"Entrance test","status":"completed","score":80,"maximum_score":50}')$fmt$, :'assessment_id', :'assessment_updated_at'),
  '23514', null, 'score above maximum is rejected'
);
select id from public.update_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school',:'assessment_id'::uuid,'b4300000-0000-0000-0000-000000000001',:'assessment_updated_at'::timestamptz,'{"title":"Entrance test","status":"completed","score":42,"maximum_score":50,"outcome_reference":"Passed","academic_session_id":"b4400000-0000-0000-0000-000000000001","academic_term_id":"b4500000-0000-0000-0000-000000000001","academic_level_id":"b4600000-0000-0000-0000-000000000001"}') \gset
select is((select status from public.admissions_assessments where id=:'assessment_id'::uuid),'completed','assessment outcome updates');
select is((select count(*)::integer from public.audit_events where entity_id=:'assessment_id'::uuid and action='admissions_assessment.updated'),1,'update writes one atomic audit event');
select throws_ok(
  format($fmt$select * from public.update_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','%s'::uuid,'b4300000-0000-0000-0000-000000000001','%s'::timestamptz,'{"title":"Reopen","status":"scheduled"}')$fmt$, :'assessment_id', :'assessment_updated_at'),
  'P0001', 'INVALID_ASSESSMENT_TRANSITION', 'a completed assessment cannot be reopened'
);
select id cancel_assessment_id from public.create_admissions_assessment(
  'b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000001',
  '{"title":"Interview","status":"scheduled"}'
) \gset
select updated_at cancel_updated_at from public.admissions_assessments where id=:'cancel_assessment_id'::uuid \gset
select throws_ok(
  format($fmt$select * from public.update_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','%s'::uuid,'b4300000-0000-0000-0000-000000000001','2000-01-01T00:00:00Z'::timestamptz,'{"title":"Stale edit","status":"scheduled"}')$fmt$, :'cancel_assessment_id'),
  'P0001', 'CONFLICT', 'a stale assessment edit cannot overwrite newer data'
);
select id from public.cancel_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school',:'cancel_assessment_id'::uuid,'b4300000-0000-0000-0000-000000000001',:'cancel_updated_at'::timestamptz) \gset
select is((select status from public.admissions_assessments where id=:'cancel_assessment_id'::uuid),'cancelled','narrow cancel transition preserves the assessment history');
select is((select count(*)::integer from public.audit_events where entity_id=:'cancel_assessment_id'::uuid and action='admissions_assessment.cancelled'),1,'cancel transition writes a distinct atomic cancellation audit event');
select throws_ok(
  format($fmt$select * from public.cancel_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','%s'::uuid,'b4300000-0000-0000-0000-000000000001','%s'::timestamptz)$fmt$, :'cancel_assessment_id', :'cancel_updated_at'),
  'P0001', 'INVALID_ASSESSMENT_TRANSITION', 'a cancelled assessment cannot be cancelled twice'
);
select ok((select assessment_states @> array['completed','cancelled'] from public.admissions_application_completeness where prospect_id='b4300000-0000-0000-0000-000000000001'),'review projection retains every assessment state for any-match filtering');
set local "request.jwt.claim.sub"='b4000000-0000-0000-0000-000000000002';
select is((select count(*)::integer from public.admissions_assessments where tenant_id='b4100000-0000-0000-0000-000000000001'),0,'cross-tenant reader sees no assessments');
set local "request.jwt.claim.sub"='b4000000-0000-0000-0000-000000000003';
select is((select count(*)::integer from public.admissions_assessments),2,'read-only prospect reviewer can see retained assessment history');
select is((select count(*)::integer from public.academic_sessions),1,'read-only reviewer sees only academic labels linked to visible assessments');
select throws_ok($$select * from public.create_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000001','{"title":"Teacher attempt"}')$$,'P0001','FORBIDDEN','actor without manage permission cannot mutate');
reset role;
update public.tenant_modules tm set status='inactive' from public.modules m where tm.module_id=m.id and tm.tenant_id='b4100000-0000-0000-0000-000000000001' and m.slug='records';
set local role authenticated; set local "request.jwt.claim.sub"='b4000000-0000-0000-0000-000000000001';
select is((select count(*)::integer from public.admissions_assessments),0,'disabled records module hides assessments');
select throws_ok($$select * from public.create_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000001','{"title":"Blocked"}')$$,'P0001','MODULE_DISABLED','disabled records module blocks mutation');
reset role;
update public.tenant_modules tm set status='active' from public.modules m where tm.module_id=m.id and tm.tenant_id='b4100000-0000-0000-0000-000000000001' and m.slug='records';
update public.tenant_modules tm set status='inactive' from public.modules m where tm.module_id=m.id and tm.tenant_id='b4100000-0000-0000-0000-000000000001' and m.slug='admissions';
set local role authenticated; set local "request.jwt.claim.sub"='b4000000-0000-0000-0000-000000000001';
select is((select count(*)::integer from public.admissions_assessments),0,'disabled admissions module hides assessments');
select throws_ok($$select * from public.create_admissions_assessment('b4100000-0000-0000-0000-000000000001','assessment-school','b4300000-0000-0000-0000-000000000001','{"title":"Blocked"}')$$,'P0001','MODULE_DISABLED','disabled admissions module blocks mutation');

select * from finish();
rollback;
