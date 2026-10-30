-- Story 5.4: manual admissions assessments, ready for a future examinations integration.

-- Composite uniqueness lets the assessment table enforce tenant ownership even
-- when future integrations or imports write through a different trusted path.
create unique index if not exists uidx_prospects_tenant_id
  on public.prospects (tenant_id, id);
create unique index if not exists uidx_academic_sessions_tenant_id
  on public.academic_sessions (tenant_id, id);
create unique index if not exists uidx_academic_terms_tenant_session_id
  on public.academic_terms (tenant_id, session_id, id);
create unique index if not exists uidx_academic_levels_tenant_id
  on public.academic_levels (tenant_id, id);

create table public.admissions_assessments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  prospect_id uuid not null,
  academic_session_id uuid,
  academic_term_id uuid,
  academic_level_id uuid,
  title text not null check (char_length(trim(title)) between 1 and 160),
  scheduled_at timestamptz,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'completed', 'cancelled')),
  score numeric check (score >= 0),
  maximum_score numeric check (maximum_score > 0),
  outcome_reference text
    check (outcome_reference is null or char_length(trim(outcome_reference)) between 1 and 500),
  notes text check (notes is null or char_length(notes) <= 2000),
  source text not null default 'manual' check (source = 'manual'),
  created_by_profile_id uuid references public.user_profiles(id) on delete set null,
  updated_by_profile_id uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admissions_assessments_tenant_prospect_fk
    foreign key (tenant_id, prospect_id)
    references public.prospects(tenant_id, id) on delete cascade,
  constraint admissions_assessments_tenant_session_fk
    foreign key (tenant_id, academic_session_id)
    references public.academic_sessions(tenant_id, id) on delete restrict,
  constraint admissions_assessments_tenant_term_session_fk
    foreign key (tenant_id, academic_session_id, academic_term_id)
    references public.academic_terms(tenant_id, session_id, id) on delete restrict,
  constraint admissions_assessments_tenant_level_fk
    foreign key (tenant_id, academic_level_id)
    references public.academic_levels(tenant_id, id) on delete restrict,
  constraint admissions_assessments_term_requires_session
    check (academic_term_id is null or academic_session_id is not null),
  constraint admissions_assessments_score_range
    check (score is null or maximum_score is null or score <= maximum_score),
  constraint admissions_assessments_completed_outcome
    check (
      status <> 'completed'
      or score is not null
      or nullif(trim(outcome_reference), '') is not null
    )
);

create index idx_admissions_assessments_tenant_prospect
  on public.admissions_assessments (tenant_id, prospect_id);
create index idx_admissions_assessments_tenant_status
  on public.admissions_assessments (tenant_id, status);
create trigger admissions_assessments_set_updated_at
before update on public.admissions_assessments
for each row execute function public.set_updated_at();

alter table public.admissions_assessments enable row level security;
create policy admissions_assessments_select_permitted
on public.admissions_assessments for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'records')
  and public.has_tenant_permission(tenant_id, 'records.prospect.read')
);

revoke all on public.admissions_assessments from public, anon, authenticated;
grant select on public.admissions_assessments to authenticated;

-- Managers need catalog options. Read-only reviewers receive only labels that
-- are already linked to an assessment they are allowed to see.
create policy academic_sessions_select_admissions_review
on public.academic_sessions for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'records')
  and (
    public.has_tenant_permission(tenant_id, 'records.prospect.manage')
    or (
      public.has_tenant_permission(tenant_id, 'records.prospect.read')
      and exists (
        select 1 from public.admissions_assessments assessment
        where assessment.tenant_id = academic_sessions.tenant_id
          and assessment.academic_session_id = academic_sessions.id
      )
    )
  )
);
create policy academic_terms_select_admissions_review
on public.academic_terms for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'records')
  and (
    public.has_tenant_permission(tenant_id, 'records.prospect.manage')
    or (
      public.has_tenant_permission(tenant_id, 'records.prospect.read')
      and exists (
        select 1 from public.admissions_assessments assessment
        where assessment.tenant_id = academic_terms.tenant_id
          and assessment.academic_term_id = academic_terms.id
      )
    )
  )
);
create policy academic_levels_select_admissions_review
on public.academic_levels for select to authenticated
using (
  public.has_active_tenant_module(tenant_id, 'admissions')
  and public.has_active_tenant_module(tenant_id, 'records')
  and (
    public.has_tenant_permission(tenant_id, 'records.prospect.manage')
    or (
      public.has_tenant_permission(tenant_id, 'records.prospect.read')
      and exists (
        select 1 from public.admissions_assessments assessment
        where assessment.tenant_id = academic_levels.tenant_id
          and assessment.academic_level_id = academic_levels.id
      )
    )
  )
);

