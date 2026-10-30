begin;
select plan(40);

select has_table('public','admissions_conversions','conversion lineage table exists');
select has_column('public','admissions_conversions','conversion_snapshot','lineage stores conversion snapshot');
select policies_are('public','admissions_conversions',array['admissions_conversions_select_converters'],'lineage has narrow read policy');
select ok(has_function_privilege('authenticated','public.convert_admissions_prospect(uuid,text,uuid,timestamptz,jsonb)','execute'),'authenticated can invoke conversion RPC');
select ok(not has_function_privilege('anon','public.convert_admissions_prospect(uuid,text,uuid,timestamptz,jsonb)','execute'),'anon cannot invoke conversion RPC');
select ok(not has_table_privilege('authenticated','public.admissions_conversions','insert,update,delete'),'authenticated has no direct lineage DML');
select ok(exists(select 1 from public.permissions where code='admissions.conversion.manage'),'narrow conversion permission exists');
select ok(exists(select 1 from public.role_template_permissions rtp join public.role_templates rt on rt.id=rtp.role_template_id join public.permissions p on p.id=rtp.permission_id where rt.slug='admissions_officer' and p.code='admissions.conversion.manage' and rtp.granted),'admissions officer receives conversion permission');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at,raw_app_meta_data,raw_user_meta_data) values
('c5000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','conversion-admin@example.test','',now(),now(),now(),'{}','{}'),
('c5000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','conversion-other@example.test','',now(),now(),now(),'{}','{}'),
('c5000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','conversion-scoped@example.test','',now(),now(),now(),'{}','{}'),
('c5000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000000','authenticated','authenticated','conversion-reader@example.test','',now(),now(),now(),'{}','{}');
insert into public.tenants(id,slug,display_name,tenant_type,status,student_account_requirement) values
('c5100000-0000-0000-0000-000000000001','conversion-school','Conversion School','school','active','disabled'),
('c5100000-0000-0000-0000-000000000002','conversion-other','Conversion Other','school','active','disabled');
insert into public.tenant_modules(tenant_id,module_id,status)
select tenant.id,module.id,'active' from public.tenants tenant cross join public.modules module
where tenant.id in ('c5100000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000002') and module.slug in ('records','admissions');
insert into public.user_profiles(id,auth_user_id,email,display_name,status) values
('c5200000-0000-0000-0000-000000000001','c5000000-0000-0000-0000-000000000001','conversion-admin@example.test','Conversion Admin','active'),
('c5200000-0000-0000-0000-000000000002','c5000000-0000-0000-0000-000000000002','conversion-other@example.test','Conversion Other','active'),
('c5200000-0000-0000-0000-000000000003','c5000000-0000-0000-0000-000000000003','conversion-scoped@example.test','Conversion Scoped','active'),
('c5200000-0000-0000-0000-000000000004','c5000000-0000-0000-0000-000000000004','conversion-reader@example.test','Conversion Reader','active');
insert into public.memberships(tenant_id,user_profile_id,role_template_id,status,scope)
select 'c5100000-0000-0000-0000-000000000001','c5200000-0000-0000-0000-000000000001',id,'active','{}' from public.role_templates where slug='school_administrator';
insert into public.memberships(tenant_id,user_profile_id,role_template_id,status,scope)
select 'c5100000-0000-0000-0000-000000000002','c5200000-0000-0000-0000-000000000002',id,'active','{}' from public.role_templates where slug='school_administrator';
insert into public.memberships(tenant_id,user_profile_id,role_template_id,status,scope)
select 'c5100000-0000-0000-0000-000000000001','c5200000-0000-0000-0000-000000000003',id,'active','{"academicLevelIds":["c5400000-0000-0000-0000-000000000002"]}' from public.role_templates where slug='admissions_officer';
insert into public.role_template_permissions(role_template_id,permission_id,granted)
select role.id,permission.id,true from public.role_templates role cross join public.permissions permission
where role.slug='teacher' and permission.code='records.prospect.read'
on conflict (role_template_id,permission_id) do update set granted=true;
insert into public.memberships(tenant_id,user_profile_id,role_template_id,status,scope)
select 'c5100000-0000-0000-0000-000000000001','c5200000-0000-0000-0000-000000000004',id,'active','{}' from public.role_templates where slug='teacher';
insert into public.academic_levels(id,tenant_id,name,status) values
('c5400000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','JSS 1','active'),
('c5400000-0000-0000-0000-000000000002','c5100000-0000-0000-0000-000000000001','JSS 2','active'),
('c5400000-0000-0000-0000-000000000003','c5100000-0000-0000-0000-000000000002','Other Level','active');
insert into public.departments(id,tenant_id,name,status) values
('c5500000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','Science','active');
insert into public.guardians(id,tenant_id,first_name,last_name,email,status) values
('c5600000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','Ada','Parent','ada@example.test','active'),
('c5600000-0000-0000-0000-000000000002','c5100000-0000-0000-0000-000000000001','New','Guardian','new.guardian@example.test','active');
insert into public.prospects(id,tenant_id,first_name,last_name,email,phone,date_of_birth,status,eligibility_status,source_metadata) values
('c5300000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','Ayo','Balogun','ayo@example.test','08010000000','2012-01-02','accepted','eligible','{"route":"/api/public-admissions"}'),
('c5300000-0000-0000-0000-000000000002','c5100000-0000-0000-0000-000000000001','Not','Accepted','not@example.test','08020000000','2012-01-02','under_review','eligible','{"route":"/api/public-admissions"}'),
('c5300000-0000-0000-0000-000000000003','c5100000-0000-0000-0000-000000000001','Manual','Lead','manual@example.test','08030000000','2012-01-02','accepted','eligible','{}'),
('c5300000-0000-0000-0000-000000000004','c5100000-0000-0000-0000-000000000001','Missing','Phone','missing@example.test',null,'2012-01-02','accepted','eligible','{"route":"/api/public-admissions"}'),
('c5300000-0000-0000-0000-000000000005','c5100000-0000-0000-0000-000000000001','Duplicate','Number','duplicate@example.test','08050000000','2012-01-02','accepted','eligible','{"route":"/api/public-admissions"}');
insert into public.prospect_guardians(tenant_id,prospect_id,guardian_id,relationship_label,is_primary_contact) values
('c5100000-0000-0000-0000-000000000001','c5300000-0000-0000-0000-000000000001','c5600000-0000-0000-0000-000000000001','Mother',true);
insert into public.admissions_requirements(tenant_id,kind,field_key,label,is_required,sequence,status) values
('c5100000-0000-0000-0000-000000000001','field','phone','Phone number',true,1,'active');
insert into public.students(id,tenant_id,admission_number,first_name,last_name,status) values
('c5700000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','DUP-1','Existing','Student','active');

