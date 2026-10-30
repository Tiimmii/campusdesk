begin;

select plan(5);

select is(
  (
    select count(*)::integer
    from public.role_templates
    where slug in (
      'platform_super_admin',
      'school_administrator',
      'ict_administrator',
      'hod',
      'teacher',
      'accountant',
      'admissions_officer',
      'guidance_counselor',
      'parent_guardian',
      'student'
    )
  ),
  10,
  'all standard role templates are seeded exactly once by required slug set'
);

select is(
  (
    select count(*)::integer
    from (
      select slug
      from public.role_templates
      group by slug
      having count(*) > 1
    ) duplicate_role_templates
  ),
  0,
  'role template slugs are unique after repeatable seeding'
);

select is(
  (
    select count(*)::integer
    from public.modules
    where slug in ('platform', 'records', 'admissions', 'finance', 'examinations')
  ),
  5,
  'platform and inert future-domain module catalog rows are seeded'
);

select is(
  (
    select count(*)::integer
    from (
      select code
      from public.permissions
      group by code
      having count(*) > 1
    ) duplicate_permissions
  ),
  0,
  'permission codes are unique after repeatable seeding'
);

select is(
  (
    select count(*)::integer
    from (
      select role_template_id, permission_id
      from public.role_template_permissions
      group by role_template_id, permission_id
      having count(*) > 1
    ) duplicate_role_template_permissions
  ),
  0,
  'role-template permission mappings are unique after repeatable seeding'
);

select * from finish();

rollback;
