-- Code-review fix (s13-5b): guardians.email doubles as the account login
-- email (unlike students, which have a wholly separate accountEmail field
-- never conflated with a general contact field - see 000121's own header).
-- confirm_guardian_account_email_change updated user_profiles.email and
-- memberships.invitation_email, but never guardians.email itself, so using
-- the "Change email" account action left the Guardians table's own Email
-- column permanently stale afterward. The other direction (editing
-- guardians.email after an account exists silently desyncing the real
-- login target) is fixed at the UI layer instead - see
-- guardian-records-table.tsx, which now locks the Email field read-only
-- once hasAccount is true. Together, guardians.email and the real account
-- login email can no longer drift apart in either direction.
--
-- create or replace, not a signature change - safe without a DROP FUNCTION
-- first (only the function body changes, same 4-arg signature).
create or replace function public.confirm_guardian_account_email_change(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_guardian_id uuid,
  p_new_email text
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_actor_auth_user_id uuid := auth.uid();
  v_actor_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_guardian public.guardians%rowtype;
  v_account public.guardian_accounts%rowtype;
  v_new_email text := lower(trim(p_new_email));
begin
  select up.id
  into v_actor_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_actor_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_actor_profile_id is null then
    raise exception 'ACCOUNT_MANAGEMENT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status = 'suspended' then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_SUSPENDED';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'ACCOUNT_MANAGEMENT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_tenant_permission(p_tenant_id, 'identity.account.manage') then
    raise exception 'ACCOUNT_MANAGEMENT_FORBIDDEN';
  end if;

  if v_new_email = '' or v_new_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'ACCOUNT_MANAGEMENT_INVALID_EMAIL';
  end if;

  select *
  into v_guardian
  from public.guardians g
  where g.id = p_guardian_id and g.tenant_id = p_tenant_id
  for update;

  if v_guardian.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_GUARDIAN_NOT_FOUND';
  end if;

  if not public.has_guardian_account_management_scope(p_tenant_id, p_guardian_id) then
    raise exception 'ACCOUNT_MANAGEMENT_SCOPE_DENIED';
  end if;

  select *
  into v_account
  from public.guardian_accounts ga
  where ga.guardian_id = p_guardian_id and ga.tenant_id = p_tenant_id
  for update;

  if v_account.id is null then
    raise exception 'ACCOUNT_MANAGEMENT_NO_ACCOUNT';
  end if;

  if v_account.user_profile_id = v_actor_profile_id then
    raise exception 'ACCOUNT_MANAGEMENT_SELF_FORBIDDEN';
  end if;

  update public.user_profiles
  set email = v_new_email
  where id = v_account.user_profile_id;

  update public.memberships
  set invitation_email = v_new_email
  where id = v_account.membership_id;

  -- The fix: keep the guardian record's own contact email in sync with the
  -- account login email it doubles as, so the Guardians table never shows
  -- a stale address after a staff-initiated email change.
  update public.guardians
  set email = v_new_email
  where id = p_guardian_id;

  return query select v_account.user_profile_id;
end;
$$;

comment on function public.confirm_guardian_account_email_change(uuid, text, uuid, text)
is 'Re-validates and persists a guardian account email change onto user_profiles/memberships AND guardians.email (the record''s own contact field, which doubles as the account login) - keeps both in sync, unlike the student equivalent which has no separate contact-email column to sync.';
