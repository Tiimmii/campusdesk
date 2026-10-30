-- S4-6 (Epic 3, Story 3.6): Manage student-subject enrollment.
--
-- Every attendance-recording RPC (13.1-13.4) derives a session's roster
-- purely from students.academic_level_id/department_id matching the
-- session's own level/department - there is no concept of subject
-- enrollment anywhere in this codebase. That silently assumes every
-- student in a level/department takes every subject offered there, which
-- is wrong for electives and for subjects that genuinely span more than
-- one level/department (confirmed directly with the user: a single
-- attendance_sessions row cannot represent "SS3A + SS2A together" today,
-- since it carries exactly one academic_level_id).
--
-- This migration adds:
--   1. student_subject_enrollments + a new, separate permission pair
--      (academic_structure.enrollment.read/.manage) - deliberately NOT a
--      reuse of academic_structure.manage (Scope Decision 3 of this
--      story's own file), so a school can grant "manage who's enrolled in
--      my subject" (HOD/teacher-level, ongoing) without also granting
--      subject/level/department CRUD (admin-level, occasional).
--   2. subject_roster_student_ids - one shared helper encapsulating
--      "enrolled-if-present-else-derived," replacing the inline level/
--      department check every recording RPC (and list_attendance_session)
--      used to carry its own copy of.
--   3. attendance_sessions.academic_level_id becomes nullable (a cross-
--      level enrollment-backed subject has no single "the level" to
--      store) - the unique index gains the same coalesce() treatment the
--      department_id column already had, for the same reason.
--   4. record_device_attendance needs NO signature or nullability change:
--      subject_roster_student_ids ignores its level/department arguments
--      entirely once the subject has enrollment data, so a device's own
--      fixed (always non-null) registration slot still resolves to the
--      correct enrolled roster. attendance_devices/register_attendance_
--      device/list_attendance_devices are therefore untouched.
--
-- Self-sufficiency note (matches 000168's own documented fix): migrations
-- run before supabase/seeds/001_platform_catalog.sql on a fresh reset, so
-- role_templates rows this migration's own mapping depends on are NOT
-- re-inserted here, unlike 000168 - school_administrator/ict_administrator/
-- hod/teacher were already seeded by 000168 itself (which this migration
-- runs after), so re-declaring them here would be redundant, not required.
--
-- Dev-agent fix, caught via a failing pgTAP run (not just assumed): the
-- 'platform' module row itself is ONLY ever inserted by the seed file, not
-- by any migration (confirmed via grep - 000008/000016's own academic_
-- structure.read/.manage inserts have this exact same latent gap, unnoticed
-- because the seed file's own redundant copy of those two codes papers
-- over it on every local reset). This migration's own permission insert
-- below joins on that module by slug, so on a genuinely fresh reset it
-- would silently insert ZERO rows - 'platform' wouldn't exist yet at this
-- point in the migration sequence. Self-seeding the row here (exact
-- canonical values from the seed file, same self-sufficiency pattern
-- 000168 already established for the 'attendance' module) makes this
-- migration correct standing alone, matching how a real incremental
-- production deploy (where 'platform' has existed since day one) actually
-- behaves - not dependent on the seed file ever running again afterward.
-- ---------------------------------------------------------------------------

with module_rows(slug, display_name, description, category, is_future_domain) as (
  values
    ('platform', 'Platform', 'Tenant, membership, module activation, access request, and audit foundation.', 'platform', false)
)
insert into public.modules (slug, display_name, description, category, is_future_domain)
select slug, display_name, description, category, is_future_domain
from module_rows
on conflict (slug) do update
set display_name = excluded.display_name,
    description = excluded.description,
    category = excluded.category,
    is_future_domain = excluded.is_future_domain,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- Permissions (Scope Decision 3) - module 'platform', matching academic_
-- structure.read/.manage's own module placement (000008): academic
-- structure is always-on, never gated by a toggleable module.
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('academic_structure.enrollment.read', 'platform', 'academic_structure', 'read', 'Read which students are enrolled in a tenant subject.', 'standard'),
    ('academic_structure.enrollment.manage', 'platform', 'academic_structure', 'manage', 'Enroll or unenroll students from a tenant subject.', 'sensitive')
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, m.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_rows pr
join public.modules m on m.slug = pr.module_slug
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();

-- school_administrator/ict_administrator/hod get both; teacher gets .read
-- only (Scope Decision 3) - can see who's enrolled, cannot change it.
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'academic_structure.enrollment.read', true),
    ('school_administrator', 'academic_structure.enrollment.manage', true),
    ('ict_administrator', 'academic_structure.enrollment.read', true),
    ('ict_administrator', 'academic_structure.enrollment.manage', true),
    ('hod', 'academic_structure.enrollment.read', true),
    ('hod', 'academic_structure.enrollment.manage', true),
    ('teacher', 'academic_structure.enrollment.read', true)
)
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug and rt.tenant_id is null
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- subjects_select_permitted widened (dev-agent addition, caught before
-- shipping): Scope Decision 8 puts the "Manage enrollment" action on the
-- existing Academic Structure > Subjects page, but that whole page (and
-- the subjects table's own RLS) was gated on academic_structure.read/
-- .manage alone - an HOD/teacher holding ONLY the new enrollment
-- permission pair could not reach the page or even SELECT a subject to
-- manage enrollment for. Reading the subject list is read-level
-- information (same reasoning 000087 used to widen student_accounts_
-- select_permitted) - widening SELECT alone, leaving INSERT/UPDATE
-- (subject create/edit, still academic_structure.manage-only) untouched,
-- preserves Scope Decision 3's whole point: enrollment access never
-- implies structural CRUD access.
-- ---------------------------------------------------------------------------

drop policy subjects_select_permitted on public.subjects;
create policy subjects_select_permitted
on public.subjects for select
to authenticated
using (
  public.has_tenant_permission(tenant_id, 'academic_structure.read')
  or public.has_tenant_permission(tenant_id, 'academic_structure.enrollment.read')
  or public.has_tenant_permission(tenant_id, 'academic_structure.enrollment.manage')
);

-- ---------------------------------------------------------------------------
-- has_academic_structure_enrollment_scope - byte-for-byte mirror of
-- has_student_scope/has_attendance_scope, substituting the unrestricted-
-- check permission to academic_structure.enrollment.manage. Deliberately
-- duplicated rather than generalized, matching every sibling scope helper
-- in this codebase (has_question_bank_scope, has_assessment_scope,
-- has_attendance_scope, etc. - see 000087's own comment on this).
-- ---------------------------------------------------------------------------

create or replace function public.has_academic_structure_enrollment_scope(
  target_tenant_id uuid,
  target_academic_level_id uuid,
  target_department_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.memberships m
    join public.user_profiles up on up.id = m.user_profile_id
    join public.role_templates rt on rt.id = m.role_template_id
    where m.tenant_id = target_tenant_id
      and up.auth_user_id = auth.uid()
      and up.status = 'active'
      and up.deleted_at is null
      and m.status = 'active'
      and m.deleted_at is null
      and (
        m.scope = '"*"'::jsonb
        or m.scope -> 'academicLevelIds' = 'true'::jsonb
        or m.scope -> 'departmentIds' = 'true'::jsonb
        or m.scope ->> 'academicLevelIds' = '*'
        or m.scope ->> 'departmentIds' = '*'
        or (
          m.scope -> 'academicLevelIds' is null
          and m.scope -> 'departmentIds' is null
          and exists (
            select 1
            from public.role_template_permissions rtp
            join public.permissions p on p.id = rtp.permission_id
            where rtp.role_template_id = rt.id
              and p.code = 'academic_structure.enrollment.manage'
              and rtp.granted = true
          )
        )
        or (
          target_academic_level_id is not null
          and m.scope -> 'academicLevelIds' ? target_academic_level_id::text
        )
        or (
          target_department_id is not null
          and m.scope -> 'departmentIds' ? target_department_id::text
        )
      )
  )
$$;

comment on function public.has_academic_structure_enrollment_scope(uuid, uuid, uuid)
is 'Stable RLS helper: true if the authenticated actor''s membership scope for target_tenant_id is unrestricted (requires academic_structure.enrollment.manage) or explicitly includes the target student''s academic_level_id or department_id. Mirrors has_student_scope (000018/000087).';

-- ---------------------------------------------------------------------------
-- resolve_academic_structure_enrollment_actor - mirrors resolve_attendance_
-- actor's parameterized-permission shape (not resolve_academic_structure_
-- actor's fixed-.manage shape, since this story's RPCs need both .read and
-- .manage variants). Not an RPC endpoint - no execute grant.
-- ---------------------------------------------------------------------------

create or replace function public.resolve_academic_structure_enrollment_actor(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_permission_code text
)
returns table (
  actor_profile_id uuid,
  actor_auth_user_id uuid,
  membership_id uuid,
  module_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_membership_id uuid;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null
  for update;

  if v_tenant.id is null then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, p_permission_code) then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_FORBIDDEN';
  end if;

  select m.id
  into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id
  into v_module_id
  from public.modules mo
  where mo.slug = 'platform'
    and mo.is_active = true;

  if v_module_id is null then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_AUDIT_MODULE_NOT_FOUND';
  end if;

  return query select v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id;
end;
$$;

revoke all on function public.resolve_academic_structure_enrollment_actor(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- student_subject_enrollments (Scope Decision 2) - no academic_level_id/
-- department_id of its own; a student's level/department already lives on
-- students and is irrelevant to whether they're expected for a subject.
-- ---------------------------------------------------------------------------

create table public.student_subject_enrollments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_subject_enrollments_student_subject_key unique (student_id, subject_id)
);

create index idx_student_subject_enrollments_tenant_subject on public.student_subject_enrollments (tenant_id, subject_id);
create index idx_student_subject_enrollments_tenant_student on public.student_subject_enrollments (tenant_id, student_id);

create trigger student_subject_enrollments_set_updated_at
before update on public.student_subject_enrollments
for each row execute function public.set_updated_at();

alter table public.student_subject_enrollments enable row level security;

create policy student_subject_enrollments_select_permitted
on public.student_subject_enrollments for select to authenticated
using (
  public.has_tenant_permission(tenant_id, 'academic_structure.enrollment.read')
  or public.has_tenant_permission(tenant_id, 'academic_structure.enrollment.manage')
);
revoke all on public.student_subject_enrollments from public, anon, authenticated;
grant select on public.student_subject_enrollments to authenticated;

-- ---------------------------------------------------------------------------
-- subject_roster_student_ids (Scope Decision 5) - THE shared roster-
-- derivation helper every recording RPC and list_attendance_session now
-- calls, replacing their own inline copies. Enrollment-if-present-else-
-- derived: ignores p_academic_level_id/p_department_id entirely once the
-- subject has at least one active enrollment row (so a device's fixed,
-- always non-null registration slot still resolves correctly without
-- needing its own nullability change). Internal only - not grantable
-- directly, callers reach it as the owning role from inside another
-- security definer function.
-- ---------------------------------------------------------------------------

create or replace function public.subject_roster_student_ids(
  p_tenant_id uuid,
  p_subject_id uuid,
  p_academic_level_id uuid,
  p_department_id uuid
)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select st.id
  from public.student_subject_enrollments sse
  join public.students st on st.id = sse.student_id
  where sse.tenant_id = p_tenant_id
    and sse.subject_id = p_subject_id
    and sse.status = 'active'
    and st.status = 'active'
  union all
  select st.id
  from public.students st
  where st.tenant_id = p_tenant_id
    and st.status = 'active'
    and st.academic_level_id = p_academic_level_id
    and (p_department_id is null or st.department_id = p_department_id)
    and not exists (
      select 1 from public.student_subject_enrollments e
      where e.tenant_id = p_tenant_id
        and e.subject_id = p_subject_id
        and e.status = 'active'
    )
$$;

revoke all on function public.subject_roster_student_ids(uuid, uuid, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- subject_has_enrollment (Scope Decision 7) - granted to authenticated,
-- called directly from the client as the slot picker's subject selection
-- changes (drives whether the level/department fields are shown) and from
-- the 4 recording RPCs' own "is a null level actually allowed here" guard.
--
-- Dev-agent fix caught before shipping: as first written, this took no
-- tenant-membership parameter at all - any authenticated user in ANY
-- tenant could call it with an arbitrary (p_tenant_id, p_subject_id) pair
-- and learn whether that OTHER tenant's subject uses enrollment-based
-- rostering, a real (if minor) tenant-isolation leak. is_active_member_of_
-- tenant (000001) is the same lightweight "no specific permission
-- required, just tenant membership" gate used elsewhere for broadly-
-- callable booleans - fails closed (returns false) rather than raising,
-- so every existing call site (including the 4 recording RPCs, whose
-- actor is already a verified member by the time they call this) keeps
-- working unchanged.
-- ---------------------------------------------------------------------------

create or replace function public.subject_has_enrollment(
  p_tenant_id uuid,
  p_subject_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_active_member_of_tenant(p_tenant_id) and exists (
    select 1 from public.student_subject_enrollments e
    where e.tenant_id = p_tenant_id
      and e.subject_id = p_subject_id
      and e.status = 'active'
  )
$$;

revoke all on function public.subject_has_enrollment(uuid, uuid) from public, anon, authenticated;
grant execute on function public.subject_has_enrollment(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- enroll_student_in_subject - Task 1, Subtask 1.4. Idempotent re-enroll
-- (upsert, not an error) - mirrors enroll_student_fingerprint's
-- authorization shape, not its "second enrollment blocked" rule (that
-- rule is specific to fingerprints having exactly one active template;
-- enrollment rows have no such constraint).
-- ---------------------------------------------------------------------------

create or replace function public.enroll_student_in_subject(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_subject_id uuid
)
returns table (student_id uuid, subject_id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_student public.students%rowtype;
begin
  select * into v_actor from public.resolve_academic_structure_enrollment_actor(
    p_tenant_id, p_tenant_slug, 'academic_structure.enrollment.manage'
  );

  if p_subject_id is null or not exists (
    select 1 from public.subjects s
    where s.id = p_subject_id and s.tenant_id = p_tenant_id and s.status = 'active'
  ) then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_SUBJECT_NOT_FOUND';
  end if;

  select st.* into v_student
  from public.students st
  where st.id = p_student_id
    and st.tenant_id = p_tenant_id
    and st.deleted_at is null;

  if not found then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_STUDENT_NOT_FOUND';
  end if;

  if not public.has_academic_structure_enrollment_scope(
    p_tenant_id, v_student.academic_level_id, v_student.department_id
  ) then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_FORBIDDEN';
  end if;

  insert into public.student_subject_enrollments (tenant_id, student_id, subject_id, status)
  values (p_tenant_id, p_student_id, p_subject_id, 'active')
  on conflict (student_id, subject_id)
  do update set status = 'active', updated_at = now();

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'academic_structure.student_enrolled', 'student', p_student_id, 'success', 'server_action',
    jsonb_build_object('student_id', p_student_id, 'subject_id', p_subject_id)
  );

  return query select p_student_id, p_subject_id, 'active'::text;
end;
$$;

revoke all on function public.enroll_student_in_subject(uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.enroll_student_in_subject(uuid, text, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- unenroll_student_from_subject - Task 1, Subtask 1.4. Soft (status =
-- 'inactive'), not a hard delete - the status column exists specifically
-- so a roster's history survives an unenroll, unlike fingerprint
-- enrollment's deliberate hard-delete (Scope Decision 9 of 000172, a
-- different story with a different "guarantee deletion" requirement).
-- Idempotent: no row, or an already-inactive row, both return success.
-- ---------------------------------------------------------------------------

create or replace function public.unenroll_student_from_subject(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_subject_id uuid
)
returns table (student_id uuid, subject_id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_student public.students%rowtype;
  v_updated_count integer;
begin
  select * into v_actor from public.resolve_academic_structure_enrollment_actor(
    p_tenant_id, p_tenant_slug, 'academic_structure.enrollment.manage'
  );

  select st.* into v_student
  from public.students st
  where st.id = p_student_id
    and st.tenant_id = p_tenant_id
    and st.deleted_at is null;

  if not found then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_STUDENT_NOT_FOUND';
  end if;

  if not public.has_academic_structure_enrollment_scope(
    p_tenant_id, v_student.academic_level_id, v_student.department_id
  ) then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_FORBIDDEN';
  end if;

  update public.student_subject_enrollments
  set status = 'inactive', updated_at = now()
  where tenant_id = p_tenant_id
    and student_id = p_student_id
    and subject_id = p_subject_id
    and status = 'active';

  get diagnostics v_updated_count = row_count;

  if v_updated_count = 0 then
    return query select p_student_id, p_subject_id, 'inactive'::text;
    return;
  end if;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'academic_structure.student_unenrolled', 'student', p_student_id, 'success', 'server_action',
    jsonb_build_object('student_id', p_student_id, 'subject_id', p_subject_id)
  );

  return query select p_student_id, p_subject_id, 'inactive'::text;
end;
$$;

revoke all on function public.unenroll_student_from_subject(uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.unenroll_student_from_subject(uuid, text, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- list_subject_enrollment_candidates - Task 1, Subtask 1.5. Active
-- students TENANT-WIDE (Scope Decision 2's whole point - no level/
-- department filter), each flagged already_enrolled, scoped per-candidate
-- by the actor's own has_academic_structure_enrollment_scope (mirrors
-- list_fingerprint_enrollment_candidates' own per-candidate has_student_
-- scope check).
-- ---------------------------------------------------------------------------

create or replace function public.list_subject_enrollment_candidates(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_subject_id uuid,
  p_search text
)
returns table (
  student_id uuid,
  first_name text,
  last_name text,
  admission_number text,
  already_enrolled boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_search text := nullif(trim(coalesce(p_search, '')), '');
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'academic_structure.enrollment.manage') then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_FORBIDDEN';
  end if;

  if p_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = p_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_SUBJECT_NOT_FOUND';
  end if;

  -- Escape ILIKE metacharacters (same fix list_fingerprint_enrollment_
  -- candidates' own review caught - a literal '%'/'_'/'\' in the search
  -- term must not be interpreted as a wildcard).
  if v_search is not null then
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  end if;

  return query
  select
    st.id, st.first_name, st.last_name, st.admission_number,
    (sse.id is not null and sse.status = 'active')
  from public.students st
  left join public.student_subject_enrollments sse
    on sse.tenant_id = st.tenant_id and sse.student_id = st.id and sse.subject_id = p_subject_id
  where st.tenant_id = p_tenant_id
    and st.status = 'active'
    and st.deleted_at is null
    and public.has_academic_structure_enrollment_scope(p_tenant_id, st.academic_level_id, st.department_id)
    and (
      v_search is null
      or st.first_name ilike '%' || v_search || '%' escape '\'
      or st.last_name ilike '%' || v_search || '%' escape '\'
      or st.admission_number ilike '%' || v_search || '%' escape '\'
    )
  order by st.last_name, st.first_name
  limit 25;
end;
$$;

revoke all on function public.list_subject_enrollment_candidates(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.list_subject_enrollment_candidates(uuid, text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- list_subject_enrolled_students - dev-agent addition, load-bearing for
-- Subtask 4.1's "persistent Currently enrolled (N) list" (discovered while
-- implementing the enrollment dialog - not buildable without a way to list
-- the current roster, same shape as list_fingerprint_enrollment_candidates
-- being discovered while implementing 000172's own enrollment UI).
-- .read-permitted (not .manage-only) - viewing who's enrolled is a lighter
-- action than changing it.
-- ---------------------------------------------------------------------------

create or replace function public.list_subject_enrolled_students(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_subject_id uuid
)
returns table (
  student_id uuid,
  first_name text,
  last_name text,
  admission_number text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_TENANT_NOT_ACTIVE';
  end if;

  if not (
    public.has_tenant_permission(p_tenant_id, 'academic_structure.enrollment.read')
    or public.has_tenant_permission(p_tenant_id, 'academic_structure.enrollment.manage')
  ) then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_FORBIDDEN';
  end if;

  if p_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = p_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'ACADEMIC_STRUCTURE_ENROLLMENT_SUBJECT_NOT_FOUND';
  end if;

  return query
  select st.id, st.first_name, st.last_name, st.admission_number
  from public.student_subject_enrollments sse
  join public.students st on st.id = sse.student_id
  where sse.tenant_id = p_tenant_id
    and sse.subject_id = p_subject_id
    and sse.status = 'active'
    and st.deleted_at is null
    and public.has_academic_structure_enrollment_scope(p_tenant_id, st.academic_level_id, st.department_id)
  order by st.last_name, st.first_name;
end;
$$;

revoke all on function public.list_subject_enrolled_students(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.list_subject_enrolled_students(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Task 2: attendance_sessions.academic_level_id becomes nullable (Scope
-- Decision 6). The unique index gains the same coalesce() treatment
-- department_id already had.
-- ---------------------------------------------------------------------------

alter table public.attendance_sessions alter column academic_level_id drop not null;

drop index public.idx_attendance_sessions_unique_slot;
create unique index idx_attendance_sessions_unique_slot on public.attendance_sessions (
  tenant_id, subject_id,
  coalesce(academic_level_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
  session_date
);

-- ---------------------------------------------------------------------------
-- record_attendance - re-derives the roster via subject_roster_student_ids
-- instead of its own inline level/department check. p_academic_level_id
-- may now be null, but only when the subject actually has enrollment data
-- (enforced here, not trusted from the client).
--
-- Built on top of 000174's version (NOT 000168's) - 000174 (Story 13.6)
-- added the pre-write-status capture + notify_attendance_absence call on
-- a genuine transition into 'absent'; a create-or-replace starting from
-- 000168's original body would have silently deleted that notification
-- hook. Caught via the attendance_notifications.sql pgTAP suite regressing
-- (10 failed assertions) before this migration was treated as done -
-- every create-or-replace of a shared RPC in this codebase must be built
-- on its most RECENT prior definition, not just the one a story's own Dev
-- Notes happened to point at.
-- ---------------------------------------------------------------------------

create or replace function public.record_attendance(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_subject_id uuid,
  p_academic_level_id uuid,
  p_department_id uuid,
  p_session_date date,
  p_entries jsonb
)
returns table (attendance_session_id uuid, recorded_count integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_session_id uuid;
  v_entry jsonb;
  v_student_id uuid;
  v_status text;
  v_previous_status text;
  v_recorded_count integer := 0;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.manage');

  if p_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = p_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_SUBJECT';
  end if;

  if p_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = p_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_academic_level_id is null and not public.subject_has_enrollment(p_tenant_id, p_subject_id) then
    raise exception 'ATTENDANCE_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_department_id is not null and not exists (
    select 1 from public.departments d where d.id = p_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_DEPARTMENT';
  end if;

  if not public.has_attendance_scope(p_tenant_id, p_academic_level_id, p_department_id) then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  if p_session_date is null then
    raise exception 'ATTENDANCE_SESSION_DATE_REQUIRED';
  end if;

  if p_session_date > current_date then
    raise exception 'ATTENDANCE_SESSION_DATE_IN_FUTURE';
  end if;

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) = 0 then
    raise exception 'ATTENDANCE_ENTRIES_REQUIRED';
  end if;

  insert into public.attendance_sessions (
    tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
  )
  values (
    p_tenant_id, p_subject_id, p_academic_level_id, p_department_id, p_session_date, v_actor.actor_profile_id
  )
  on conflict (
    tenant_id, subject_id,
    coalesce(academic_level_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
    session_date
  )
  do update set updated_at = now()
  returning attendance_sessions.id into v_session_id;

  for v_entry in
    select distinct on (elem->>'studentId') elem
    from jsonb_array_elements(p_entries) with ordinality as t(elem, ord)
    order by elem->>'studentId', ord desc
  loop
    v_student_id := nullif(v_entry->>'studentId', '')::uuid;
    v_status := v_entry->>'status';

    if v_student_id is null then
      raise exception 'ATTENDANCE_INVALID_ENTRY_STUDENT';
    end if;

    if v_status is null or v_status not in ('present', 'absent', 'late') then
      raise exception 'ATTENDANCE_INVALID_ENTRY_STATUS';
    end if;

    -- Roster validation (Story 3.6, Scope Decision 5): enrolled-if-present-
    -- else-derived, via the shared helper - no longer an inline copy.
    if not exists (
      select 1 from public.subject_roster_student_ids(p_tenant_id, p_subject_id, p_academic_level_id, p_department_id) roster_student_id
      where roster_student_id = v_student_id
    ) then
      raise exception 'ATTENDANCE_STUDENT_NOT_IN_ROSTER';
    end if;

    -- S17-6: capture the pre-write status to detect a genuine transition
    -- INTO 'absent' - a re-save of an already-'absent' row must not
    -- re-notify (carried forward from 000174, unchanged).
    select ar.status into v_previous_status
    from public.attendance_records ar
    where ar.attendance_session_id = v_session_id and ar.student_id = v_student_id;

    insert into public.attendance_records (
      tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
    )
    values (
      p_tenant_id, v_session_id, v_student_id, v_status, 'manual', v_actor.actor_profile_id
    )
    on conflict (attendance_session_id, student_id)
    do update set
      status = excluded.status,
      recorded_by_profile_id = excluded.recorded_by_profile_id,
      updated_at = now();

    if v_status = 'absent' and v_previous_status is distinct from 'absent' then
      perform public.notify_attendance_absence(
        p_tenant_id, v_student_id, v_session_id, p_academic_level_id, p_department_id, p_session_date, v_actor.actor_profile_id
      );
    end if;

    v_recorded_count := v_recorded_count + 1;
  end loop;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'attendance.recorded', 'attendance_session', v_session_id, 'success', 'server_action',
    jsonb_build_object('attendance_session_id', v_session_id, 'entry_count', v_recorded_count)
  );

  return query select v_session_id, v_recorded_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- list_attendance_session - roster now comes from subject_roster_student_
-- ids (so the UI shows the SAME roster record_attendance will accept, not
-- a stale inline copy); session lookup uses IS NOT DISTINCT FROM for
-- null-safety now that academic_level_id can be null.
-- ---------------------------------------------------------------------------

create or replace function public.list_attendance_session(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_subject_id uuid,
  p_academic_level_id uuid,
  p_department_id uuid,
  p_session_date date
)
returns table (
  attendance_session_id uuid,
  student_id uuid,
  student_first_name text,
  student_last_name text,
  status text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_session_id uuid;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.read');

  if p_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = p_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_SUBJECT';
  end if;

  if p_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = p_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_academic_level_id is null and not public.subject_has_enrollment(p_tenant_id, p_subject_id) then
    raise exception 'ATTENDANCE_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_department_id is not null and not exists (
    select 1 from public.departments d where d.id = p_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_DEPARTMENT';
  end if;

  if not public.has_attendance_scope(p_tenant_id, p_academic_level_id, p_department_id) then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  select s.id into v_session_id
  from public.attendance_sessions s
  where s.tenant_id = p_tenant_id
    and s.subject_id = p_subject_id
    and s.academic_level_id is not distinct from p_academic_level_id
    and (
      (p_department_id is null and s.department_id is null)
      or s.department_id = p_department_id
    )
    and s.session_date = p_session_date;

  return query
  select
    v_session_id,
    st.id,
    st.first_name,
    st.last_name,
    ar.status
  from public.subject_roster_student_ids(p_tenant_id, p_subject_id, p_academic_level_id, p_department_id) roster_student_id
  join public.students st on st.id = roster_student_id
  left join public.attendance_records ar
    on ar.attendance_session_id = v_session_id
    and ar.student_id = st.id
  order by st.last_name, st.first_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- record_qr_attendance - same roster-derivation swap as record_attendance.
-- ---------------------------------------------------------------------------

create or replace function public.record_qr_attendance(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_qr_token text,
  p_subject_id uuid,
  p_academic_level_id uuid,
  p_department_id uuid,
  p_session_date date
)
returns table (
  attendance_session_id uuid,
  student_id uuid,
  student_first_name text,
  student_last_name text,
  already_recorded boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_session_id uuid;
  v_student public.students%rowtype;
  v_already_recorded boolean := false;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.manage');

  if p_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = p_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_SUBJECT';
  end if;

  if p_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = p_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_academic_level_id is null and not public.subject_has_enrollment(p_tenant_id, p_subject_id) then
    raise exception 'ATTENDANCE_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_department_id is not null and not exists (
    select 1 from public.departments d where d.id = p_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_DEPARTMENT';
  end if;

  if not public.has_attendance_scope(p_tenant_id, p_academic_level_id, p_department_id) then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  if p_session_date is null then
    raise exception 'ATTENDANCE_SESSION_DATE_REQUIRED';
  end if;

  if p_session_date > current_date then
    raise exception 'ATTENDANCE_SESSION_DATE_IN_FUTURE';
  end if;

  if p_qr_token is null or length(p_qr_token) = 0 then
    raise exception 'ATTENDANCE_QR_TOKEN_INVALID';
  end if;

  select st.* into v_student
  from public.students st
  where st.qr_token = p_qr_token
    and st.tenant_id = p_tenant_id
    and st.deleted_at is null;

  if not found then
    raise exception 'ATTENDANCE_QR_TOKEN_INVALID';
  end if;

  if not exists (
    select 1 from public.subject_roster_student_ids(p_tenant_id, p_subject_id, p_academic_level_id, p_department_id) roster_student_id
    where roster_student_id = v_student.id
  ) then
    raise exception 'ATTENDANCE_QR_STUDENT_NOT_IN_ROSTER';
  end if;

  insert into public.attendance_sessions (
    tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
  )
  values (
    p_tenant_id, p_subject_id, p_academic_level_id, p_department_id, p_session_date, v_actor.actor_profile_id
  )
  on conflict (
    tenant_id, subject_id,
    coalesce(academic_level_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
    session_date
  )
  do update set updated_at = now()
  returning attendance_sessions.id into v_session_id;

  select (ar.status = 'present') into v_already_recorded
  from public.attendance_records ar
  where ar.attendance_session_id = v_session_id
    and ar.student_id = v_student.id
  for update;

  v_already_recorded := coalesce(v_already_recorded, false);

  insert into public.attendance_records (
    tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
  )
  values (
    p_tenant_id, v_session_id, v_student.id, 'present', 'qr', v_actor.actor_profile_id
  )
  on conflict (attendance_session_id, student_id)
  do update set
    status = 'present',
    method = case
      when v_already_recorded then attendance_records.method
      else excluded.method
    end,
    recorded_by_profile_id = case
      when v_already_recorded then attendance_records.recorded_by_profile_id
      else excluded.recorded_by_profile_id
    end,
    updated_at = now();

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'attendance.recorded', 'attendance_session', v_session_id, 'success', 'server_action',
    jsonb_build_object('attendance_session_id', v_session_id, 'student_id', v_student.id, 'method', 'qr')
  );

  return query select v_session_id, v_student.id, v_student.first_name, v_student.last_name, v_already_recorded;
end;
$$;

-- ---------------------------------------------------------------------------
-- record_device_attendance - NO signature/nullability change (see this
-- migration's own header comment). Only the roster check is swapped to
-- the shared helper, for consistency/dedup - v_device.academic_level_id
-- stays whatever non-null value it was registered with; subject_roster_
-- student_ids ignores it once the device's bound subject has enrollment
-- data, so an enrollment-backed subject is already correctly served
-- without touching attendance_devices at all.
-- ---------------------------------------------------------------------------

create or replace function public.record_device_attendance(
  p_device_key text,
  p_qr_token text,
  p_event_timestamp timestamptz
)
returns table (
  attendance_session_id uuid,
  student_id uuid,
  student_first_name text,
  student_last_name text,
  already_recorded boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_dot_pos integer;
  v_public_id text;
  v_secret text;
  v_device public.attendance_devices%rowtype;
  v_student public.students%rowtype;
  v_session_id uuid;
  v_already_recorded boolean := false;
  v_module_id uuid;
  v_tenant public.tenants%rowtype;
  v_dummy_hash constant text := '$2a$06$DCq7YPn5Rq63x1Lad4cll.TV4S6ytwfsfvkgY8jIutJcO8CE0LDCe';
begin
  if p_device_key is null or p_device_key = '' then
    raise exception 'ATTENDANCE_DEVICE_KEY_INVALID';
  end if;

  v_dot_pos := position('.' in p_device_key);
  if v_dot_pos = 0 then
    raise exception 'ATTENDANCE_DEVICE_KEY_INVALID';
  end if;

  v_public_id := substring(p_device_key from 1 for v_dot_pos - 1);
  v_secret := substring(p_device_key from v_dot_pos + 1);

  select * into v_device
  from public.attendance_devices ad
  where ad.public_id = v_public_id;

  if not found then
    perform extensions.crypt(v_secret, v_dummy_hash);
    raise exception 'ATTENDANCE_DEVICE_KEY_INVALID';
  end if;

  if extensions.crypt(v_secret, v_device.secret_hash) <> v_device.secret_hash then
    raise exception 'ATTENDANCE_DEVICE_KEY_INVALID';
  end if;

  if v_device.status <> 'active' then
    raise exception 'ATTENDANCE_DEVICE_REVOKED';
  end if;

  select * into v_tenant
  from public.tenants t
  where t.id = v_device.tenant_id
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ATTENDANCE_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'ATTENDANCE_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ATTENDANCE_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(v_device.tenant_id, 'attendance') then
    raise exception 'ATTENDANCE_MODULE_DISABLED';
  end if;

  if p_event_timestamp is null then
    raise exception 'ATTENDANCE_SESSION_DATE_REQUIRED';
  end if;

  if p_event_timestamp > now() then
    raise exception 'ATTENDANCE_SESSION_DATE_IN_FUTURE';
  end if;

  if p_qr_token is null or length(p_qr_token) = 0 then
    raise exception 'ATTENDANCE_QR_TOKEN_INVALID';
  end if;

  select st.* into v_student
  from public.students st
  where st.qr_token = p_qr_token
    and st.tenant_id = v_device.tenant_id
    and st.deleted_at is null;

  if not found then
    raise exception 'ATTENDANCE_QR_TOKEN_INVALID';
  end if;

  if not exists (
    select 1 from public.subject_roster_student_ids(v_device.tenant_id, v_device.subject_id, v_device.academic_level_id, v_device.department_id) roster_student_id
    where roster_student_id = v_student.id
  ) then
    raise exception 'ATTENDANCE_QR_STUDENT_NOT_IN_ROSTER';
  end if;

  insert into public.attendance_sessions (
    tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
  )
  values (
    v_device.tenant_id, v_device.subject_id, v_device.academic_level_id, v_device.department_id,
    date(p_event_timestamp), null
  )
  on conflict (
    tenant_id, subject_id,
    coalesce(academic_level_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
    session_date
  )
  do update set updated_at = now()
  returning attendance_sessions.id into v_session_id;

  select (ar.status = 'present') into v_already_recorded
  from public.attendance_records ar
  where ar.attendance_session_id = v_session_id
    and ar.student_id = v_student.id
  for update;

  v_already_recorded := coalesce(v_already_recorded, false);

  insert into public.attendance_records (
    tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
  )
  values (
    v_device.tenant_id, v_session_id, v_student.id, 'present', 'device', null
  )
  on conflict (attendance_session_id, student_id)
  do update set
    status = 'present',
    method = case
      when v_already_recorded then attendance_records.method
      else excluded.method
    end,
    recorded_by_profile_id = case
      when v_already_recorded then attendance_records.recorded_by_profile_id
      else excluded.recorded_by_profile_id
    end,
    updated_at = now();

  select mo.id into v_module_id
  from public.modules mo
  where mo.slug = 'attendance'
    and mo.is_active = true;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    v_device.tenant_id, null, null, null, v_module_id,
    'attendance.recorded', 'attendance_session', v_session_id, 'success', 'device',
    jsonb_build_object('attendance_session_id', v_session_id, 'student_id', v_student.id, 'method', 'device', 'device_id', v_device.id)
  );

  return query select v_session_id, v_student.id, v_student.first_name, v_student.last_name, v_already_recorded;
end;
$$;

-- ---------------------------------------------------------------------------
-- record_fingerprint_attendance - same roster-derivation swap, applied to
-- its candidate-matching loop.
-- ---------------------------------------------------------------------------

create or replace function public.record_fingerprint_attendance(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_subject_id uuid,
  p_academic_level_id uuid,
  p_department_id uuid,
  p_session_date date,
  p_capture text
)
returns table (
  attendance_session_id uuid,
  student_id uuid,
  student_first_name text,
  student_last_name text,
  already_recorded boolean,
  matched boolean
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor record;
  v_template_key text;
  v_candidate record;
  v_matched_student public.students%rowtype;
  v_session_id uuid;
  v_already_recorded boolean := false;
begin
  select * into v_actor from public.resolve_attendance_actor(p_tenant_id, p_tenant_slug, 'attendance.record.manage');

  if p_subject_id is null or not exists (
    select 1 from public.subjects s where s.id = p_subject_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_SUBJECT';
  end if;

  if p_academic_level_id is not null and not exists (
    select 1 from public.academic_levels al where al.id = p_academic_level_id and al.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_academic_level_id is null and not public.subject_has_enrollment(p_tenant_id, p_subject_id) then
    raise exception 'ATTENDANCE_INVALID_ACADEMIC_LEVEL';
  end if;

  if p_department_id is not null and not exists (
    select 1 from public.departments d where d.id = p_department_id and d.tenant_id = p_tenant_id
  ) then
    raise exception 'ATTENDANCE_INVALID_DEPARTMENT';
  end if;

  if not public.has_attendance_scope(p_tenant_id, p_academic_level_id, p_department_id) then
    raise exception 'ATTENDANCE_FORBIDDEN';
  end if;

  if p_session_date is null then
    raise exception 'ATTENDANCE_SESSION_DATE_REQUIRED';
  end if;

  if p_session_date > current_date then
    raise exception 'ATTENDANCE_SESSION_DATE_IN_FUTURE';
  end if;

  if p_capture is null or length(p_capture) = 0 then
    raise exception 'ATTENDANCE_FINGERPRINT_CAPTURE_REQUIRED';
  end if;

  select decrypted_secret into v_template_key
  from vault.decrypted_secrets
  where name = 'fingerprint_template_key';

  if v_template_key is null then
    raise exception 'ATTENDANCE_FINGERPRINT_KEY_NOT_CONFIGURED';
  end if;

  for v_candidate in
    select st.*
    from public.students st
    join public.student_fingerprint_enrollments sfe
      on sfe.tenant_id = st.tenant_id and sfe.student_id = st.id
    where st.tenant_id = p_tenant_id
      and exists (
        select 1 from public.subject_roster_student_ids(p_tenant_id, p_subject_id, p_academic_level_id, p_department_id) roster_student_id
        where roster_student_id = st.id
      )
  loop
    declare
      v_template_encrypted bytea;
      v_decrypted text;
    begin
      select sfe.template_encrypted into v_template_encrypted
      from public.student_fingerprint_enrollments sfe
      where sfe.tenant_id = p_tenant_id and sfe.student_id = v_candidate.id;

      begin
        v_decrypted := extensions.pgp_sym_decrypt(v_template_encrypted, v_template_key);
      exception
        when others then
          continue;
      end;

      if v_decrypted = p_capture and v_matched_student.id is null then
        v_matched_student := v_candidate;
      end if;
    end;
  end loop;

  if v_matched_student.id is null then
    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, data
    )
    values (
      p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
      'attendance.fingerprint_scan_no_match', 'attendance_session', null, 'failure', 'server_action',
      jsonb_build_object(
        'subject_id', p_subject_id, 'academic_level_id', p_academic_level_id, 'department_id', p_department_id
      )
    );
    return query select null::uuid, null::uuid, null::text, null::text, false, false;
    return;
  end if;

  insert into public.attendance_sessions (
    tenant_id, subject_id, academic_level_id, department_id, session_date, created_by_profile_id
  )
  values (
    p_tenant_id, p_subject_id, p_academic_level_id, p_department_id, p_session_date, v_actor.actor_profile_id
  )
  on conflict (
    tenant_id, subject_id,
    coalesce(academic_level_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
    session_date
  )
  do update set updated_at = now()
  returning attendance_sessions.id into v_session_id;

  select (ar.status = 'present') into v_already_recorded
  from public.attendance_records ar
  where ar.attendance_session_id = v_session_id
    and ar.student_id = v_matched_student.id
  for update;

  v_already_recorded := coalesce(v_already_recorded, false);

  insert into public.attendance_records (
    tenant_id, attendance_session_id, student_id, status, method, recorded_by_profile_id
  )
  values (
    p_tenant_id, v_session_id, v_matched_student.id, 'present', 'fingerprint', v_actor.actor_profile_id
  )
  on conflict (attendance_session_id, student_id)
  do update set
    status = 'present',
    method = case
      when v_already_recorded then attendance_records.method
      else excluded.method
    end,
    recorded_by_profile_id = case
      when v_already_recorded then attendance_records.recorded_by_profile_id
      else excluded.recorded_by_profile_id
    end,
    updated_at = now();

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'attendance.recorded', 'attendance_session', v_session_id, 'success', 'server_action',
    jsonb_build_object('attendance_session_id', v_session_id, 'student_id', v_matched_student.id, 'method', 'fingerprint')
  );

  return query select v_session_id, v_matched_student.id, v_matched_student.first_name, v_matched_student.last_name, v_already_recorded, true;
end;
$$;
