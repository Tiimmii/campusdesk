-- Owner-only view of assistant usage and limits (FR-20..22). Both functions
-- check for the Platform super administrator role inside, so the Platform page
-- calls them with the signed-in user's own session and never needs the
-- service role.
create or replace function public.chat_admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.chat_settings%rowtype;
  today_counts jsonb;
  month_counts jsonb;
  usage jsonb;
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'CHAT_ADMIN_FORBIDDEN';
  end if;

  select * into s from public.chat_settings where id;

  select jsonb_build_object(
    'landing', coalesce(max(request_count) filter (where actor_key = '*:landing'), 0),
    'school', coalesce(max(request_count) filter (where actor_key = '*:school'), 0)
  ) into today_counts
  from public.chat_budget_counters
  where window_kind = 'day' and window_start = date_trunc('day', now());

  select jsonb_build_object(
    'landing', coalesce(max(request_count) filter (where actor_key = '*:landing'), 0),
    'school', coalesce(max(request_count) filter (where actor_key = '*:school'), 0)
  ) into month_counts
  from public.chat_budget_counters
  where window_kind = 'month' and window_start = date_trunc('month', now());

  select coalesce(jsonb_agg(jsonb_build_object(
      'day', u.day, 'surface', u.surface, 'requests', u.requests,
      'inputTokens', u.input_tokens, 'outputTokens', u.output_tokens
    ) order by u.day desc, u.surface), '[]'::jsonb)
  into usage
  from public.chat_usage_daily u
  where u.day >= current_date - 13;

  return jsonb_build_object(
    'settings', to_jsonb(s),
    'today', today_counts,
    'month', month_counts,
    'usage', usage
  );
end;
$$;

create or replace function public.chat_admin_update_settings(p_settings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  key text;
  int_keys constant text[] := array[
    'anon_per_minute', 'anon_per_day', 'user_per_minute', 'user_per_day',
    'global_per_minute', 'global_per_day', 'global_per_month'
  ];
  bool_keys constant text[] := array['enabled', 'landing_enabled', 'school_enabled'];
  value integer;
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'CHAT_ADMIN_FORBIDDEN';
  end if;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
    raise exception 'CHAT_ADMIN_INVALID';
  end if;

  for key in select jsonb_object_keys(p_settings) loop
    if key = any (int_keys) then
      if jsonb_typeof(p_settings -> key) <> 'number' then
        raise exception 'CHAT_ADMIN_INVALID';
      end if;
      value := (p_settings ->> key)::integer;
      if value < 1 or value > 1000000 then
        raise exception 'CHAT_ADMIN_INVALID';
      end if;
    elsif key = any (bool_keys) then
      if jsonb_typeof(p_settings -> key) <> 'boolean' then
        raise exception 'CHAT_ADMIN_INVALID';
      end if;
    else
      raise exception 'CHAT_ADMIN_INVALID';
    end if;
  end loop;

  update public.chat_settings set
    enabled = coalesce((p_settings ->> 'enabled')::boolean, enabled),
    landing_enabled = coalesce((p_settings ->> 'landing_enabled')::boolean, landing_enabled),
    school_enabled = coalesce((p_settings ->> 'school_enabled')::boolean, school_enabled),
    anon_per_minute = coalesce((p_settings ->> 'anon_per_minute')::integer, anon_per_minute),
    anon_per_day = coalesce((p_settings ->> 'anon_per_day')::integer, anon_per_day),
    user_per_minute = coalesce((p_settings ->> 'user_per_minute')::integer, user_per_minute),
    user_per_day = coalesce((p_settings ->> 'user_per_day')::integer, user_per_day),
    global_per_minute = coalesce((p_settings ->> 'global_per_minute')::integer, global_per_minute),
    global_per_day = coalesce((p_settings ->> 'global_per_day')::integer, global_per_day),
    global_per_month = coalesce((p_settings ->> 'global_per_month')::integer, global_per_month),
    updated_at = now()
  where id;

  return (select to_jsonb(s) from public.chat_settings s where s.id);
end;
$$;

revoke all on function public.chat_admin_overview() from public, anon;
revoke all on function public.chat_admin_update_settings(jsonb) from public, anon;
grant execute on function public.chat_admin_overview() to authenticated;
grant execute on function public.chat_admin_update_settings(jsonb) to authenticated;
