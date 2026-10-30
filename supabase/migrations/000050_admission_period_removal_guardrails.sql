-- S9-6 (Epic 5, Story 5.0 corrective): destructive Admission Period removal
-- guardrails.
--
-- Story 9.1 (migration 000043) built the full period lifecycle including the
-- safe archive_admission_period path, but deliberately revoked `delete` on
-- admission_periods from authenticated and left real destructive removal
-- unbuilt. This migration adds it: a narrowly-scoped security definer RPC
-- that requires the caller to prove they know exactly which period they are
-- deleting (by typing its title back) whenever any related record exists,
-- computes and audits the impact at the moment of deletion, and otherwise
-- relies entirely on the already-established foreign-key design (Stories
-- 9.3/9.5) to safely orphan applicant-linked data rather than deleting it.
--
-- `delete` on public.admission_periods stays revoked from authenticated —
-- this RPC is the only path to remove a period row.

-- security definer bypasses RLS, so this must gate on the same
-- resolve_admission_period_actor authorization check delete_admission_period
-- uses below — without it, any authenticated user of any tenant could pass
-- an arbitrary tenant/period ID pair and read another school's applicant
-- counts. p_tenant_slug is required (not just p_tenant_id) because
-- resolve_admission_period_actor verifies both together, the same as every
-- other admission-period RPC.
create or replace function public.admission_period_removal_impact(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid
)
returns table (
  prospect_count integer,
  answer_count integer,
  requirement_count integer,
  assessment_count integer,
  conversion_count integer
)
language plpgsql
security definer
set search_path = public
as $$
begin
  perform * from public.resolve_admission_period_actor(p_tenant_id, p_tenant_slug);

  return query
  select
    (select count(*)::integer from public.prospects p
      where p.tenant_id = p_tenant_id and p.admission_period_id = p_id),
    (select count(*)::integer from public.admissions_application_answers a
      where a.tenant_id = p_tenant_id and a.admission_period_id = p_id),
    (select count(*)::integer from public.admissions_requirements r
      where r.tenant_id = p_tenant_id and r.admission_period_id = p_id),
    (select count(*)::integer from public.admissions_assessments asmt
      where asmt.tenant_id = p_tenant_id and asmt.admission_period_id = p_id),
    (select count(*)::integer from public.admissions_conversions c
      where c.tenant_id = p_tenant_id and c.admission_period_id = p_id);
end;
$$;

revoke all on function public.admission_period_removal_impact(uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.admission_period_removal_impact(uuid, text, uuid)
  to authenticated;

create or replace function public.delete_admission_period(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_confirmation_title text default null
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.admission_periods%rowtype;
  v_impact record;
begin
  select * into v_actor
  from public.resolve_admission_period_actor(p_tenant_id, p_tenant_slug);

  select *
  into v_existing
  from public.admission_periods ap
  where ap.id = p_id
    and ap.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'ADMISSION_PERIOD_NOT_FOUND';
  end if;

  if p_expected_updated_at is not null and v_existing.updated_at <> p_expected_updated_at then
    raise exception 'ADMISSION_PERIOD_STALE';
  end if;

  select * into v_impact
  from public.admission_period_removal_impact(p_tenant_id, p_tenant_slug, p_id);

  -- A checkbox alone is only sufficient for an entirely empty period. Any
  -- related record at all requires the caller to type the period's exact
  -- title back, verified server-side here (never trust a client-side-only
  -- comparison for an irreversible action).
  if (
    coalesce(v_impact.prospect_count, 0)
    + coalesce(v_impact.answer_count, 0)
    + coalesce(v_impact.requirement_count, 0)
    + coalesce(v_impact.assessment_count, 0)
    + coalesce(v_impact.conversion_count, 0)
  ) > 0 then
    if p_confirmation_title is null or p_confirmation_title <> v_existing.title then
      raise exception 'ADMISSION_PERIOD_CONFIRMATION_MISMATCH';
    end if;
  end if;

  delete from public.admission_periods where id = p_id and tenant_id = p_tenant_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'admission_period.deleted', 'admission_period', p_id, 'success', 'server_action',
    to_jsonb(v_existing), null,
    jsonb_build_object(
      'description', 'Admission period was destructively removed through the admission-period RPC.',
      'auditContract', 'Delete and audit insert run inside one database function transaction.',
      'impact', jsonb_build_object(
        'prospectCount', coalesce(v_impact.prospect_count, 0),
        'answerCount', coalesce(v_impact.answer_count, 0),
        'requirementCount', coalesce(v_impact.requirement_count, 0),
        'assessmentCount', coalesce(v_impact.assessment_count, 0),
        'conversionCount', coalesce(v_impact.conversion_count, 0)
      )
    )
  );

  return query select p_id;
end;
$$;

revoke all on function public.delete_admission_period(uuid, text, uuid, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.delete_admission_period(uuid, text, uuid, timestamptz, text)
  to authenticated;

comment on function public.delete_admission_period(uuid, text, uuid, timestamptz, text) is
  'Destructive Admission Period removal. Requires an exact title match confirmation whenever any related record exists. Relies on existing on-delete-cascade (admissions_requirements) and on-delete-set-null (prospects, admissions_application_answers, admissions_assessments, admissions_conversions) foreign keys rather than manual cleanup.';
