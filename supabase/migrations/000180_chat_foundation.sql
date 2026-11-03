-- AI chat foundation (AD-4, AD-5, AD-6): conversations, messages, usage,
-- settings, budget counters and the knowledge chunks used by the landing bot.
-- Anonymous (landing) rows carry anon_session_hash and have no policy for any
-- client role: only the service role inside the route handler reaches them.

create table public.chat_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  landing_enabled boolean not null default true,
  school_enabled boolean not null default true,
  anon_per_minute integer not null default 6 check (anon_per_minute > 0),
  anon_per_day integer not null default 30 check (anon_per_day > 0),
  user_per_minute integer not null default 10 check (user_per_minute > 0),
  user_per_day integer not null default 80 check (user_per_day > 0),
  -- All assistants together, per minute: keeps traffic under the provider's
  -- own per-minute limit (Gemini's free tier allows about ten requests).
  global_per_minute integer not null default 5 check (global_per_minute > 0),
  global_per_day integer not null default 200 check (global_per_day > 0),
  global_per_month integer not null default 4000 check (global_per_month > 0),
  updated_at timestamptz not null default now()
);

insert into public.chat_settings (id) values (true);

create table public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  surface text not null check (surface in ('landing', 'school')),
  tenant_id uuid references public.tenants (id) on delete cascade,
  user_profile_id uuid references public.user_profiles (id) on delete cascade,
  anon_session_hash text,
  title text,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  expires_at timestamptz,
  -- One reply streams per conversation at a time (AD-12); a claim lapses on its own.
  streaming_until timestamptz,
  constraint chat_conversations_owner check (
    (surface = 'landing' and anon_session_hash is not null and user_profile_id is null and tenant_id is null)
    or (surface = 'school' and user_profile_id is not null and tenant_id is not null and anon_session_hash is null)
  )
);

create index chat_conversations_user_idx
  on public.chat_conversations (user_profile_id, tenant_id, last_message_at desc)
  where user_profile_id is not null;
create index chat_conversations_anon_idx
  on public.chat_conversations (anon_session_hash)
  where anon_session_hash is not null;
create index chat_conversations_expiry_idx
  on public.chat_conversations (expires_at)
  where expires_at is not null;

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations (id) on delete cascade,
  client_message_id text,
  role text not null check (role in ('user', 'assistant')),
  -- Provider-neutral parts: text, tool_call and tool_result (see ports/types.ts).
  content jsonb not null check (jsonb_typeof(content) = 'array'),
  stopped boolean not null default false,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now()
);

create index chat_messages_conversation_idx
  on public.chat_messages (conversation_id, created_at, id);
-- Retry idempotency (AD-12): one user message per client message id.
create unique index chat_messages_client_message_uniq
  on public.chat_messages (conversation_id, client_message_id)
  where client_message_id is not null and role = 'user';

create table public.chat_usage_daily (
  day date not null,
  surface text not null check (surface in ('landing', 'school')),
  requests integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  primary key (day, surface)
);

-- Fixed-window counters for limits and the global budget (AD-5). Actor keys
-- starting with '*' are the per-assistant global buckets.
create table public.chat_budget_counters (
  actor_key text not null,
  window_kind text not null check (window_kind in ('minute', 'day', 'month')),
  window_start timestamptz not null,
  request_count integer not null default 0,
  primary key (actor_key, window_kind, window_start)
);

create table public.chat_knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  body text not null,
  tsv tsvector generated always as (
    setweight(to_tsvector('english', title), 'A')
    || setweight(to_tsvector('english', body), 'B')
  ) stored
);

create index chat_knowledge_chunks_tsv_idx
  on public.chat_knowledge_chunks using gin (tsv);

alter table public.chat_settings enable row level security;
alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_usage_daily enable row level security;
alter table public.chat_budget_counters enable row level security;
alter table public.chat_knowledge_chunks enable row level security;

