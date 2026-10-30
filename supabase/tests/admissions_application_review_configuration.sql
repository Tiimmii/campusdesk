begin;
select plan(14);

select ok(to_regclass('public.admissions_application_completeness') is not null, 'completeness view exists');
select ok(exists(select 1 from information_schema.columns where table_schema='public' and table_name='admissions_application_completeness' and column_name='prospect_id'), 'view exposes prospect_id');
select ok(exists(select 1 from information_schema.columns where table_schema='public' and table_name='admissions_application_completeness' and column_name='missing_required_count'), 'view exposes missing count');
select ok(exists(select 1 from information_schema.columns where table_schema='public' and table_name='admissions_application_completeness' and column_name='required_count'), 'view exposes required count');
select ok(exists(select 1 from information_schema.columns where table_schema='public' and table_name='admissions_application_completeness' and column_name='answered_required_count'), 'view exposes answered count');
select ok((select viewowner=current_user from pg_views where schemaname='public' and viewname='admissions_application_completeness'), 'migration owner owns the view');
select ok(has_table_privilege('authenticated', 'public.admissions_application_completeness', 'select') and not has_table_privilege('authenticated', 'public.admissions_application_completeness', 'insert,update,delete,truncate,references,trigger'), 'authenticated receives select only');

insert into auth.users (id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data) values
('a9000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','review-admin@example.test','',now(),now(),now(),'{}','{}'),
('a9000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','review-other@example.test','',now(),now(),now(),'{}','{}');
insert into public.tenants(id,slug,display_name,tenant_type,status) values
('a9100000-0000-0000-0000-000000000001','review-school','Review School','school','active'),
('a9100000-0000-0000-0000-000000000002','review-other','Review Other','school','active');
insert into public.tenant_modules(tenant_id,module_id,status)
select t.id,m.id,'active' from public.tenants t cross join public.modules m where t.id in ('a9100000-0000-0000-0000-000000000001','a9100000-0000-0000-0000-000000000002') and m.slug in ('records','admissions');
insert into public.user_profiles(id,auth_user_id,email,display_name,status) values
('a9200000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000001','review-admin@example.test','Review Admin','active'),
('a9200000-0000-0000-0000-000000000002','a9000000-0000-0000-0000-000000000002','review-other@example.test','Other Admin','active');
insert into public.memberships(tenant_id,user_profile_id,role_template_id,status)
select 'a9100000-0000-0000-0000-000000000001','a9200000-0000-0000-0000-000000000001',id,'active' from public.role_templates where slug='school_administrator';
insert into public.memberships(tenant_id,user_profile_id,role_template_id,status)
select 'a9100000-0000-0000-0000-000000000002','a9200000-0000-0000-0000-000000000002',id,'active' from public.role_templates where slug='school_administrator';

insert into public.admissions_requirements(id,tenant_id,kind,field_key,label,is_required,status,sequence) values
('a9300000-0000-0000-0000-000000000001','a9100000-0000-0000-0000-000000000001','field','email','Email',true,'active',0),
('a9300000-0000-0000-0000-000000000002','a9100000-0000-0000-0000-000000000001','question',null,'Why apply?',true,'active',1);
insert into public.prospects(id,tenant_id,first_name,last_name,email,source_metadata) values
('a9400000-0000-0000-0000-000000000001','a9100000-0000-0000-0000-000000000001','Zero','Answers',null,'{"route":"/api/public-admissions"}'),
('a9400000-0000-0000-0000-000000000002','a9100000-0000-0000-0000-000000000001','Some','Answers','some@example.test','{"route":"/api/public-admissions"}'),
('a9400000-0000-0000-0000-000000000003','a9100000-0000-0000-0000-000000000001','All','Answers','all@example.test','{"route":"/api/public-admissions"}'),
('a9400000-0000-0000-0000-000000000004','a9100000-0000-0000-0000-000000000001','Manual','Lead','manual@example.test','{}');
insert into public.admissions_application_answers(tenant_id,prospect_id,requirement_id,kind,value) values
('a9100000-0000-0000-0000-000000000001','a9400000-0000-0000-0000-000000000003','a9300000-0000-0000-0000-000000000002','question','Strong academics');

set local role authenticated;
set local "request.jwt.claim.sub"='a9000000-0000-0000-0000-000000000001';
select is((select missing_required_count from public.admissions_application_completeness where prospect_id='a9400000-0000-0000-0000-000000000001'),2,'zero answers has two missing items');
select is((select missing_required_count from public.admissions_application_completeness where prospect_id='a9400000-0000-0000-0000-000000000002'),1,'some answers has one missing item');
select is((select missing_required_count from public.admissions_application_completeness where prospect_id='a9400000-0000-0000-0000-000000000003'),0,'all answers is complete');
select is((select count(*)::integer from public.admissions_application_completeness where prospect_id='a9400000-0000-0000-0000-000000000004'),0,'manual prospects are excluded from the applications queue');
set local "request.jwt.claim.sub"='a9000000-0000-0000-0000-000000000002';
select is((select count(*)::integer from public.admissions_application_completeness where tenant_id='a9100000-0000-0000-0000-000000000001'),0,'cross-tenant actor sees no review rows');
reset role;
update public.tenant_modules tm set status='inactive' from public.modules m where tm.module_id=m.id and tm.tenant_id='a9100000-0000-0000-0000-000000000001' and m.slug='records';
set local role authenticated;
set local "request.jwt.claim.sub"='a9000000-0000-0000-0000-000000000001';
select is((select count(*)::integer from public.admissions_application_completeness where tenant_id='a9100000-0000-0000-0000-000000000001'),0,'disabled records module hides review rows');
reset role;
update public.tenant_modules tm set status='active' from public.modules m where tm.module_id=m.id and tm.tenant_id='a9100000-0000-0000-0000-000000000001' and m.slug='records';
update public.tenant_modules tm set status='inactive' from public.modules m where tm.module_id=m.id and tm.tenant_id='a9100000-0000-0000-0000-000000000001' and m.slug='admissions';
set local role authenticated;
set local "request.jwt.claim.sub"='a9000000-0000-0000-0000-000000000001';
select is((select count(*)::integer from public.admissions_application_completeness where tenant_id='a9100000-0000-0000-0000-000000000001'),0,'disabled admissions module hides review rows');

select * from finish();
rollback;
