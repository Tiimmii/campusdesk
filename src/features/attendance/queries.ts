import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { loadAttendanceSessionSchema } from "@/features/attendance/schemas";

export type AttendanceRosterEntry = {
  studentId: string;
  studentFirstName: string;
  studentLastName: string;
  status: "present" | "absent" | "late" | null;
};

export type AttendanceSessionRoster = {
  attendanceSessionId: string | null;
  roster: AttendanceRosterEntry[];
};

type Row = {
  attendance_session_id: string | null;
  student_id: string;
  student_first_name: string;
  student_last_name: string;
  status: "present" | "absent" | "late" | null;
};

// Backs Subtask 3.4/AC2 - the roster view must tell "not yet recorded"
// (status: null) apart from "recorded present," so a Teacher opening a
// fresh session sees a genuinely blank state rather than everyone
// pre-marked absent. `null` return means "couldn't load," matching this
// codebase's own null-on-error convention (e.g. listPermissionCatalog) -
// distinct from "no session exists yet," which is a normal, valid state
// (attendanceSessionId: null, every roster row's status: null).
export async function loadAttendanceSession(
  tenantId: string,
  tenantSlug: string,
  subjectId: string,
  academicLevelId: string | null,
  departmentId: string | null,
  sessionDate: string,
): Promise<AttendanceSessionRoster | null> {
  // Code review fix: this receives raw strings straight from page.tsx's
  // searchParams (URL-controlled) with nothing validating their shape
  // before now - loadAttendanceSessionSchema existed but was never
  // actually wired in. A malformed value degrades to the same "couldn't
  // load" null this function already returns on any RPC error, rather
  // than an unhandled throw.
  const parsed = loadAttendanceSessionSchema.safeParse({
    tenantId,
    tenantSlug,
    subjectId,
    academicLevelId,
    departmentId,
    sessionDate,
  });
  if (!parsed.success) {
    console.error(
      "[attendance-queries] loadAttendanceSession received invalid input:",
      parsed.error.flatten(),
    );
    return null;
  }

  const supabase = await createServerSupabaseClient();

  const { data, error } = await supabase.rpc("list_attendance_session", {
    p_tenant_id: parsed.data.tenantId,
    p_tenant_slug: parsed.data.tenantSlug,
    p_subject_id: parsed.data.subjectId,
    p_academic_level_id: parsed.data.academicLevelId,
    p_department_id: parsed.data.departmentId,
    p_session_date: parsed.data.sessionDate,
  });

  if (error) {
    console.error("[attendance-queries] loadAttendanceSession failed:", error);
    return null;
  }

  const rows = (data ?? []) as Row[];

  return {
    attendanceSessionId: rows[0]?.attendance_session_id ?? null,
    roster: rows.map((row) => ({
      studentId: row.student_id,
      studentFirstName: row.student_first_name,
      studentLastName: row.student_last_name,
      status: row.status,
    })),
  };
}

export type AttendanceDeviceRow = {
  deviceId: string;
  label: string;
  subjectId: string;
  subjectName: string;
  academicLevelId: string;
  academicLevelName: string;
  departmentId: string | null;
  departmentName: string | null;
  status: "active" | "revoked";
  createdAt: string;
};

type DeviceRow = {
  device_id: string;
  label: string;
  subject_id: string;
  subject_name: string;
  academic_level_id: string;
  academic_level_name: string;
  department_id: string | null;
  department_name: string | null;
  status: "active" | "revoked";
  created_at: string;
};

// Task 4, Subtask 4.2. Never returns a device's secret - list_attendance_
// devices (000171) itself never selects secret_hash at all.
export async function listAttendanceDevices(
  tenantId: string,
  tenantSlug: string,
): Promise<AttendanceDeviceRow[] | null> {
  const supabase = await createServerSupabaseClient();

  const { data, error } = await supabase.rpc("list_attendance_devices", {
    p_tenant_id: tenantId,
    p_tenant_slug: tenantSlug,
  });

  if (error) {
    console.error("[attendance-queries] listAttendanceDevices failed:", error);
    return null;
  }

  return ((data ?? []) as DeviceRow[]).map((row) => ({
    deviceId: row.device_id,
    label: row.label,
    subjectId: row.subject_id,
    subjectName: row.subject_name,
    academicLevelId: row.academic_level_id,
    academicLevelName: row.academic_level_name,
    departmentId: row.department_id,
    departmentName: row.department_name,
    status: row.status,
    createdAt: row.created_at,
  }));
}
