-- User-requested: "when I open a tenant I should be able to see their
-- data too... not just analyse but extract data" - Platform had no way to see
-- a specific school's own finance/examinations aggregates (only record
-- counts, get_platform_tenant_record_counts, 000106). Record-creation growth
-- (students/staff/guardians/prospects over time) is already covered by
-- get_platform_record_growth_series's p_tenant_id drill-down (000115) -
-- admissions/records data doesn't need a second RPC here. This adds the
-- two domains that do: finance and examinations.
--
-- Mirrors get_platform_tenant_record_counts' exact RLS-bypass shape
-- (has_platform_role('platform_super_admin') instead of a membership-scoped
-- actor resolver), NOT a call into get_finance_dashboard_summary/
-- get_assessment_performance_overview - those are gated by
-- resolve_finance_actor/resolve_examination_actor, which require a real
-- membership in the TARGET tenant that Platform, by definition, doesn't have.
-- Duplicated here deliberately, matching this codebase's own established
-- "narrow, dedicated Platform bypass function" precedent rather than
-- widening a shared, membership-gated actor resolver's trust boundary.
--
-- Examinations pass rate is computed pooled (weighted by submission
-- volume across all assessments), not as an average of each assessment's
-- own pass rate the tenant-side get_assessment_performance_overview
-- returns per-row - a deliberate simplification for a single cross-
-- assessment summary number, not a bug.
create or replace function public.get_platform_tenant_domain_summary(
  p_tenant_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_finance jsonb;
  v_examinations jsonb;
begin
  if not public.has_platform_role('platform_super_admin') then
    raise exception 'PLATFORM_TENANT_DOMAIN_SUMMARY_FORBIDDEN';
  end if;

  select jsonb_build_object(
    'categorySummary', coalesce(jsonb_agg(jsonb_build_object(
      'paymentCategoryName', t.payment_category_name,
      'totalAmount', t.total_amount,
      'paymentCount', t.payment_count
    )), '[]'::jsonb),
    'totalOutstandingBalance', coalesce((
      select sum(b.balance_due)
      from public.finance_student_balances_base(p_tenant_id) b
    ), 0)
  )
  into v_finance
  from (
    select
      pc.name as payment_category_name,
      coalesce(sum(p.amount), 0) as total_amount,
      count(p.id) as payment_count
    from public.payment_categories pc
    left join public.payments p on p.payment_category_id = pc.id and p.tenant_id = p_tenant_id
    where pc.tenant_id = p_tenant_id
    group by pc.id, pc.name
  ) t;

  select jsonb_build_object(
    'completedAssessmentCount', coalesce(count(distinct a.id) filter (where a.status = 'completed'), 0),
    'totalSubmittedCount', coalesce(count(*) filter (where s.status = 'submitted'), 0),
    'totalGradedCount', coalesce(count(*) filter (where s.status = 'submitted' and s.grading_status = 'graded'), 0),
    'averagePassRate',
      case
        when count(*) filter (
          where s.status = 'submitted' and s.grading_status = 'graded' and a.passing_score is not null
        ) > 0
        then round(
          count(*) filter (
            where s.status = 'submitted' and s.grading_status = 'graded'
              and a.passing_score is not null and s.total_score >= a.passing_score
          )::numeric
          / count(*) filter (
            where s.status = 'submitted' and s.grading_status = 'graded' and a.passing_score is not null
          ) * 100, 1
        )
        else null
      end
  )
  into v_examinations
  from public.assessments a
  left join public.assessment_sessions s
    on s.assessment_id = a.id and s.tenant_id = p_tenant_id and s.superseded_at is null
  where a.tenant_id = p_tenant_id;

  return jsonb_build_object('finance', v_finance, 'examinations', v_examinations);
end;
$$;

revoke all on function public.get_platform_tenant_domain_summary(uuid) from public, anon, authenticated;
grant execute on function public.get_platform_tenant_domain_summary(uuid) to authenticated;

comment on function public.get_platform_tenant_domain_summary(uuid)
is 'Platform-only cross-tenant finance/examinations aggregate summary for one school (payments by category, outstanding balance, examinations conducted/graded/pooled pass rate) - security definer bypass of resolve_finance_actor/resolve_examination_actor''s membership requirement, gated on has_platform_role(''platform_super_admin'') instead, mirroring get_platform_tenant_record_counts'' identical shape.';
