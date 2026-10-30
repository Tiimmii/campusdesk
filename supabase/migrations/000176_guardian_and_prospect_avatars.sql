-- Records avatars, extended to Guardians and Prospects (000175 covered
-- Students/Staff only). User's own framing: "I think all records should
-- have their avatars as well. (parents/prospects)".
--
-- Guardians mirror Staff exactly: they always have a real login
-- (guardian_accounts -> user_profiles, 000121), so they already have the
-- same self-service user_profiles.avatar_url (000097) - display-only here,
-- no admin override. The ONLY new piece is a storage policy, since
-- 000175's own policy explicitly excludes 'parent_guardian'
-- (`target_role.slug not in ('parent_guardian', 'student')`) - a guardian
-- isn't a staff member's "colleague", so this is its own named policy
-- (scoped by records.guardian.read instead of records.staff.read), not an
-- extension of 000175's.
--
-- Prospects mirror Students exactly: they have NO account/login mechanism
-- at all (confirmed - the prospects table, 000021, has no *_accounts
-- table or user_profile_id/membership_id link anywhere), so - like
-- students - they need a real admin-settable photo column + bucket + RPC,
-- not a self-service avatar_url. Unlike students, prospects have NO scope
-- dimension at all (000021's own header comment: "mirrors 000020's staff
-- table, not 000018's students table"), so the storage policies/RPC here
-- are has_tenant_permission-only, with no has_*_scope re-check analogous
-- to has_student_scope.

-- ---------------------------------------------------------------------------
-- Guardians: new storage policy on the existing user-avatars bucket (000097)
-- ---------------------------------------------------------------------------

create policy user_avatars_select_tenant_guardian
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
      and target_role.slug = 'parent_guardian'
      and public.has_tenant_permission(
        target_membership.tenant_id,
        'records.guardian.read'
      )
  )
);

-- ---------------------------------------------------------------------------
-- Prospects: new photo_path column, bucket, RLS, and RPC (mirrors
-- 000170_student_photos.sql's shape minus every has_student_scope check,
-- since prospects have no scope dimension - has_tenant_permission alone is
-- the complete authorization check here).
-- ---------------------------------------------------------------------------

alter table public.prospects add column photo_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'prospect-photos',
  'prospect-photos',
  false,
  2097152,
  '{image/png,image/jpeg}'
)
on conflict (id) do nothing;

create policy prospect_photos_select_permitted
on storage.objects for select
to authenticated
using (
  bucket_id = 'prospect-photos'
  and public.has_tenant_permission((storage.foldername(name))[2]::uuid, 'records.prospect.read')
  and exists (
    select 1
    from public.prospects p
    where p.id = (storage.foldername(name))[4]::uuid
      and p.tenant_id = (storage.foldername(name))[2]::uuid
  )
);

create policy prospect_photos_insert_permitted
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'prospect-photos'
  and public.has_tenant_permission((storage.foldername(name))[2]::uuid, 'records.prospect.manage')
  and exists (
    select 1
    from public.prospects p
    where p.id = (storage.foldername(name))[4]::uuid
      and p.tenant_id = (storage.foldername(name))[2]::uuid
  )
);

create policy prospect_photos_update_permitted
on storage.objects for update
to authenticated
using (
  bucket_id = 'prospect-photos'
  and public.has_tenant_permission((storage.foldername(name))[2]::uuid, 'records.prospect.manage')
  and exists (
    select 1
    from public.prospects p
    where p.id = (storage.foldername(name))[4]::uuid
      and p.tenant_id = (storage.foldername(name))[2]::uuid
  )
)
with check (
  bucket_id = 'prospect-photos'
  and public.has_tenant_permission((storage.foldername(name))[2]::uuid, 'records.prospect.manage')
  and exists (
    select 1
    from public.prospects p
    where p.id = (storage.foldername(name))[4]::uuid
      and p.tenant_id = (storage.foldername(name))[2]::uuid
  )
);

create policy prospect_photos_delete_permitted
on storage.objects for delete
to authenticated
using (
  bucket_id = 'prospect-photos'
  and public.has_tenant_permission((storage.foldername(name))[2]::uuid, 'records.prospect.manage')
  and exists (
    select 1
    from public.prospects p
    where p.id = (storage.foldername(name))[4]::uuid
      and p.tenant_id = (storage.foldername(name))[2]::uuid
  )
);

create or replace function public.update_prospect_photo(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_prospect_id uuid,
  p_photo_path text
)
returns table (prospect_id uuid, photo_path text)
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
  v_prospect public.prospects%rowtype;
  v_new_photo_path text := nullif(trim(coalesce(p_photo_path, '')), '');
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'PROSPECT_RECORD_PROFILE_REQUIRED';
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
    raise exception 'PROSPECT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'PROSPECT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'PROSPECT_RECORD_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'records') then
    raise exception 'PROSPECT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage') then
    raise exception 'PROSPECT_RECORD_FORBIDDEN';
  end if;

  select pr.* into v_prospect
  from public.prospects pr
  where pr.id = p_prospect_id
    and pr.tenant_id = p_tenant_id
    and pr.deleted_at is null
  for update;

  if not found then
    raise exception 'PROSPECT_RECORD_NOT_FOUND';
  end if;

  if v_new_photo_path is not null
     and v_new_photo_path not like 'tenants/' || p_tenant_id::text || '/prospects/' || p_prospect_id::text || '/%' then
    raise exception 'PROSPECT_RECORD_INVALID_PHOTO_PATH';
  end if;

  update public.prospects
  set photo_path = v_new_photo_path
  where id = p_prospect_id;

  select m.id into v_membership_id
  from public.memberships m
  where m.tenant_id = p_tenant_id
    and m.user_profile_id = v_actor_profile_id
    and m.status = 'active'
    and m.deleted_at is null
  limit 1;

  select mo.id into v_module_id
  from public.modules mo
  where mo.slug = 'records'
    and mo.is_active = true;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor_profile_id, v_actor_auth_user_id, v_membership_id, v_module_id,
    'records.prospect_photo_updated', 'prospect', p_prospect_id, 'success', 'server_action',
    jsonb_build_object('prospect_id', p_prospect_id, 'has_photo', v_new_photo_path is not null)
  );

  return query select p_prospect_id, v_new_photo_path;
end;
$$;

revoke all on function public.update_prospect_photo(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.update_prospect_photo(uuid, text, uuid, text) to authenticated;