create or replace function public.save_admissions_assessment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_prospect_id uuid,
  p_expected_updated_at timestamptz,
  p_payload jsonb
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_auth uuid := auth.uid();
  v_profile uuid;
  v_membership public.memberships%rowtype;
  v_module uuid;
  v_existing public.admissions_assessments%rowtype;
  v_id uuid;
  v_session uuid := nullif(p_payload->>'academic_session_id', '')::uuid;
  v_term uuid := nullif(p_payload->>'academic_term_id', '')::uuid;
  v_level uuid := nullif(p_payload->>'academic_level_id', '')::uuid;
  v_status text := coalesce(p_payload->>'status', 'scheduled');
begin
  if v_auth is null then raise exception 'UNAUTHORIZED'; end if;

  select up.id into v_profile
  from public.user_profiles up
  where up.auth_user_id = v_auth and up.status = 'active' and up.deleted_at is null;

  select * into v_membership
  from public.memberships membership
  where membership.tenant_id = p_tenant_id
    and membership.user_profile_id = v_profile
    and membership.status = 'active'
    and membership.deleted_at is null
  limit 1;

  if v_membership.id is null or not exists (
    select 1 from public.tenants tenant
    where tenant.id = p_tenant_id
      and tenant.slug = p_tenant_slug
      and tenant.status in ('setup', 'active')
  ) then raise exception 'FORBIDDEN'; end if;

  if not public.has_active_tenant_module(p_tenant_id, 'admissions')
    or not public.has_active_tenant_module(p_tenant_id, 'records')
  then raise exception 'MODULE_DISABLED'; end if;
  if not public.has_tenant_permission(p_tenant_id, 'records.prospect.manage')
  then raise exception 'FORBIDDEN'; end if;
  if not exists (
    select 1 from public.prospects prospect
    where prospect.id = p_prospect_id
      and prospect.tenant_id = p_tenant_id
      and prospect.source_metadata->>'route' = '/api/public-admissions'
  ) then raise exception 'NOT_FOUND'; end if;

  if v_term is not null and v_session is null
  then raise exception 'INVALID_ACADEMIC_CONTEXT'; end if;
  if v_session is not null and not exists (
    select 1 from public.academic_sessions session
    where session.id = v_session and session.tenant_id = p_tenant_id
  ) then raise exception 'INVALID_ACADEMIC_CONTEXT'; end if;
  if v_term is not null and not exists (
    select 1 from public.academic_terms term
    where term.id = v_term
      and term.tenant_id = p_tenant_id
      and term.session_id = v_session
  ) then raise exception 'INVALID_ACADEMIC_CONTEXT'; end if;
  if v_level is not null and not exists (
    select 1 from public.academic_levels level
    where level.id = v_level and level.tenant_id = p_tenant_id
  ) then raise exception 'INVALID_ACADEMIC_CONTEXT'; end if;

  select module.id into v_module from public.modules module where module.slug = 'admissions';

  if p_id is null then
    if v_status <> 'scheduled' then raise exception 'INVALID_ASSESSMENT_TRANSITION'; end if;
    insert into public.admissions_assessments (
      tenant_id, prospect_id, academic_session_id, academic_term_id,
      academic_level_id, title, scheduled_at, status, score, maximum_score,
      outcome_reference, notes, created_by_profile_id, updated_by_profile_id
    ) values (
      p_tenant_id, p_prospect_id, v_session, v_term, v_level,
      trim(p_payload->>'title'), nullif(p_payload->>'scheduled_at', '')::timestamptz,
      v_status, nullif(p_payload->>'score', '')::numeric,
      nullif(p_payload->>'maximum_score', '')::numeric,
      nullif(trim(p_payload->>'outcome_reference'), ''),
      nullif(trim(p_payload->>'notes'), ''), v_profile, v_profile
    ) returning admissions_assessments.id into v_id;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, new_values, data
    ) values (
      p_tenant_id, v_profile, v_auth, v_membership.id, v_module,
      'admissions_assessment.created', 'admissions_assessment', v_id,
      'success', 'server_action', p_payload,
      jsonb_build_object('prospectId', p_prospect_id)
    );
  else
    select * into v_existing
    from public.admissions_assessments assessment
    where assessment.id = p_id
      and assessment.tenant_id = p_tenant_id
      and assessment.prospect_id = p_prospect_id
    for update;

    if v_existing.id is null then raise exception 'NOT_FOUND'; end if;
    if p_expected_updated_at is null or v_existing.updated_at <> p_expected_updated_at
    then raise exception 'CONFLICT'; end if;
    if v_existing.status <> 'scheduled'
    then raise exception 'INVALID_ASSESSMENT_TRANSITION'; end if;
    if v_status not in ('scheduled', 'completed', 'cancelled')
    then raise exception 'INVALID_ASSESSMENT_TRANSITION'; end if;

    update public.admissions_assessments
    set academic_session_id = v_session,
        academic_term_id = v_term,
        academic_level_id = v_level,
        title = trim(p_payload->>'title'),
        scheduled_at = nullif(p_payload->>'scheduled_at', '')::timestamptz,
        status = v_status,
        score = nullif(p_payload->>'score', '')::numeric,
        maximum_score = nullif(p_payload->>'maximum_score', '')::numeric,
        outcome_reference = nullif(trim(p_payload->>'outcome_reference'), ''),
        notes = nullif(trim(p_payload->>'notes'), ''),
        updated_by_profile_id = v_profile
    where admissions_assessments.id = p_id
    returning admissions_assessments.id into v_id;

    insert into public.audit_events (
      tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
      action, entity_type, entity_id, outcome, source, previous_values,
      new_values, data
    ) values (
      p_tenant_id, v_profile, v_auth, v_membership.id, v_module,
      case when v_status = 'cancelled'
        then 'admissions_assessment.cancelled'
        else 'admissions_assessment.updated'
      end,
      'admissions_assessment', v_id, 'success', 'server_action',
      to_jsonb(v_existing), p_payload,
      jsonb_build_object('prospectId', p_prospect_id)
    );
  end if;

  return query select v_id;