-- Signed-in members see and manage only their own school conversations.
create policy chat_conversations_select_own on public.chat_conversations
  for select to authenticated
  using (
    surface = 'school'
    and user_profile_id = public.current_user_profile_id()
    and public.is_active_member_of_tenant(tenant_id)
  );

create policy chat_conversations_insert_own on public.chat_conversations
  for insert to authenticated
  with check (
    surface = 'school'
    and user_profile_id = public.current_user_profile_id()
    and public.is_active_member_of_tenant(tenant_id)
  );

create policy chat_conversations_update_own on public.chat_conversations
  for update to authenticated
  using (
    surface = 'school'
    and user_profile_id = public.current_user_profile_id()
    and public.is_active_member_of_tenant(tenant_id)
  )
  with check (
    surface = 'school'
    and user_profile_id = public.current_user_profile_id()
    and public.is_active_member_of_tenant(tenant_id)
  );

create policy chat_conversations_delete_own on public.chat_conversations
  for delete to authenticated
  using (
    surface = 'school'
    and user_profile_id = public.current_user_profile_id()
  );

create policy chat_messages_select_own on public.chat_messages
  for select to authenticated
  using (
    exists (
      select 1 from public.chat_conversations c
      where c.id = chat_messages.conversation_id
        and c.surface = 'school'
        and c.user_profile_id = public.current_user_profile_id()
        and public.is_active_member_of_tenant(c.tenant_id)
    )
  );

create policy chat_messages_insert_own on public.chat_messages
  for insert to authenticated
  with check (
    exists (
      select 1 from public.chat_conversations c
      where c.id = chat_messages.conversation_id
        and c.surface = 'school'
        and c.user_profile_id = public.current_user_profile_id()
        and public.is_active_member_of_tenant(c.tenant_id)
    )
  );

-- Settings, usage, counters and knowledge have no client policies: the
-- service role (route handlers, the Platform owner page) is the only reader.

grant select, insert, update, delete on public.chat_conversations to authenticated;
grant select, insert on public.chat_messages to authenticated;
revoke all on public.chat_settings, public.chat_usage_daily,
  public.chat_budget_counters, public.chat_knowledge_chunks
  from anon, authenticated;
revoke all on public.chat_conversations, public.chat_messages from anon;

