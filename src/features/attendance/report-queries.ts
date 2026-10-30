"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  attachDebugDetail,
  ok,
  type ActionResult,
} from "@/lib/errors/action-result";
import {
  mapAttendanceRpcError,
  authorizeMutation,
  validationFailure,
} from "@/features/attendance/attendance-action-helpers";
import {
  getAttendanceDashboardSummarySchema,
  listStudentAttendanceSummarySchema,
} from "@/features/attendance/schemas";

export type AttendanceLevelSummaryRow = {
  academicLevelId: string | null;
  academicLevelName: string | null;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  totalRecorded: number;
  attendanceRate: number | null;
};

export type AttendanceDepartmentSummaryRow = {
  departmentId: string | null;
  departmentName: string | null;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  totalRecorded: number;
  attendanceRate: number | null;
};

export type AttendanceTrendRow = {
  sessionDate: string;
  presentCount: number;
  absentCount: number;
  lateCount: number;
};

export type AttendanceInstitutionSummary = {
  presentCount: number;
  absentCount: number;
  lateCount: number;
  totalRecorded: number;
  attendanceRate: number | null;
};

export type AttendanceDashboardSummary = {
  institutionSummary: AttendanceInstitutionSummary;
  academicLevelSummary: AttendanceLevelSummaryRow[];
  departmentSummary: AttendanceDepartmentSummaryRow[];
  trendSummary: AttendanceTrendRow[];
};

export type GetAttendanceDashboardSummaryInput = {
  tenantId: string;
  tenantSlug: string;
  fromDate: string;
  toDate: string;
  academicLevelId: string | null;
  departmentId: string | null;
};

// get_attendance_dashboard_summary returns jsonb built via
// jsonb_build_object with camelCase keys that already match this type
// 1:1 (mirroring get_finance_dashboard_summary's own shape) - unlike a
// plain `returns table(...)` RPC, a `numeric` value embedded in jsonb
// serializes as a real JSON number, not a PostgREST-stringified one, so
// no Number()/toNumberOrNull coercion is needed here (see
// listStudentAttendanceSummary below, which DOES need it, for the
// contrast).
export async function getAttendanceDashboardSummary(
  input: GetAttendanceDashboardSummaryInput,
): Promise<ActionResult<AttendanceDashboardSummary>> {
  const parsed = getAttendanceDashboardSummarySchema.safeParse(input);
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.read",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_attendance_dashboard_summary",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_from_date: parsed.data.fromDate,
      p_to_date: parsed.data.toDate,
      p_academic_level_id: parsed.data.academicLevelId,
      p_department_id: parsed.data.departmentId,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  return ok(data as unknown as AttendanceDashboardSummary);
}

export type StudentAttendanceSummaryRow = {
  studentId: string;
  firstName: string;
  lastName: string;
  admissionNumber: string | null;
  academicLevelName: string | null;
  departmentName: string | null;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  totalRecorded: number;
  attendanceRate: number | null;
};

type StudentAttendanceSummaryRawRow = {
  student_id: string;
  first_name: string;
  last_name: string;
  admission_number: string | null;
  academic_level_name: string | null;
  department_name: string | null;
  present_count: number;
  absent_count: number;
  late_count: number;
  total_recorded: number;
  attendance_rate: number | string | null;
};

export type ListStudentAttendanceSummaryInput = {
  tenantId: string;
  tenantSlug: string;
  fromDate: string;
  toDate: string;
  academicLevelId: string | null;
  departmentId: string | null;
  search?: string;
};

// list_student_attendance_summary is a plain `returns table(...)` RPC
// (not jsonb) - its `numeric` attendance_rate column arrives over
// PostgREST as a string, mirroring
// getAssessmentPerformanceOverview's own identical
// toNumberOrNull coercion for the same reason.
export async function listStudentAttendanceSummary(
  input: ListStudentAttendanceSummaryInput,
): Promise<ActionResult<StudentAttendanceSummaryRow[]>> {
  const parsed = listStudentAttendanceSummarySchema.safeParse(input);
  if (!parsed.success) {
    return validationFailure(parsed.error.flatten().fieldErrors);
  }

  const permission = await authorizeMutation(
    parsed.data.tenantId,
    "attendance.record.read",
  );
  if (!permission.ok) return permission;

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "list_student_attendance_summary",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_from_date: parsed.data.fromDate,
      p_to_date: parsed.data.toDate,
      p_academic_level_id: parsed.data.academicLevelId,
      p_department_id: parsed.data.departmentId,
      p_search: parsed.data.search ?? null,
    },
  );

  if (error) {
    return attachDebugDetail(
      mapAttendanceRpcError(error.message),
      error.message,
    );
  }

  const toNumberOrNull = (value: number | string | null): number | null =>
    value == null ? null : Number(value);

  return ok(
    ((data ?? []) as StudentAttendanceSummaryRawRow[]).map((row) => ({
      studentId: row.student_id,
      firstName: row.first_name,
      lastName: row.last_name,
      admissionNumber: row.admission_number,
      academicLevelName: row.academic_level_name,
      departmentName: row.department_name,
      presentCount: row.present_count,
      absentCount: row.absent_count,
      lateCount: row.late_count,
      totalRecorded: row.total_recorded,
      attendanceRate: toNumberOrNull(row.attendance_rate),
    })),
  );
}
