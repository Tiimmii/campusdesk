-- Post-launch enhancement (2026-09-05): notify pending-approval recipients.
--
-- Two gaps found while wiring email delivery for "things awaiting your
-- approval" (Epic 12's role proposals, Epic 7's assessment review):
--
-- 1. propose_role_template_change (000161) already creates an in-app
--    'role_approval' notification per recipient, and 000161 already added
--    'role_approval' to notifications_category_check and create_notification's
--    own module-slug case - the ENTIRE DB-side pipeline for this already
--    works. The only missing piece is the email half, which is a pure
--    TS-side fix (proposeCustomRole never called triggerPendingNotification
--    Emails) - no SQL change needed for that half, see custom-roles-actions.ts.
--
-- 2. submit_assessment_for_review (000071) has NO notification of any kind
--    today - an assessment becoming pending_review notifies no one, in-app
--    or email. This migration adds that: a recipient loop mirroring
--    propose_role_template_change's own exact shape (every OTHER active
--    holder of the reviewer role, excluding the submitter), reusing the
--    ALREADY-VALID 'examination' category (000139) - no constraint change
--    needed, that category already maps to the examinations module.
--
-- Recipients are looked up by role slug (school_administrator, hod) -
-- matching propose_role_template_change's own established shortcut exactly
-- (a hardcoded role-slug loop, not a fully general "who currently has this
-- permission via any grant path including custom-role overrides" query).
-- Known, accepted limitation carried over from that same precedent: a
-- hypothetical custom role independently granted examinations.assessment.
-- approve would not be notified here. Fixing that generally is a separate,
-- broader question, not this fix's job.

create or replace function public.submit_assessment_for_review(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_id uuid,
  p_expected_updated_at timestamptz
)
returns table (id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_existing public.assessments%rowtype;
  v_recipient record;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.manage');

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

  if v_existing.review_status = 'pending_review' then
    raise exception 'EXAMINATION_ASSESSMENT_ALREADY_PENDING_REVIEW';
  end if;
  if v_existing.review_status = 'approved' then
    raise exception 'EXAMINATION_ASSESSMENT_ALREADY_APPROVED';
  end if;

  update public.assessments
  set review_status = 'pending_review'
  where assessments.id = p_id;

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, previous_values, new_values, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.review_submitted', 'assessment', p_id, 'success', 'server_action',
    jsonb_build_object('review_status', v_existing.review_status),
    jsonb_build_object('review_status', 'pending_review'),
    jsonb_build_object('description', 'Assessment was submitted for HOD/School Administrator review through the examinations RPC.')
  );

  -- Notify every OTHER active reviewer (school_administrator/hod) - never
  -- the submitter themselves, matching propose_role_template_change's own
  -- "never notify the actor about their own action" convention.
  for v_recipient in
    select up.id as profile_id
    from public.memberships m
    join public.role_templates rt on rt.id = m.role_template_id
    join public.user_profiles up on up.id = m.user_profile_id
    where m.tenant_id = p_tenant_id
      and m.status = 'active'
      and m.deleted_at is null
      and rt.slug in ('school_administrator', 'hod')
      and up.id is distinct from v_actor.actor_profile_id
      and up.status = 'active'
      and up.deleted_at is null
  loop
    perform public.create_notification(
      p_tenant_id,
      v_recipient.profile_id,
      'examination',
      'An assessment needs your review',
      trim(v_existing.title) || ' was submitted for review before it can be scheduled.',
      '/' || p_tenant_slug || '/examinations/assessments',
      'assessment',
      p_id
    );
  end loop;

  return query select p_id;
end;
$$;

revoke all on function public.submit_assessment_for_review(uuid, text, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.submit_assessment_for_review(uuid, text, uuid, timestamptz) to authenticated;