-- Atomic check-and-increment (AD-5). One transaction-scoped advisory lock
-- serialises callers so two requests with one message left cannot both pass.
-- The global caps are kept per assistant ('*:landing', '*:school'), so a flood
-- of anonymous traffic can never switch the signed-in assistant off.
create or replace function public.chat_consume_budget(
  p_surface text,
  p_actor_key text,
  p_actor_kind text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.chat_settings%rowtype;
  now_ts timestamptz := now();
  minute_start timestamptz := date_trunc('minute', now_ts);
  day_start timestamptz := date_trunc('day', now_ts);
  month_start timestamptz := date_trunc('month', now_ts);
  actor_minute integer;
  actor_day integer;
  global_day integer;
  global_month integer;
  global_minute integer;
  minute_limit integer;
  day_limit integer;
  global_key text := '*:' || p_surface;
begin
  if p_surface not in ('landing', 'school') or p_actor_kind not in ('anon', 'user')
     or coalesce(length(p_actor_key), 0) = 0 or left(p_actor_key, 1) = '*' then
    return jsonb_build_object('allowed', false, 'reason', 'invalid');
  end if;

  perform pg_advisory_xact_lock(hashtext('chat_consume_budget'));

  select * into s from public.chat_settings where id;

  if not s.enabled
     or (p_surface = 'landing' and not s.landing_enabled)
     or (p_surface = 'school' and not s.school_enabled) then
    return jsonb_build_object('allowed', false, 'reason', 'off');
  end if;

  minute_limit := case p_actor_kind when 'anon' then s.anon_per_minute else s.user_per_minute end;
  day_limit := case p_actor_kind when 'anon' then s.anon_per_day else s.user_per_day end;

  select coalesce(max(request_count) filter (where actor_key = p_actor_key and window_kind = 'minute' and window_start = minute_start), 0),
         coalesce(max(request_count) filter (where actor_key = p_actor_key and window_kind = 'day' and window_start = day_start), 0),
         coalesce(max(request_count) filter (where actor_key = global_key and window_kind = 'day' and window_start = day_start), 0),
         coalesce(max(request_count) filter (where actor_key = global_key and window_kind = 'month' and window_start = month_start), 0)
    into actor_minute, actor_day, global_day, global_month
  from public.chat_budget_counters
  where (actor_key = p_actor_key and window_start in (minute_start, day_start))
     or (actor_key = global_key and window_start in (day_start, month_start));

  select coalesce(max(request_count), 0) into global_minute
  from public.chat_budget_counters
  where actor_key = '*:all' and window_kind = 'minute' and window_start = minute_start;

  if global_month >= s.global_per_month then
    return jsonb_build_object('allowed', false, 'reason', 'cap',
      'reset_at', (month_start + interval '1 month'));
  end if;
  if global_day >= s.global_per_day then
    return jsonb_build_object('allowed', false, 'reason', 'cap',
      'reset_at', (day_start + interval '1 day'));
  end if;
  if global_minute >= s.global_per_minute then
    return jsonb_build_object('allowed', false, 'reason', 'rate',
      'reset_at', (minute_start + interval '1 minute'));
  end if;
  if actor_day >= day_limit then
    return jsonb_build_object('allowed', false, 'reason', 'limit',
      'reset_at', (day_start + interval '1 day'));
  end if;
  if actor_minute >= minute_limit then
    return jsonb_build_object('allowed', false, 'reason', 'limit',
      'reset_at', (minute_start + interval '1 minute'));
  end if;

  insert into public.chat_budget_counters (actor_key, window_kind, window_start, request_count)
  values (p_actor_key, 'minute', minute_start, 1),
         (p_actor_key, 'day', day_start, 1),
         ('*:all', 'minute', minute_start, 1),
         (global_key, 'day', day_start, 1),
         (global_key, 'month', month_start, 1)
  on conflict (actor_key, window_kind, window_start)
  do update set request_count = public.chat_budget_counters.request_count + 1;

  return jsonb_build_object(
    'allowed', true,
    'remaining_today', day_limit - actor_day - 1,
    'reset_at', (day_start + interval '1 day')
  );
end;
$$;

create or replace function public.chat_record_usage(
  p_surface text,
  p_input_tokens integer,
  p_output_tokens integer
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.chat_usage_daily (day, surface, requests, input_tokens, output_tokens)
  values (current_date, p_surface, 1, greatest(coalesce(p_input_tokens, 0), 0), greatest(coalesce(p_output_tokens, 0), 0))
  on conflict (day, surface) do update set
    requests = public.chat_usage_daily.requests + 1,
    input_tokens = public.chat_usage_daily.input_tokens + excluded.input_tokens,
    output_tokens = public.chat_usage_daily.output_tokens + excluded.output_tokens;
$$;

-- Retention (FR-7): expired anonymous conversations and old counter windows.
create or replace function public.chat_purge_expired()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  removed_conversations integer;
  removed_counters integer;
begin
  delete from public.chat_conversations where expires_at is not null and expires_at < now();
  get diagnostics removed_conversations = row_count;
  delete from public.chat_budget_counters where window_start < now() - interval '40 days';
  get diagnostics removed_counters = row_count;
  return jsonb_build_object('conversations', removed_conversations, 'counters', removed_counters);
end;
$$;

revoke all on function public.chat_consume_budget(text, text, text) from public, anon, authenticated;
revoke all on function public.chat_record_usage(text, integer, integer) from public, anon, authenticated;
revoke all on function public.chat_purge_expired() from public, anon, authenticated;
grant execute on function public.chat_consume_budget(text, text, text) to service_role;
grant execute on function public.chat_record_usage(text, integer, integer) to service_role;
grant execute on function public.chat_purge_expired() to service_role;