end;
$$;

create or replace function public.create_admissions_assessment(
  p_tenant_id uuid, p_tenant_slug text, p_prospect_id uuid, p_payload jsonb
)
returns table(id uuid)
language sql security definer set search_path = public
as $$
  select * from public.save_admissions_assessment(
    p_tenant_id, p_tenant_slug, null, p_prospect_id, null, p_payload
  )
$$;

create or replace function public.update_admissions_assessment(
  p_tenant_id uuid, p_tenant_slug text, p_id uuid, p_prospect_id uuid,
  p_expected_updated_at timestamptz, p_payload jsonb
)
returns table(id uuid)
language plpgsql security definer set search_path = public
as $$
begin
  if p_payload->>'status' = 'cancelled'
  then raise exception 'INVALID_ASSESSMENT_TRANSITION'; end if;
  return query select * from public.save_admissions_assessment(
    p_tenant_id, p_tenant_slug, p_id, p_prospect_id, p_expected_updated_at, p_payload
  );
end;
$$;

create or replace function public.cancel_admissions_assessment(
  p_tenant_id uuid, p_tenant_slug text, p_id uuid, p_prospect_id uuid,
  p_expected_updated_at timestamptz
)
returns table(id uuid)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_existing public.admissions_assessments%rowtype;
  v_payload jsonb;
