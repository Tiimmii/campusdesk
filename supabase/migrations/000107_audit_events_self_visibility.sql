-- User-reported gap: "not visible to school users themselves (no
-- self-service view)... it should be." Auth events (sign-in/out, recovery,
-- password updates) are recorded with tenant_id null (platform-scoped, not
-- tied to any one school), and the existing audit_events RLS policy
-- (audit_events_select_authenticated_member, 000001) only ever grants
-- access via active tenant membership or the platform_super_admin platform
-- role - neither branch matches a null-tenant row, so no user (not even a
-- School Administrator) could see their OWN sign-in history.
--
-- A second, separate permissive policy (rather than editing the existing
-- one) grants exactly "you can see rows where you are the actor" -
-- self-visibility only, matching the established pattern elsewhere
-- (memberships_select_self_or_platform, user_profiles' self-only policy).
-- Postgres combines multiple permissive SELECT policies with OR, so this
-- purely widens access, never narrows the existing policy's guarantees.
create policy audit_events_select_own_actor
on public.audit_events for select
to authenticated
using (
  actor_auth_user_id = auth.uid()
);

comment on policy audit_events_select_own_actor on public.audit_events
is 'Self-visibility: any authenticated user can see audit_events rows where they are the actor, regardless of tenant_id - needed for platform-scoped rows like auth.sign_in.success/failure that no tenant-membership or platform-role check would otherwise cover. Combined via OR with audit_events_select_authenticated_member (000001).';