set local role authenticated;
select throws_ok($$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000001',now(),'{}')$$,'P0001','UNAUTHORIZED','unauthenticated caller is rejected');
set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000001';
select ok(public.has_tenant_permission('c5100000-0000-0000-0000-000000000001','admissions.conversion.manage'),'manager has conversion permission');
set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000004';
select throws_ok($$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000001',now(),'{"academic_level_id":"c5400000-0000-0000-0000-000000000001"}')$$,'P0001','FORBIDDEN','prospect reader without conversion permission is rejected');
set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000001';
select updated_at prospect_updated_at from public.prospects where id='c5300000-0000-0000-0000-000000000001' \gset
select conversion_id,student_id,prospect_id,already_converted from public.convert_admissions_prospect(
  'c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000001',:'prospect_updated_at'::timestamptz,
  '{"admission_number":"NEW-1","gender":"male","academic_level_id":"c5400000-0000-0000-0000-000000000001","department_id":"c5500000-0000-0000-0000-000000000001","request_account":false}'
) \gset
select isnt(:'student_id'::uuid,null,'accepted complete prospect creates student');
select is((select status from public.prospects where id='c5300000-0000-0000-0000-000000000001'),'converted','prospect becomes converted');
select is((select first_name||' '||last_name from public.students where id=:'student_id'::uuid),'Ayo Balogun','student inherits prospect identity');
select is((select academic_level_id from public.students where id=:'student_id'::uuid),'c5400000-0000-0000-0000-000000000001'::uuid,'student receives selected placement');
select is((select count(*)::integer from public.student_guardians where student_id=:'student_id'::uuid),1,'guardian links are copied');
select is((select relationship_label from public.student_guardians where student_id=:'student_id'::uuid),'Mother','guardian relationship is preserved');
select is((select count(*)::integer from public.prospect_guardians where prospect_id='c5300000-0000-0000-0000-000000000001'),1,'prospect guardian history remains');
select is((select count(*)::integer from public.admissions_conversions where prospect_id='c5300000-0000-0000-0000-000000000001'),1,'one lineage row links records');
select is((select count(*)::integer from public.audit_events where entity_id in ('c5300000-0000-0000-0000-000000000001'::uuid,:'student_id'::uuid) and action in ('admissions.prospect_converted','records.student.created_from_prospect')),2,'linked prospect and student audits are atomic');
select already_converted repeat_already, student_id repeat_student_id from public.convert_admissions_prospect(
  'c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000001','2000-01-01'::timestamptz,
  '{"academic_level_id":"c5400000-0000-0000-0000-000000000001"}'
) \gset
select ok(:'repeat_already'::boolean and :'repeat_student_id'::uuid=:'student_id'::uuid,'repeat conversion returns existing durable outcome');
select is((select count(*)::integer from public.students where first_name='Ayo' and tenant_id='c5100000-0000-0000-0000-000000000001'),1,'repeat conversion creates no duplicate student');
reset role;
select throws_ok($$update public.prospects set status='accepted' where id='c5300000-0000-0000-0000-000000000001'$$,'P0001','PROSPECT_ALREADY_CONVERTED','converted prospect cannot be reopened');
select throws_ok($$delete from public.prospects where id='c5300000-0000-0000-0000-000000000001'$$,'P0001','PROSPECT_ALREADY_CONVERTED','converted prospect cannot be deleted');
select throws_ok($$insert into public.prospect_guardians(tenant_id,prospect_id,guardian_id,relationship_label) values ('c5100000-0000-0000-0000-000000000001','c5300000-0000-0000-0000-000000000001','c5600000-0000-0000-0000-000000000002','Guardian')$$,'P0001','PROSPECT_ALREADY_CONVERTED','converted prospect cannot gain a guardian link');
select throws_ok($$delete from public.prospect_guardians where prospect_id='c5300000-0000-0000-0000-000000000001'$$,'P0001','PROSPECT_ALREADY_CONVERTED','converted prospect cannot lose historical guardian links');
set local role authenticated; set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000001';
select updated_at nonaccepted_updated_at from public.prospects where id='c5300000-0000-0000-0000-000000000002' \gset
select throws_ok(format($fmt$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000002','%s','{"academic_level_id":"c5400000-0000-0000-0000-000000000001"}')$fmt$,:'nonaccepted_updated_at'),'P0001','PROSPECT_CONVERSION_NOT_ACCEPTED','non-accepted prospect is blocked');
select throws_ok($$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000003',now(),'{"academic_level_id":"c5400000-0000-0000-0000-000000000001"}')$$,'P0001','NOT_FOUND','manual prospect is outside admissions conversion');
select updated_at missing_updated_at from public.prospects where id='c5300000-0000-0000-0000-000000000004' \gset
select throws_ok(format($fmt$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000004','%s','{"academic_level_id":"c5400000-0000-0000-0000-000000000001"}')$fmt$,:'missing_updated_at'),'P0001','PROSPECT_CONVERSION_MISSING_REQUIRED_DATA:Phone number','missing required application data returns its exact label');
reset role;
insert into public.admissions_requirements(id,tenant_id,kind,label,is_required,sequence,status) values
('c5800000-0000-0000-0000-000000000001','c5100000-0000-0000-0000-000000000001','question','Personal statement',true,2,'active');
insert into public.admissions_application_answers(tenant_id,prospect_id,requirement_id,kind,value) values
('c5100000-0000-0000-0000-000000000001','c5300000-0000-0000-0000-000000000005','c5800000-0000-0000-0000-000000000001','document','invalid-path');
set local role authenticated; set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000001';
select throws_ok(format($fmt$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000005','%s','{"academic_level_id":"c5400000-0000-0000-0000-000000000001"}')$fmt$,(select updated_at from public.prospects where id='c5300000-0000-0000-0000-000000000005')),'P0001','PROSPECT_CONVERSION_MISSING_REQUIRED_DATA:Personal statement','wrong-kind or invalid-path answers do not satisfy conversion completeness');
reset role;
delete from public.admissions_application_answers where requirement_id='c5800000-0000-0000-0000-000000000001';
delete from public.admissions_requirements where id='c5800000-0000-0000-0000-000000000001';
set local role authenticated; set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000001';
select throws_ok($$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000005','2000-01-01'::timestamptz,'{"academic_level_id":"c5400000-0000-0000-0000-000000000001"}')$$,'P0001','CONFLICT','stale prospect version is rejected');
reset role;
update public.tenants set student_account_requirement='required' where id='c5100000-0000-0000-0000-000000000001';
set local role authenticated; set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000001';
select throws_ok(format($fmt$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000005','%s','{"academic_level_id":"c5400000-0000-0000-0000-000000000001","request_account":true}')$fmt$,(select updated_at from public.prospects where id='c5300000-0000-0000-0000-000000000005')),'P0001','PROSPECT_CONVERSION_ACCOUNT_EMAIL_REQUIRED','required student account blocks conversion without a valid email');
reset role;
update public.tenants set student_account_requirement='disabled' where id='c5100000-0000-0000-0000-000000000001';
set local role authenticated; set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000001';
select throws_ok(format($fmt$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000005','%s','{"admission_number":"DUP-1","academic_level_id":"c5400000-0000-0000-0000-000000000001"}')$fmt$,(select updated_at from public.prospects where id='c5300000-0000-0000-0000-000000000005')),'P0001','PROSPECT_CONVERSION_DUPLICATE_ADMISSION_NUMBER','duplicate admission number rolls back conversion');
select is((select status from public.prospects where id='c5300000-0000-0000-0000-000000000005'),'accepted','failed conversion leaves prospect accepted');
select is((select count(*)::integer from public.admissions_conversions where prospect_id='c5300000-0000-0000-0000-000000000005'),0,'failed conversion leaves no lineage');
select throws_ok(format($fmt$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000005','%s','{"academic_level_id":"c5400000-0000-0000-0000-000000000003"}')$fmt$,(select updated_at from public.prospects where id='c5300000-0000-0000-0000-000000000005')),'P0001','PROSPECT_CONVERSION_INVALID_PLACEMENT','cross-tenant placement is rejected');
set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000003';
select throws_ok(format($fmt$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000005','%s','{"academic_level_id":"c5400000-0000-0000-0000-000000000001"}')$fmt$,(select updated_at from public.prospects where id='c5300000-0000-0000-0000-000000000005')),'P0001','PROSPECT_CONVERSION_SCOPE_DENIED','out-of-scope placement is rejected');
reset role;
update public.memberships set scope='{}' where user_profile_id='c5200000-0000-0000-0000-000000000003';
set local role authenticated; set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000003';
select throws_ok(format($fmt$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000005','%s','{"academic_level_id":"c5400000-0000-0000-0000-000000000002"}')$fmt$,(select updated_at from public.prospects where id='c5300000-0000-0000-0000-000000000005')),'P0001','PROSPECT_CONVERSION_SCOPE_DENIED','converter without student-manage or explicit scope is rejected');
reset role;
update public.tenant_modules tm set status='inactive' from public.modules m where tm.module_id=m.id and tm.tenant_id='c5100000-0000-0000-0000-000000000001' and m.slug='admissions';
set local role authenticated; set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000001';
select throws_ok($$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000005',now(),'{"academic_level_id":"c5400000-0000-0000-0000-000000000001"}')$$,'P0001','MODULE_DISABLED','disabled admissions module blocks conversion');
reset role;
update public.tenant_modules tm set status=case when m.slug='admissions' then 'active' else 'inactive' end from public.modules m where tm.module_id=m.id and tm.tenant_id='c5100000-0000-0000-0000-000000000001' and m.slug in ('admissions','records');
set local role authenticated; set local "request.jwt.claim.sub"='c5000000-0000-0000-0000-000000000001';
select throws_ok($$select * from public.convert_admissions_prospect('c5100000-0000-0000-0000-000000000001','conversion-school','c5300000-0000-0000-0000-000000000005',now(),'{"academic_level_id":"c5400000-0000-0000-0000-000000000001"}')$$,'P0001','MODULE_DISABLED','disabled Records module blocks conversion');

select * from finish();
rollback;
