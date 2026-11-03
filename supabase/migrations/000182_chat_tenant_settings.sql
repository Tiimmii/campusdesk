-- Per-school switch for the school assistant (AD-6, FR-17). A school with no
-- row has the assistant on. Members can read their school's row (so the shell
-- can hide the assistant); only a holder of institution_profile.manage can
-- change it, through the RPC below.
create table public.chat_tenant_settings (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  assistant_enabled boolean not null default true,
  updated_by uuid references public.user_profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.chat_tenant_settings enable row level security;

create policy chat_tenant_settings_select_member on public.chat_tenant_settings
  for select to authenticated
  using (public.is_active_member_of_tenant(tenant_id));

grant select on public.chat_tenant_settings to authenticated;
revoke all on public.chat_tenant_settings from anon;

create or replace function public.chat_set_tenant_assistant(
  p_tenant_id uuid,
  p_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile_id uuid := public.current_user_profile_id();
begin
  if v_profile_id is null or p_enabled is null then
    raise exception 'CHAT_TENANT_SETTING_FORBIDDEN';
  end if;
  if not public.has_tenant_permission(p_tenant_id, 'institution_profile.manage') then
    raise exception 'CHAT_TENANT_SETTING_FORBIDDEN';
  end if;
  if not exists (
    select 1 from public.tenants t
    where t.id = p_tenant_id and t.tenant_type = 'school' and t.deleted_at is null
  ) then
    raise exception 'CHAT_TENANT_SETTING_NOT_FOUND';
  end if;

  insert into public.chat_tenant_settings (tenant_id, assistant_enabled, updated_by, updated_at)
  values (p_tenant_id, p_enabled, v_profile_id, now())
  on conflict (tenant_id) do update
    set assistant_enabled = excluded.assistant_enabled,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;

  return p_enabled;
end;
$$;

revoke all on function public.chat_set_tenant_assistant(uuid, boolean) from public, anon;
grant execute on function public.chat_set_tenant_assistant(uuid, boolean) to authenticated;
