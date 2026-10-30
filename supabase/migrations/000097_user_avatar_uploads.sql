-- Story 8.5: user profile picture uploads.
-- user_profiles.avatar_url has existed since Sprint 1 (000001) but has never
-- been used anywhere in the app. Despite its literal column name, this
-- migration stores a STORAGE PATH in it, not a public URL - the bucket is
-- private (matching every other Storage bucket in this codebase, e.g.
-- school-branding in 000011), so the actual displayable URL is a signed URL
-- resolved server-side at read time (see current-profile.ts), same pattern
-- as tenant branding logos. A public bucket was considered (avatars are
-- lower-sensitivity than school branding assets, and many products serve
-- them as plain public URLs) but rejected in favor of staying consistent
-- with this codebase's uniform "every bucket is private, resolve via signed
-- URL" security posture - every other bucket in this app is private, and
-- this is the first one where public was even a real option worth
-- considering, not a case where private is obviously required.
--
-- Unlike school-branding, this bucket is scoped by the OWNING USER
-- (auth.uid()), not a tenant_id - a user's avatar isn't owned by any single
-- tenant (a user can hold memberships across tenant contexts, and Platform
-- platform users have no tenant at all). Path structure:
-- users/{auth_user_id}/avatar/{file_id}.{ext}
-- (storage.foldername(name))[2] extracts the auth_user_id segment.
--
-- No RPC / audit-logged write path for the profile-row update itself
-- (unlike update_tenant_branding in 000011) - user_profiles already has
-- working, narrowly self-scoped RLS from Sprint 1
-- (user_profiles_update_self: auth_user_id = auth.uid()), never exercised
-- by any Server Action until now. A user editing their own name/phone/
-- avatar is a self-service, non-sensitive action, meaningfully different
-- from every other mutation in this app (all tenant-scoped, cross-user, or
-- otherwise sensitive enough to need an audit trail) - the existing RLS
-- policy plus a validated Server Action using the authenticated client is
-- the right amount of ceremony here, not a new security-definer RPC.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'user-avatars',
  'user-avatars',
  false,
  2097152,
  '{image/png,image/jpeg}'
)
on conflict (id) do nothing;

-- Storage RLS: SELECT - the owning user can read their own avatar object
-- directly. Not the actual read path this story uses (avatar_url is
-- resolved to a signed URL server-side via the service-role client, which
-- bypasses RLS entirely - see current-profile.ts), but kept for defense in
-- depth and consistency with every other bucket in this codebase always
-- having an explicit SELECT policy rather than relying solely on "we
-- always use service-role" as an unstated assumption.
create policy user_avatars_select_own
on storage.objects for select
to authenticated
using (
  bucket_id = 'user-avatars'
  and auth.uid() is not null
  and (storage.foldername(name))[2] = auth.uid()::text
);

-- Storage RLS: INSERT - only the owning user may upload into their own path.
create policy user_avatars_insert_own
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'user-avatars'
  and auth.uid() is not null
  and (storage.foldername(name))[2] = auth.uid()::text
);

-- Storage RLS: UPDATE - same guard as INSERT.
create policy user_avatars_update_own
on storage.objects for update
to authenticated
using (
  bucket_id = 'user-avatars'
  and auth.uid() is not null
  and (storage.foldername(name))[2] = auth.uid()::text
)
with check (
  bucket_id = 'user-avatars'
  and auth.uid() is not null
  and (storage.foldername(name))[2] = auth.uid()::text
);

-- Storage RLS: DELETE - same guard as INSERT/UPDATE. Needed for this
-- story's old-avatar cleanup (updateOwnProfile deletes the previous
-- avatar's storage object once the new one is confirmed saved).
create policy user_avatars_delete_own
on storage.objects for delete
to authenticated
using (
  bucket_id = 'user-avatars'
  and auth.uid() is not null
  and (storage.foldername(name))[2] = auth.uid()::text
);
