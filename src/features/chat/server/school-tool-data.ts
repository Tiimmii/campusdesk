import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { TenantActorContext } from "@/lib/tenant/context";
import { listAssessments } from "@/features/examinations/examination-queries";
import { searchPeople } from "@/features/desk/people-search-action";
import { fetchStudentFeeBalances } from "@/features/finance/balance-list-query";
import { listPublishedAssessmentResults } from "@/features/examinations/assessment-publication-actions";
import { listStudentOpenAssessments } from "@/features/examinations/assessment-session-actions";
import {
  getOwnLinkedStudents,
  getOwnLinkedStudentsFeeSummary,
  listOwnLinkedStudentsPublishedResults,
} from "@/features/records/guardian-dashboard-queries";
import type { AttendanceDashboardSummary } from "@/features/attendance/report-queries";
import type { SchoolToolData } from "../tools/school-tools.ts";

// Production data for the school tools. Every call here goes through the
// signed-in user's own Supabase session (cookies), exactly as the page that
// owns the data does, so the database's access rules decide what comes back
// (AD-8). Nothing in this file may use the service role.
export function createSchoolToolData(
  context: TenantActorContext,
): SchoolToolData {
  const tenantId = context.tenant.id;
  const slug = context.tenant.slug;

  return {
    async markingQueue() {
      const supabase = await createServerSupabaseClient();
      const { data, error } = await supabase.rpc("list_desk_marking_queue", {
        p_tenant_id: tenantId,
        p_tenant_slug: slug,
      });
      if (error) throw new Error(error.message);
      return (
        (data ?? []) as {
          assessment_id: string;
          assessment_title: string;
          waiting_count: number;
          oldest_submitted_at: string | null;
        }[]
      ).map((row) => ({
        assessmentId: row.assessment_id,
        title: row.assessment_title,
        waiting: row.waiting_count,
        oldestSubmittedAt: row.oldest_submitted_at,
      }));
    },

    async owingStudents(status) {
      const supabase = await createServerSupabaseClient();
      const result = await fetchStudentFeeBalances(supabase, tenantId, slug, {
        search: "",
        status: "all",
        departmentId: "all",
        academicLevelId: "all",
        balanceStatus: status,
        page: 1,
        pageSize: 100,
      });
      return {
        total: result.totalCount,
        rows: result.rows.map((row) => ({
          name: `${row.firstName} ${row.lastName}`,
          level: row.academicLevelName,
          owing: row.balanceDue,
          paid: row.amountPaid,
        })),
      };
    },

    async ownResults() {
      const result = await listPublishedAssessmentResults(tenantId, slug);
      if (!result.ok) throw new Error(result.error.code);
      return result.data.results.map((row) => ({
        title: row.assessmentTitle,
        score: row.totalScore,
        max: row.maxPossibleScore,
        passing: row.passingScore,
        publishedAt: row.resultsPublishedAt,
      }));
    },

    async openAssessments() {
      const result = await listStudentOpenAssessments(tenantId, slug);
      if (!result.ok) throw new Error(result.error.code);
      return result.data.assessments.map((row) => ({
        id: row.id,
        title: row.title,
        durationMinutes: row.durationMinutes,
        closesAt: row.scheduledClosesAt,
      }));
    },

    async ownFees() {
      const supabase = await createServerSupabaseClient();
      const { data, error } = await supabase.rpc(
        "get_own_student_fee_summary",
        {
          p_tenant_id: tenantId,
          p_tenant_slug: slug,
        },
      );
      if (error) throw new Error(error.message);
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) return null;
      return {
        amountDue: Number(row.amount_due ?? 0),
        amountPaid: Number(row.amount_paid ?? 0),
        balanceDue: Number(row.balance_due ?? 0),
      };
    },

    async childrenResults() {
      const rows = await listOwnLinkedStudentsPublishedResults(tenantId, slug);
      return rows.map((row) => ({
        studentName: row.studentName,
        title: row.assessmentTitle,
        score: row.totalScore,
        max: row.maxPossibleScore,
        passing: row.passingScore,
        publishedAt: row.resultsPublishedAt,
      }));
    },

    async assessmentStatus() {
      const rows = await listAssessments(tenantId);
      return rows.map((row) => ({
        title: row.title,
        status: row.status,
        subject: row.subjectName,
        level: row.academicLevelName,
        opensAt: row.scheduledOpensAt,
        closesAt: row.scheduledClosesAt,
      }));
    },

    async calendar() {
      const supabase = await createServerSupabaseClient();
      const [sessions, terms] = await Promise.all([
        supabase
          .from("academic_sessions")
          .select("name, start_date, end_date, status")
          .eq("tenant_id", tenantId)
          .order("start_date", { ascending: false })
          .limit(5),
        supabase
          .from("academic_terms")
          .select(
            "name, start_date, end_date, status, academic_sessions ( name )",
          )
          .eq("tenant_id", tenantId)
          .order("start_date", { ascending: false })
          .limit(10),
      ]);
      if (sessions.error) throw new Error(sessions.error.message);
      if (terms.error) throw new Error(terms.error.message);
      return {
        sessions: (sessions.data ?? []).map((row) => ({
          name: row.name as string,
          start: row.start_date as string | null,
          end: row.end_date as string | null,
          status: row.status as string,
        })),
        terms: (terms.data ?? []).map((row) => {
          const session = row.academic_sessions as
            | { name: string }
            | { name: string }[]
            | null;
          return {
            name: row.name as string,
            session: Array.isArray(session)
              ? (session[0]?.name ?? null)
              : (session?.name ?? null),
            start: row.start_date as string | null,
            end: row.end_date as string | null,
            status: row.status as string,
          };
        }),
      };
    },

    async attendanceSummary(days) {
      const supabase = await createServerSupabaseClient();
      const to = new Date();
      const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
      const day = (date: Date) => date.toISOString().slice(0, 10);
      const { data, error } = await supabase.rpc(
        "get_attendance_dashboard_summary",
        {
          p_tenant_id: tenantId,
          p_tenant_slug: slug,
          p_from_date: day(from),
          p_to_date: day(to),
          p_academic_level_id: null,
          p_department_id: null,
        },
      );
      if (error) throw new Error(error.message);
      const summary = data as unknown as AttendanceDashboardSummary;
      return {
        from: day(from),
        to: day(to),
        present: summary.institutionSummary.presentCount,
        absent: summary.institutionSummary.absentCount,
        late: summary.institutionSummary.lateCount,
        total: summary.institutionSummary.totalRecorded,
        rate: summary.institutionSummary.attendanceRate,
        byLevel: summary.academicLevelSummary.map((row) => ({
          level: row.academicLevelName,
          rate: row.attendanceRate,
          total: row.totalRecorded,
        })),
      };
    },

    async findPeople(term) {
      // searchPeople runs as the viewer, so row-level security decides who
      // can be found.
      const hits = await searchPeople(slug, term);
      return hits.map((hit) => ({
        kind: hit.kind,
        name: hit.name,
        detail: hit.detail,
      }));
    },

    async childrenFees() {
      const [children, fees] = await Promise.all([
        getOwnLinkedStudents(tenantId, slug),
        getOwnLinkedStudentsFeeSummary(tenantId, slug),
      ]);
      return children.flatMap((child) => {
        const fee = fees.find((f) => f.studentId === child.studentId);
        return fee
          ? [
              {
                studentName: `${child.firstName} ${child.lastName}`,
                amountDue: fee.amountDue,
                amountPaid: fee.amountPaid,
                balanceDue: fee.balanceDue,
                status: fee.balanceStatus,
              },
            ]
          : [];
      });
    },
  };
}
