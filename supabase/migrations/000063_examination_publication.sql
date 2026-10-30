-- S11-5 (Epic 7, Story 7.5): Publish results with approval gates.
--
-- 000062 is unpushed as of this migration's creation, but this story's
-- schema changes still belong in their own migration (000063), not
-- folded into 000062 - each story in this epic maps to its own migration
-- file (000059=7.1, 000060=7.2, 000061=7.3, 000062=7.4), and that
-- boundary is kept even when the previous one happens to still be local.
-- `alter table` targets assessments (000060, pushed to remote - verify
-- again via `npx supabase migration list` before assuming). assessments
-- has RLS enabled AND a plain `grant select ... to authenticated`
-- (verified directly: `000060` line ~192), gated by an RLS select policy
-- checking .read + scope + module-active - not "no grants at all" the
-- way 000061's participant-facing tables are (code review fix: an
-- earlier draft of this comment inaccurately described assessments the
-- same way as those tables). results_published_at is a plain column on
-- an already-readable row, so it needs no special handling here.
--
-- The real "approval gate" here is examinations.assessment.publish being
-- granted to school_administrator ONLY - unlike every other permission in
-- this domain (.manage/.read/.grade are all three-role). A teacher who
-- can grade (000062) cannot unilaterally publish; that escalation is the
-- entire V1 approval-gate mechanism (a single server-checked permission
-- tier, not a multi-step chain - see this story's own Resolved Decision
-- 1/8 for why that's intentional, not a shortcut).
--
-- Publication is assessment-level (one results_published_at column on
-- assessments), not per-session - matches the prior-art comparison doc's
-- endorsed "review before broadcast" shape: one deliberate, pre-flight-
-- validated action publishes every eligible submission at once.
--
-- get_published_assessment_result is the first student-facing (non-exam-
-- taking) read RPC in this domain. It is deliberately NOT service_role-
-- only - it resolves a real auth.uid() (a signed-in student), the exact
-- bridge start_assessment_session (000061) already established, unlike
-- 000061's access-code path which has no auth.uid() at all. No guardian-
-- facing equivalent exists or is added here - guardians have no
-- authentication mechanism anywhere in this codebase yet
-- (000019_parent_guardian_records_foundation.sql's own header comment:
-- "parent-portal sign-in is explicitly future scope"), confirmed still
-- true by grepping every migration before writing this one.

-- ---------------------------------------------------------------------------
-- Permission
-- ---------------------------------------------------------------------------

with permission_rows(code, module_slug, area, action, description, sensitivity) as (
  values
    ('examinations.assessment.publish', 'examinations', 'assessment', 'publish', 'Publish final assessment results, making them visible to the students they belong to - the approval gate distinct from grading.', 'sensitive')
)
insert into public.permissions (code, module_id, area, action, description, sensitivity)
select pr.code, m.id, pr.area, pr.action, pr.description, pr.sensitivity
from permission_rows pr
join public.modules m on m.slug = pr.module_slug
on conflict (code) do update
set module_id = excluded.module_id,
    area = excluded.area,
    action = excluded.action,
    description = excluded.description,
    sensitivity = excluded.sensitivity,
    updated_at = now();

-- Deliberately excludes teacher/hod - they hold examinations.assessment.grade
-- (000062) but not this. Publication requires escalating to school-
-- administrator authority; without this narrowing, "publication
-- authority" (AC2) would be indistinguishable from grading authority.
with mapping_rows(role_slug, permission_code, locked) as (
  values
    ('school_administrator', 'examinations.assessment.publish', true)
)
insert into public.role_template_permissions (role_template_id, permission_id, granted, locked)
select rt.id, p.id, true, mr.locked
from mapping_rows mr
join public.role_templates rt on rt.slug = mr.role_slug
join public.permissions p on p.code = mr.permission_code
on conflict (role_template_id, permission_id) do update
set granted = excluded.granted,
    locked = excluded.locked,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- results_published_at - forward-fix onto 000060's already-pushed
-- assessments table. Nullable: null IS the draft/unpublished state, not a
-- sentinel value. No unpublish RPC in V1 (not requested by any AC, and
-- this domain's established discipline is not to build reversal tooling
-- nobody asked for) - a known, documented limitation, not an oversight.
-- ---------------------------------------------------------------------------

alter table public.assessments
  add column results_published_at timestamptz;

-- ---------------------------------------------------------------------------
-- publish_assessment_results - staff-facing, gated by
-- examinations.assessment.publish + has_assessment_scope. Locks the
-- assessment row before its pre-flight checks (mirroring the row-locking
-- fix 000062's own code review applied to recompute_assessment_session_
-- grading) so two near-simultaneous publish attempts on the same
-- assessment serialize instead of racing. Pre-flight validation, all
-- server-side: assessment must be 'completed' (reuses 000061's Inngest-
-- driven status signal, not a second "has this ended" check), at least
-- one submitted session must exist, and every submitted session must
-- already be fully graded (grading_status = 'graded', 000062) - no
-- partial publication. Audited exactly once per successful call.
-- Idempotent (code review fix): a second publish call on an already-
-- published assessment returns the existing state without re-running
-- the update or inserting a second audit_events row - re-publishing
-- previously shifted results_published_at to a new timestamp and
-- duplicated the audit trail, which is not actually harmless.
-- ---------------------------------------------------------------------------

create or replace function public.publish_assessment_results(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (id uuid, results_published_at timestamptz, published_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor record;
  v_assessment public.assessments%rowtype;
  v_total_submitted integer;
  v_not_graded integer;
  v_module_id uuid;
  v_published_at timestamptz;
begin
  select * into v_actor from public.resolve_examination_actor(p_tenant_id, p_tenant_slug, 'examinations.assessment.publish');

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id
  for update;

  if v_assessment.id is null then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_FOUND';
  end if;
  if not public.has_assessment_scope(p_tenant_id, v_assessment.academic_level_id, v_assessment.department_id) then
    raise exception 'EXAMINATION_FORBIDDEN';
  end if;

  select count(*)
  into v_total_submitted
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id and s.assessment_id = p_assessment_id and s.status = 'submitted';

  if v_assessment.results_published_at is not null then
    return query select v_assessment.id, v_assessment.results_published_at, v_total_submitted;
    return;
  end if;

  if v_assessment.status <> 'completed' then
    raise exception 'EXAMINATION_ASSESSMENT_NOT_COMPLETED';
  end if;

  if v_total_submitted = 0 then
    raise exception 'EXAMINATION_NO_SUBMISSIONS_TO_PUBLISH';
  end if;

  select count(*)
  into v_not_graded
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id
    and s.assessment_id = p_assessment_id
    and s.status = 'submitted'
    and s.grading_status <> 'graded';

  if v_not_graded > 0 then
    raise exception 'EXAMINATION_GRADING_INCOMPLETE';
  end if;

  update public.assessments
  set results_published_at = now()
  where id = p_assessment_id and tenant_id = p_tenant_id
  returning assessments.results_published_at into v_published_at;

  select mo.id into v_module_id from public.modules mo where mo.slug = 'examinations';

  insert into public.audit_events (
    tenant_id, actor_profile_id, actor_auth_user_id, membership_id, module_id,
    action, entity_type, entity_id, outcome, source, data
  )
  values (
    p_tenant_id, v_actor.actor_profile_id, v_actor.actor_auth_user_id, v_actor.membership_id, v_actor.module_id,
    'examinations.assessment.results_published', 'assessment', p_assessment_id, 'success', 'server_action',
    jsonb_build_object('description', 'Assessment results were published through the examinations RPC.', 'published_count', v_total_submitted)
  );

  return query select p_assessment_id, v_published_at, v_total_submitted;
end;
$$;

revoke all on function public.publish_assessment_results(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.publish_assessment_results(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- get_published_assessment_result - the first student-facing (non-exam-
-- taking) read RPC in this domain. Resolves auth.uid() -> student_accounts
-- -> students.id (000024's exact established bridge, reused verbatim by
-- start_assessment_session in 000061) - a student can only ever read
-- their OWN result, never a client-supplied student id. Returns data only
-- if the assessment is published AND the student's own session reached
-- status = 'submitted' - both checks required, neither is optional.
-- Never returns correct_answer (extends 000061's Resolved Decision 11 -
-- "never expose correct_answer to a participant" - forward into the
-- published-result view: assessment_questions explicitly allows the same
-- question-bank question to be reused across future assessments, 000060's
-- whole design, so a published answer key would compromise it indefinitely,
-- not just for the duration of one exam). Computes total_points inline
-- rather than calling get_assessment_total_points (000060) - that RPC
-- gates on examinations.assessment.read, which a student never holds, and
-- would incorrectly reject the very caller this RPC exists to serve; this
-- function is already security definer, so no separate gate is needed for
-- a purely-derived sum over rows the caller is otherwise authorized to see.
--
-- Also requires the student's OWN session to be grading_status = 'graded'
-- (code review fix, closes a no-partial-publication gap): a session still
-- in_progress when publish_assessment_results ran its pre-flight check
-- can submit afterward (submit_assessment_session has no assessments.
-- status gate), landing an ungraded/incomplete result that would
-- otherwise be served as "published" anyway. That straggler simply shows
-- no result yet - self-healing once grading actually completes - instead
-- of needing an unpublish/republish mechanism (Resolved Decision 2/8).
-- Returns options (from the answer's own snapshot, question_options,
-- matching this RPC's existing prompt-snapshot preference) so a
-- multiple_choice answer can be resolved to its label, not shown as a
-- raw option id.
-- ---------------------------------------------------------------------------

create or replace function public.get_published_assessment_result(
  p_tenant_id uuid,
  p_tenant_slug text,
  p_assessment_id uuid
)
returns table (
  session_id uuid,
  assessment_title text,
  status text,
  total_score numeric,
  max_possible_score numeric,
  passing_score numeric,
  submitted_at timestamptz,
  questions jsonb
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_student_account public.student_accounts%rowtype;
  v_student public.students%rowtype;
  v_assessment public.assessments%rowtype;
  v_session public.assessment_sessions%rowtype;
  v_total_points numeric;
begin
  if v_auth_user_id is null then
    raise exception 'EXAMINATION_RESULT_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'EXAMINATION_RESULT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'EXAMINATION_RESULT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'EXAMINATION_RESULT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'examinations') then
    raise exception 'EXAMINATION_RESULT_MODULE_DISABLED';
  end if;

  select sa.*
  into v_student_account
  from public.student_accounts sa
  where sa.user_profile_id = v_profile_id
    and sa.tenant_id = p_tenant_id;

  if v_student_account.id is null then
    raise exception 'EXAMINATION_RESULT_NO_STUDENT_ACCOUNT';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_student_account.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'EXAMINATION_RESULT_STUDENT_NOT_FOUND';
  end if;

  select *
  into v_assessment
  from public.assessments a
  where a.id = p_assessment_id and a.tenant_id = p_tenant_id;

  if v_assessment.id is null or v_assessment.results_published_at is null then
    raise exception 'EXAMINATION_RESULT_NOT_AVAILABLE';
  end if;

  select *
  into v_session
  from public.assessment_sessions s
  where s.tenant_id = p_tenant_id
    and s.assessment_id = p_assessment_id
    and s.student_id = v_student.id;

  if v_session.id is null or v_session.status <> 'submitted' then
    raise exception 'EXAMINATION_RESULT_NOT_AVAILABLE';
  end if;
  if v_session.grading_status <> 'graded' then
    raise exception 'EXAMINATION_RESULT_NOT_AVAILABLE';
  end if;

  select coalesce(sum(coalesce(aq.points_override, q.points)), 0)
  into v_total_points
  from public.assessment_questions aq
  join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
  where aq.assessment_id = p_assessment_id and aq.tenant_id = p_tenant_id;

  return query
  select
    v_session.id,
    v_assessment.title,
    v_session.status,
    v_session.total_score,
    v_total_points,
    v_assessment.passing_score,
    v_session.submitted_at,
    coalesce(qs.questions, '[]'::jsonb)
  from (
    select
      jsonb_agg(
        jsonb_build_object(
          'assessmentQuestionId', aq.id,
          'sequence', aq.sequence,
          'type', q.type,
          'prompt', coalesce(sa.question_prompt, q.prompt),
          'options', coalesce(sa.question_options, q.options),
          'answer', sa.answer,
          'score', sa.score,
          'feedback', sa.feedback
        )
        order by aq.sequence
      ) as questions
    from public.assessment_questions aq
    join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
    left join public.assessment_session_answers sa
      on sa.session_id = v_session.id and sa.assessment_question_id = aq.id and sa.tenant_id = p_tenant_id
    where aq.tenant_id = p_tenant_id and aq.assessment_id = p_assessment_id
  ) qs;
end;
$$;

revoke all on function public.get_published_assessment_result(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.get_published_assessment_result(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- list_published_assessment_results - the browsable counterpart to
-- get_published_assessment_result, same auth.uid() -> student_accounts
-- bridge and the same three-condition gate (assessment published, the
-- student's own session submitted, AND that session fully graded - code
-- review fix, same no-partial-publication reasoning as the RPC above). A
-- student needs a way to see which assessments have a result to look at
-- before they'd have any way to already know a specific assessment id -
-- the same "list needed before detail" reasoning 000061's
-- list_assessment_sessions_for_support already established for the
-- ICT-support view.
-- ---------------------------------------------------------------------------

create or replace function public.list_published_assessment_results(
  p_tenant_id uuid,
  p_tenant_slug text
)
returns table (
  assessment_id uuid,
  assessment_title text,
  total_score numeric,
  max_possible_score numeric,
  passing_score numeric,
  submitted_at timestamptz,
  results_published_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auth_user_id uuid := auth.uid();
  v_profile_id uuid;
  v_tenant public.tenants%rowtype;
  v_student_account public.student_accounts%rowtype;
  v_student public.students%rowtype;
begin
  if v_auth_user_id is null then
    raise exception 'EXAMINATION_RESULT_AUTH_REQUIRED';
  end if;

  select up.id
  into v_profile_id
  from public.user_profiles up
  where up.auth_user_id = v_auth_user_id
    and up.status = 'active'
    and up.deleted_at is null;

  if v_profile_id is null then
    raise exception 'EXAMINATION_RESULT_PROFILE_REQUIRED';
  end if;

  select *
  into v_tenant
  from public.tenants t
  where t.id = p_tenant_id
    and t.slug = p_tenant_slug
    and t.tenant_type = 'school'
    and t.deleted_at is null;

  if v_tenant.id is null then
    raise exception 'EXAMINATION_RESULT_TENANT_NOT_FOUND';
  end if;
  if v_tenant.status not in ('setup', 'active') then
    raise exception 'EXAMINATION_RESULT_TENANT_NOT_ACTIVE';
  end if;

  if not public.has_active_tenant_module(p_tenant_id, 'examinations') then
    raise exception 'EXAMINATION_RESULT_MODULE_DISABLED';
  end if;

  select sa.*
  into v_student_account
  from public.student_accounts sa
  where sa.user_profile_id = v_profile_id
    and sa.tenant_id = p_tenant_id;

  if v_student_account.id is null then
    raise exception 'EXAMINATION_RESULT_NO_STUDENT_ACCOUNT';
  end if;

  select *
  into v_student
  from public.students s
  where s.id = v_student_account.student_id
    and s.tenant_id = p_tenant_id
    and s.status = 'active';

  if v_student.id is null then
    raise exception 'EXAMINATION_RESULT_STUDENT_NOT_FOUND';
  end if;

  return query
  select
    a.id,
    a.title,
    s.total_score,
    coalesce((
      select sum(coalesce(aq.points_override, q.points))
      from public.assessment_questions aq
      join public.questions q on q.id = aq.question_id and q.tenant_id = p_tenant_id
      where aq.assessment_id = a.id and aq.tenant_id = p_tenant_id
    ), 0),
    a.passing_score,
    s.submitted_at,
    a.results_published_at
  from public.assessment_sessions s
  join public.assessments a on a.id = s.assessment_id and a.tenant_id = p_tenant_id
  where s.tenant_id = p_tenant_id
    and s.student_id = v_student.id
    and s.status = 'submitted'
    and s.grading_status = 'graded'
    and a.results_published_at is not null
  order by a.results_published_at desc;
end;
$$;

revoke all on function public.list_published_assessment_results(uuid, text) from public, anon, authenticated;
grant execute on function public.list_published_assessment_results(uuid, text) to authenticated;
