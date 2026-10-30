-- S7-support: expose memberships.invitation_status through staff_directory
-- (000033) so the Staff table can show whether a membership has actually
-- accepted its invitation and offer a "Resend invitation" action for
-- pending/failed/expired ones - closing the gap found while investigating
-- a live "invitation link expired, and I had no way to resend it" report.
-- create or replace view can only APPEND columns, never insert/rename them
-- in the middle of the existing list (Postgres rejects that with "cannot
-- change name of view column ... to ..."), so invitation_status is added
-- at the end rather than grouped next to scope.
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
  m.invitation_status
from public.memberships m
join public.user_profiles up on up.id = m.user_profile_id;
