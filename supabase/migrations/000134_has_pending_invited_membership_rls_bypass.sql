-- Live feedback: admin-two@example.test accepted his Platform invite, set a password,
-- signed in successfully - and his membership never activated, with no
-- error anywhere (not even an audit event). The activation RPC was never
-- even called: /update-password's hasPendingInvitedMembership() (000133's
-- own fix) queries the `memberships` table through the normal RLS-bound
-- client, and the table's self-select policy
-- (memberships_select_self_or_platform) is gated on
-- `user_profile_id = current_user_profile_id()`, whose definition itself
-- requires `user_profiles.status = 'active'`. For anyone still
-- `status = 'invited'` - i.e. every first-time invitee, the overwhelmingly
-- common case, not just the "already active elsewhere" case 000133 was
-- built for - current_user_profile_id() returns null, RLS hides every one
-- of their own membership rows from themselves, the check silently returns
-- false, and /update-password renders an ordinary password-reset form
-- instead of the activation form. The password updates, sign-in succeeds,
-- and the invited membership is stuck forever with zero error surfaced.
-- user_profiles' own self-select policy (auth_user_id = auth.uid(), no
-- status gate) has no such problem, which is why the OLD pre-000133 check
-- (querying user_profiles.status directly) never hit this.
--
-- Fix: a narrow, purpose-built security definer function that resolves
-- purely from auth.uid(), the same pattern activate_initial_admin_
-- membership() itself already uses, deliberately bypassing the
-- profile-status-gated RLS path instead of trying to loosen
-- current_user_profile_id() itself (which many other policies across the
-- schema intentionally rely on to strip all self-visibility from a
-- disabled/archived profile - a real security property not to weaken here).
create or replace function public.has_pending_invited_membership()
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
    where up.auth_user_id = auth.uid()
      and up.deleted_at is null
      and m.deleted_at is null
      and m.status = 'invited'
  );
$$;

comment on function public.has_pending_invited_membership() is
'Returns true iff the currently authenticated auth user (auth.uid()) has at least one non-deleted membership with status = invited, regardless of their own profile status. Deliberately bypasses the memberships self-select RLS policy (gated via current_user_profile_id(), which itself requires user_profiles.status = active) since that gating makes it structurally impossible for a still-invited profile to ever see its own pending membership - exactly the case this function exists to detect. Used by /update-password to decide whether to render the invitation-completion form instead of ordinary password recovery.';

revoke execute on function public.has_pending_invited_membership() from public;
revoke execute on function public.has_pending_invited_membership() from anon;
grant execute on function public.has_pending_invited_membership() to authenticated;
