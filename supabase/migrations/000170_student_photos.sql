-- S17-2 follow-up: student photos, so bulk-printed ID cards (Story 13.2,
-- AC3) carry a face, not just a name/admission-number/QR code - a card
-- with only a QR code is not very useful to the humans checking it at a
-- gate (only to a scanner).
--
-- Storage bucket private, tenant-scoped, permission-gated - mirrors
-- school-branding (000011) exactly, not user-avatars (000097, which is
-- self-owned-by-auth-uid - wrong shape here, since an Admin/staff member
-- uploads a photo for a STUDENT, who usually has no login account at
-- all). Path structure: tenants/{tenant_id}/students/{student_id}/{file_id}.{ext}
-- (storage.foldername(name))[2] = tenant_id, [4] = student_id.
--
-- Read/write both gated by has_student_scope, not just
-- has_tenant_permission - a photo is exactly as sensitive as the student
-- record it belongs to, so an actor scoped to only JSS1 must not be able
-- to read/write a JSS2 student's photo via a direct storage call, the
-- same property the students table's own RLS already enforces (000018).

alter table public.students add column photo_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'student-photos',
  'student-photos',
  false,
  2097152,
  '{image/png,image/jpeg}'
)
on conflict (id) do nothing;

create policy student_photos_select_permitted
on storage.objects for select
to authenticated
using (
  bucket_id = 'student-photos'
  and public.has_tenant_permission((storage.foldername(name))[2]::uuid, 'records.student.read')
  and exists (
    select 1
    from public.students st
    where st.id = (storage.foldername(name))[4]::uuid
      and st.tenant_id = (storage.foldername(name))[2]::uuid
      and public.has_student_scope(st.tenant_id, st.academic_level_id, st.department_id)
  )
);

create policy student_photos_insert_permitted
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'student-photos'
  and public.has_tenant_permission((storage.foldername(name))[2]::uuid, 'records.student.manage')
  and exists (
    select 1
    from public.students st
    where st.id = (storage.foldername(name))[4]::uuid
      and st.tenant_id = (storage.foldername(name))[2]::uuid
      and public.has_student_scope(st.tenant_id, st.academic_level_id, st.department_id)
  )
);

create policy student_photos_update_permitted
on storage.objects for update
to authenticated
using (
  bucket_id = 'student-photos'
  and public.has_tenant_permission((storage.foldername(name))[2]::uuid, 'records.student.manage')
  and exists (
    select 1
    from public.students st
    where st.id = (storage.foldername(name))[4]::uuid
      and st.tenant_id = (storage.foldername(name))[2]::uuid
      and public.has_student_scope(st.tenant_id, st.academic_level_id, st.department_id)
  )
)
with check (
  bucket_id = 'student-photos'
  and public.has_tenant_permission((storage.foldername(name))[2]::uuid, 'records.student.manage')
  and exists (
    select 1
    from public.students st
    where st.id = (storage.foldername(name))[4]::uuid
      and st.tenant_id = (storage.foldername(name))[2]::uuid
      and public.has_student_scope(st.tenant_id, st.academic_level_id, st.department_id)
  )
);

create policy student_photos_delete_permitted
on storage.objects for delete
to authenticated
using (
  bucket_id = 'student-photos'
  and public.has_tenant_permission((storage.foldername(name))[2]::uuid, 'records.student.manage')
  and exists (
    select 1
    from public.students st
    where st.id = (storage.foldername(name))[4]::uuid
      and st.tenant_id = (storage.foldername(name))[2]::uuid
      and public.has_student_scope(st.tenant_id, st.academic_level_id, st.department_id)
  )
);

