import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  getOwnLinkedStudentAttendanceLogSchema,
  getOwnLinkedStudentsAttendanceSummarySchema,
} from "@/features/attendance/schemas";

// S17-7 (Story 13.7) - self-service (auth.uid()) reads for the parent/
// guardian attendance view, mirroring guardian-dashboard-queries.ts's own
// null-on-error/empty-array-on-error leniency (Scope Decision 3) rather
// than the staff-facing ActionResult convention. A disabled-visibility
// toggle or no-resolvable-guardian-account error both degrade to an empty
// result here - the page itself (not this layer) decides what empty means
// to show (a NotAvailableState, not a raw error).

export type OwnLinkedStudentAttendanceSummary = {
  studentId: string;
  firstName: string;
  lastName: string;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  totalRecorded: number;
  attendanceRate: number | null;
};

type SummaryRawRow = {
  student_id: string;
  first_name: string;
  last_name: string;
  present_count: number;
  absent_count: number;
  late_count: number;
  total_recorded: number;
  attendance_rate: number | string | null;
};

// get_own_linked_students_attendance_summary is a plain `returns table(...)`
// RPC (not jsonb) - its `numeric` attendance_rate column arrives over
// PostgREST as a string, mirroring listStudentAttendanceSummary's own
// identical toNumberOrNull coercion for the same reason (report-queries.ts).
function toNumberOrNull(value: number | string | null): number | null {
  return value == null ? null : Number(value);
}

export async function getOwnLinkedStudentsAttendanceSummary(
  tenantId: string,
  tenantSlug: string,
  fromDate: string,
  toDate: string,
): Promise<OwnLinkedStudentAttendanceSummary[]> {
  // Code review fix: this schema existed but was never actually called -
  // a malformed input (e.g. a reversed/garbled date range reaching this
  // function directly) silently fell through to the RPC's own
  // ATTENDANCE_VISIBILITY_INVALID_DATE_RANGE exception, indistinguishable
  // from every other degraded-to-empty case below. Validating here first
  // doesn't change the OUTCOME (still an empty array, matching this file's
  // own established leniency) but keeps the Zod schema a real, exercised
  // guard rather than dead code the unit test only checked was defined.
  const parsed = getOwnLinkedStudentsAttendanceSummarySchema.safeParse({
    tenantId,
    tenantSlug,
    fromDate,
    toDate,
  });
  if (!parsed.success) {
    return [];
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_own_linked_students_attendance_summary",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_from_date: parsed.data.fromDate,
      p_to_date: parsed.data.toDate,
    },
  );

  if (error) {
    return [];
  }

  return ((data ?? []) as SummaryRawRow[]).map((row) => ({
    studentId: row.student_id,
    firstName: row.first_name,
    lastName: row.last_name,
    presentCount: row.present_count,
    absentCount: row.absent_count,
    lateCount: row.late_count,
    totalRecorded: row.total_recorded,
    attendanceRate: toNumberOrNull(row.attendance_rate),
  }));
}

export type OwnLinkedStudentAttendanceLogEntry = {
  sessionDate: string;
  subjectName: string;
  status: string;
  method: string;
};

type LogRawRow = {
  session_date: string;
  subject_name: string;
  status: string;
  method: string;
};

export async function getOwnLinkedStudentAttendanceLog(
  tenantId: string,
  tenantSlug: string,
  studentId: string,
  fromDate: string,
  toDate: string,
): Promise<OwnLinkedStudentAttendanceLogEntry[]> {
  // Code review fix: see the identical fix/comment in
  // getOwnLinkedStudentsAttendanceSummary above - this schema was also
  // defined but never called.
  const parsed = getOwnLinkedStudentAttendanceLogSchema.safeParse({
    tenantId,
    tenantSlug,
    studentId,
    fromDate,
    toDate,
  });
  if (!parsed.success) {
    return [];
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "get_own_linked_student_attendance_log",
    {
      p_tenant_id: parsed.data.tenantId,
      p_tenant_slug: parsed.data.tenantSlug,
      p_student_id: parsed.data.studentId,
      p_from_date: parsed.data.fromDate,
      p_to_date: parsed.data.toDate,
    },
  );

  if (error) {
    return [];
  }

  return ((data ?? []) as LogRawRow[]).map((row) => ({
    sessionDate: row.session_date,
    subjectName: row.subject_name,
    status: row.status,
    method: row.method,
  }));
}
