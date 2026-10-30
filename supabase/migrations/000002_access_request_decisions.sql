revoke update on table public.access_requests from authenticated;

grant update (
  status,
  notes,
  reviewed_by_profile_id,
  reviewed_at,
  updated_at
) on table public.access_requests to authenticated;

create policy access_requests_update_platform_decision
on public.access_requests for update
to authenticated
using (public.has_platform_role('platform_super_admin'))
with check (
  public.has_platform_role('platform_super_admin')
  and status in ('reviewing', 'approved', 'declined', 'archived')
);

comment on policy access_requests_update_platform_decision
on public.access_requests
is 'Allows verified Platform platform actors to update access-request decision fields only; column-level grants prevent updates to intake/provisioning fields.';
