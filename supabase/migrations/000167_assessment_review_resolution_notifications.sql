-- Live user follow-up (2026-09-05): review_assessment (000071) has never
-- notified anyone when a decision is actually made - the submitter had no
-- way to learn their assessment was approved or sent back for changes
-- short of manually re-checking the page. Mirrors resolve_role_template_
-- change's own already-shipped pattern (000164): notify the ORIGINAL
-- actor on both outcomes, in-app via create_notification, reusing the
-- already-valid 'examination' category (000139, extended 000161) - no
-- category-check change needed.
--
-- assessments has no dedicated "submitted_by" column (submit_assessment_
-- for_review is gated by examinations.assessment.manage + assessment
-- scope, not restricted to the original creator, so who actually clicked
-- "submit" isn't captured anywhere queryable at review time) -
-- created_by_profile_id is used as the practical stand-in, matching this
-- feature's own established shortcut precedent (000165's hardcoded
-- school_administrator/hod recipient loop, rather than a fully general
-- permission-based query). In the overwhelming common case the creator is
-- also the one who submits their own assessment for review.
--
-- Same signature as 000071's own definition - CREATE OR REPLACE is safe
-- here (arg count/types unchanged).

create or replace function public.review_assessment(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_decision text,
  p_notes text
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.assessments%rowtype;
  v_notes text := nullif(trim(p_notes), '');
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.approve');

  select * into v_existing
  from public.assessments a
  where a.id = p_id and a.tenant_id = p_tenant_id
  for update;

  if v_existing.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if v_existing.updated_at <> p_expected_updated_at then
    raise exception 'EXAMINATION_ASSESSMENT_STALE';
  end if;

  if not public.has_assessment_scope(p_tenant_id, v_existing.academic_level_id, v_existing.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  if v_existing.status <> 'draft' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_DRAFT';
  end if;

  if v_existing.review_status <> 'pending_review' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_PENDING_REVIEW';
  end if;

  if p_decision not in ('approved', 'changes_requested') then
    raise exception 'EXAMINATION_ASSESSMENT_INVALID_REVIEW_DECISION';
  end if;

  if p_decision = 'changes_requested' and v_notes is null then
    raise exception 'EXAMINATION_ASSESSMENT_REVIEW_NOTES_REQUIRED';
  end if;

  update public.assessments
  set review_status = p_decision,
      review_notes = case when p_decision = 'changes_requested' then v_notes else null end
  where assessments.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.reviewed', 'assessment', p_id, 'success', 'server_action',
    jsonb_build_object('review_status', v_existing.review_status),
    jsonb_build_object('review_status', p_decision, 'review_notes', v_notes),
    jsonb_build_object('description', 'Assessment review decision recorded through the examinations RPC.', 'decision', p_decision)
  );

  if v_existing.created_by_profile_id is not null
    and v_existing.created_by_profile_id is distinct from v_actor.actor_profile_id then
    perform public.create_notification(
      p_tenant_id,
      v_existing.created_by_profile_id,
      'examination',
      case
        when p_decision = 'approved' then 'Your assessment was approved'
        else 'Your assessment needs changes'
      end,
      case
        when p_decision = 'approved' then trim(v_existing.title) || ' was reviewed and approved.'
        else trim(v_existing.title) || ' was reviewed and sent back for changes: ' || coalesce(v_notes, '')
      end,
      '/' || p_tenant_slug || '/examinations/assessments',
      'assessment',
      p_id
    );
  end if;

  return query select p_id;
end;
$$;

revoke all on function public.review_assessment(uuid, text, uuid, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.review_assessment(uuid, text, uuid, timestamptz, text, text) to authenticated;
