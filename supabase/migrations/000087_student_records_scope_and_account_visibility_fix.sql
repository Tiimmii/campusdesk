-- ---------------------------------------------------------------------------
-- Two bugs reported live in the Students table for an HOD (scope-
-- restricted to a department/level, holding records.student.read only):
--
-- 1. "HOD shouldn't see students whose department/level has both not been
--    set within his scope." has_student_scope's last OR-branch grants
--    visibility of an unplaced student (both academic_level_id and
--    department_id null) to ANY actor whose ROLE TEMPLATE holds
--    records.student.manage, WITHOUT checking whether that actor's own
--    MEMBERSHIP scope is actually restricted. This is inconsistent with
--    the branch right above it (the legitimate "fully unrestricted actor"
--    case), which correctly requires the actor's scope to be empty before
--    granting blanket visibility. A tenant that customizes records.student.
--    manage onto a scope-restricted role (HOD's default grant is .read
--    only, but .manage is not locked - a tenant can turn it on) ends up
--    leaking every unplaced student to that scope-restricted actor. Fixed
--    by removing the buggy branch entirely - the legitimate case (an
--    unrestricted actor, i.e. empty scope, holding .manage) is already
--    fully covered by the branch above it, which doesn't condition on the
--    target row at all and so already includes unplaced students.
--
-- 2. "The Account shows no account" (for every student, not just some).
--    student_accounts_select_permitted (000024) gates SELECT on
--    records.student.manage alone - an HOD (.read only) fails this policy
--    for every row, so the student list's second query (joining
--    student_accounts to show hasAccount/accountEmail/accountStatus)
--    silently comes back empty via RLS, not an error - every row renders
--    "No account" regardless of the real state. Whether a student has an
--    account is read-level information (same tier as the rest of the
--    student list), not a management action - the actual account
--    create/reset/revoke RPCs are unaffected by this migration and still
--    independently require records.student.manage/identity.account.manage.
--    Fixed by re-gating on records.student.read plus has_student_scope
--    (matching students_select_permitted's own requirement exactly), so
--    account visibility never exceeds what the actor can already see on
--    the students table itself.
--
-- Note: the same "target unplaced -> any role-level .manage holder,
-- unconditional on the actor's own scope" pattern this migration fixes in
-- has_student_scope is duplicated (per each function's own "deliberately
-- duplicated, not generalized" precedent) in has_question_bank_scope
-- (000059), has_assessment_scope (000060), and has_account_management_
-- scope (000073) - NOT fixed here, since this session's report was
-- specifically about the Students table. Flagged for a future pass if the
-- same leak is confirmed to matter for those domains.
-- ---------------------------------------------------------------------------

create or replace function public.has_student_scope(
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
              and p.code = 'records.student.manage'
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

comment on function public.has_student_scope(uuid, uuid, uuid)
is 'Stable RLS helper: true if the authenticated actor''s membership scope for target_tenant_id is unrestricted (no academicLevelIds/departmentIds populated, held alongside records.student.manage) or explicitly includes the target student''s academic_level_id or department_id. An unplaced student (both target ids null) is only visible to an unrestricted actor - a scope-restricted actor (even one holding records.student.manage) does not see unplaced students, since there is no placement to confirm is within their scope. Used alongside has_tenant_permission() for row-level student visibility.';

drop policy if exists student_accounts_select_permitted on public.student_accounts;

create policy student_accounts_select_permitted
on public.student_accounts for select
to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.student.read')
  and exists (
    select 1
    from public.students s
    where s.id = student_accounts.student_id
      and s.tenant_id = student_accounts.tenant_id
      and public.has_student_scope(student_accounts.tenant_id, s.academic_level_id, s.department_id)
  )
);
