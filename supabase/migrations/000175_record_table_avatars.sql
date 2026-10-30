-- Records avatars follow-up: student/staff rows and their edit sidebars
-- should show a visible photo, not just text.
--
-- Students already have an admin-settable photo_path (000170) with a
-- tenant/scope-gated storage policy on student-photos - that bucket needs
-- no changes, this just surfaces the existing data in more places.
--
-- Staff never had any admin-settable photo column, but staff members
-- always have a real login (unlike students, who usually don't), so they
-- already have user_profiles.avatar_url (000097) - a SELF-service upload
-- via Account Settings. Reused as-is rather than building a second,
-- parallel admin-settable photo column/bucket for staff: the avatar is
-- display-only in the Staff table/edit sheet (an admin cannot upload one
-- on a staff member's behalf), consistent with avatar_url working
-- identically everywhere else in this app.
--
-- That reuse needs one real change: user-avatars (000097) is a single
-- bucket shared by every user in the app (students-with-accounts,
-- parents, staff, Platform), scoped by OWNING user only
-- (user_avatars_select_own: auth.uid() = the path's own auth_user_id) -
-- an admin viewing the Staff table has no existing way to read a
-- colleague's avatar object, and 000097's own signing helper
-- (resolveAvatarUrl) was deliberately kept narrow to the caller's own
-- avatar only (see its code-review comment) precisely because no
-- broader case existed yet. This migration adds that case: a new SELECT
-- policy letting a viewer read another user's avatar object only when
-- that user holds an active, staff-eligible membership in a tenant where
-- the viewer holds records.staff.read - mirrors has_tenant_permission's
-- own stable auth.uid()-scoped semantics, and is scoped per-tenant so it
-- cannot leak an avatar across tenants the viewer and target don't share.

-- create or replace view can only APPEND columns (every prior migration
-- touching this view hit the same Postgres constraint) - avatar_url must
-- come after every existing column, including 000034/000073/000138's own
-- trailing additions, or this errors with "cannot drop columns from view".
create or replace view public.staff_directory
with (security_invoker = true) as
select
  m.id,
  m.tenant_id,
  m.role_template_id,
  m.scope,
  m.deleted_at,
  m.created_at,
  up.display_name,
  up.email,
  m.invitation_status,
  m.status as membership_status,
  up.status as profile_status,
  up.id as user_profile_id,
  up.avatar_url
from public.memberships m
join public.user_profiles up on up.id = m.user_profile_id;

comment on view public.staff_directory
is 'Read-only flattening of memberships + user_profiles for the Staff table - exists so display_name/email can be searched, filtered, and ordered as genuine top-level columns instead of a PostgREST embed (embeds cannot correctly filter/order the parent row set - see 000033''s migration header comment). invitation_status (000034) drives the "Resend invitation" action; membership_status/profile_status (000073) let the UI show revoked account access without a second query; user_profile_id (000138) identifies the underlying account for broadcast recipient targeting; avatar_url (000175) is the same self-service path user_profiles has always had, added here for display only. Not used for writes; all staff/membership mutations still go through the existing security-definer RPCs against the base tables.';

-- Storage RLS: SELECT - lets an admin/staff viewer sign a COLLEAGUE's
-- avatar object (for the Staff records table/edit sheet) when that
-- colleague holds an active staff-eligible membership in a tenant where
-- the viewer holds records.staff.read - has_tenant_permission checks the
-- viewer's own auth.uid(), so this never crosses into a tenant the viewer
-- has no relationship with. Separate from, and narrower than,
-- user_avatars_select_own (000097; that policy covers reading one's OWN
-- avatar everywhere else in the app and is untouched).
--
-- No comment on policy here - migrations run as a role that can create
-- policies on storage.objects but doesn't own that table, and COMMENT ON
-- POLICY requires ownership ("must be owner of relation objects"); every
-- other storage policy in this codebase (000097, 000170, etc.) documents
-- itself the same way, via a plain SQL comment above the policy.
create policy user_avatars_select_tenant_staff_colleague
on storage.objects for select
to authenticated
using (
  bucket_id = 'user-avatars'
  and exists (
    select 1
    from public.user_profiles target_profile
    join public.memberships target_membership
      on target_membership.user_profile_id = target_profile.id
    join public.role_templates target_role
      on target_role.id = target_membership.role_template_id
    where target_profile.auth_user_id::text = (storage.foldername(name))[2]
      and target_membership.status = 'active'
      and target_membership.deleted_at is null
      and target_role.template_scope = 'tenant'
      and target_role.slug not in ('parent_guardian', 'student')
      and public.has_tenant_permission(
        target_membership.tenant_id,
        'records.staff.read'
      )
  )
);