begin
  select * into v_existing
  from public.admissions_assessments assessment
  where assessment.id = p_id
    and assessment.tenant_id = p_tenant_id
    and assessment.prospect_id = p_prospect_id
  for update;
  if v_existing.id is null then raise exception 'NOT_FOUND'; end if;
  if v_existing.status <> 'scheduled'
  then raise exception 'INVALID_ASSESSMENT_TRANSITION'; end if;

  v_payload := jsonb_build_object(
    'title', v_existing.title,
    'scheduled_at', v_existing.scheduled_at,
    'status', 'cancelled',
    'score', v_existing.score,
    'maximum_score', v_existing.maximum_score,
    'outcome_reference', v_existing.outcome_reference,
    'notes', v_existing.notes,
    'academic_session_id', v_existing.academic_session_id,
    'academic_term_id', v_existing.academic_term_id,
    'academic_level_id', v_existing.academic_level_id
  );
  return query select * from public.save_admissions_assessment(
    p_tenant_id, p_tenant_slug, p_id, p_prospect_id, p_expected_updated_at, v_payload
  );
end;
$$;

revoke all on function public.save_admissions_assessment(uuid,text,uuid,uuid,timestamptz,jsonb)
  from public, anon, authenticated;
revoke all on function public.create_admissions_assessment(uuid,text,uuid,jsonb)
  from public, anon;
revoke all on function public.update_admissions_assessment(uuid,text,uuid,uuid,timestamptz,jsonb)
  from public, anon;
revoke all on function public.cancel_admissions_assessment(uuid,text,uuid,uuid,timestamptz)
  from public, anon;
grant execute on function public.create_admissions_assessment(uuid,text,uuid,jsonb)
  to authenticated;
grant execute on function public.update_admissions_assessment(uuid,text,uuid,uuid,timestamptz,jsonb)
  to authenticated;
grant execute on function public.cancel_admissions_assessment(uuid,text,uuid,uuid,timestamptz)
  to authenticated;

create or replace view public.admissions_application_completeness
with (security_invoker = true)
as
select
  p.id as prospect_id,
  p.tenant_id,
  p.first_name,
  p.last_name,
  p.email,
  p.phone,
  p.date_of_birth,
  p.status,
  p.eligibility_status,
  p.created_at,
  count(r.id)::integer as required_count,
  count(r.id) filter (
    where case
      when r.kind = 'field' and r.field_key = 'email' then nullif(trim(p.email), '') is not null
      when r.kind = 'field' and r.field_key = 'phone' then nullif(trim(p.phone), '') is not null
      when r.kind = 'field' and r.field_key = 'date_of_birth' then p.date_of_birth is not null
      when r.kind in ('document', 'question') then aa.id is not null
      else false
    end
  )::integer as answered_required_count,
  (count(r.id) - count(r.id) filter (
    where case
      when r.kind = 'field' and r.field_key = 'email' then nullif(trim(p.email), '') is not null
      when r.kind = 'field' and r.field_key = 'phone' then nullif(trim(p.phone), '') is not null
      when r.kind = 'field' and r.field_key = 'date_of_birth' then p.date_of_birth is not null
      when r.kind in ('document', 'question') then aa.id is not null
      else false
    end
  ))::integer as missing_required_count,
  coalesce(assessment_summary.states, array['none']::text[]) as assessment_states
from public.prospects p
left join public.admissions_requirements r
  on r.tenant_id = p.tenant_id and r.status = 'active' and r.is_required
left join public.admissions_application_answers aa
  on aa.prospect_id = p.id and aa.requirement_id = r.id
left join lateral (
  select array_agg(distinct assessment.status order by assessment.status) as states
  from public.admissions_assessments assessment
  where assessment.prospect_id = p.id and assessment.tenant_id = p.tenant_id
) assessment_summary on true
where public.has_active_tenant_module(p.tenant_id, 'admissions')
  and public.has_tenant_permission(p.tenant_id, 'records.prospect.read')
  and p.source_metadata->>'route' = '/api/public-admissions'
group by p.id, assessment_summary.states;

grant select on public.admissions_application_completeness to authenticated;