-- ---------------------------------------------------------------------------
-- update_student_photo - security definer, gated on records.student.manage
-- + has_student_scope (re-verified server-side, same as
-- issue_or_rotate_student_qr_token, 000169 - a definer function bypasses
-- RLS). p_photo_path = null clears the photo (AC-equivalent of removing
-- one); a non-null value must be a path this migration's own bucket
-- convention produces (tenants/{tenant_id}/students/{student_id}/...),
-- mirroring update_tenant_branding's (000011) own path-prefix validation -
-- defense in depth against a caller passing an arbitrary string that
-- happens to collide with another tenant's/student's object.
-- ---------------------------------------------------------------------------

create or replace function public.update_student_photo(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_id uuid,
  p_photo_path text
)
returns table (student_id uuid, photo_path text)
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
  v_student public.students%rowtype;
  v_new_photo_path text := nullif(trim(coalesce(p_photo_path, '')), '');
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'STUDENT_RECORD_PROFILE_REQUIRED';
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
    raise exception 'STUDENT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STUDENT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_RECORD_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'records') then
    raise exception 'STUDENT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_RECORD_FORBIDDEN';
  end if;

  select st.* into v_student
  from public.students st
  where st.id = p_student_id
    and st.tenant_id = p_tenant_id
    and st.deleted_at is null
  for update;

  if not found then
    raise exception 'STUDENT_RECORD_NOT_FOUND';
  end if;

  if not public.has_student_scope(p_tenant_id, v_student.academic_level_id, v_student.department_id) then
    raise exception 'STUDENT_RECORD_SCOPE_DENIED';
  end if;

  if v_new_photo_path is not null
     and v_new_photo_path not like 'tenants/' || p_tenant_id::text || '/students/' || p_student_id::text || '/%' then
    raise exception 'STUDENT_RECORD_INVALID_PHOTO_PATH';
  end if;

  update public.students
  set photo_path = v_new_photo_path
  where id = p_student_id;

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
    'records.student_photo_updated', 'student', p_student_id, 'success', 'server_action',
    jsonb_build_object('student_id', p_student_id, 'has_photo', v_new_photo_path is not null)
  );

  return query select p_student_id, v_new_photo_path;
end;
$$;

revoke all on function public.update_student_photo(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.update_student_photo(uuid, text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- get_students_for_id_cards (000169) widened to also return photo_path, so
-- the id-cards Edge Function can embed each student's photo on their card.
-- Adding an output column changes the function's return type, which
-- create-or-replace cannot do in place - drop then recreate (matching this
-- codebase's own established precedent for this exact class of change,
-- e.g. 000055's finance_resolve_actor_overload_fix).
-- ---------------------------------------------------------------------------

drop function if exists public.get_students_for_id_cards(uuid, text, uuid[]);

create function public.get_students_for_id_cards(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_student_ids uuid[]
)
returns table (
  id uuid,
  first_name text,
  last_name text,
  admission_number text,
  qr_token text,
  photo_path text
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
    raise exception 'STUDENT_RECORD_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'STUDENT_RECORD_TENANT_NOT_FOUND';
  end if;

  if v_tenant.status = 'suspended' then
    raise exception 'STUDENT_RECORD_TENANT_SUSPENDED';
  end if;

  if v_tenant.status not in ('setup', 'active') then
    raise exception 'STUDENT_RECORD_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'records') then
    raise exception 'STUDENT_RECORD_MODULE_DISABLED';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'records.student.manage') then
    raise exception 'STUDENT_RECORD_FORBIDDEN';
  end if;

  return query
  with req as (
    select u.student_id, min(u.ord) as ord
    from unnest(p_student_ids) with ordinality as u(student_id, ord)
    group by u.student_id
  )
  select st.id, st.first_name, st.last_name, st.admission_number, st.qr_token, st.photo_path
  from req
  join public.students st on st.id = req.student_id
  where st.tenant_id = p_tenant_id
    and st.deleted_at is null
    and public.has_student_scope(p_tenant_id, st.academic_level_id, st.department_id)
  order by req.ord;
end;
$$;

revoke all on function public.get_students_for_id_cards(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.get_students_for_id_cards(uuid, text, uuid[]) to authenticated;
