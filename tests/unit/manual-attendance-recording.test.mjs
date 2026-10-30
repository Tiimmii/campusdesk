import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// S17-1 (Epic 13, Story 13.1): Manual attendance recording. Two-tier
// convention - pgTAP (manual_attendance_recording.sql) covers RPC/RLS
// behavior; this file verifies the Server Action's RPC call shape, the
// nav entry's permission gate, and the roster form's "not yet recorded"
// vs "recorded present" distinction.

const actionsSource = read("src/features/attendance/actions.ts");
const navSource = read("src/components/app-shell/tenant-nav-groups.ts");
const rosterFormSource = read(
  "src/features/attendance/components/attendance-roster-form.tsx",
);
const queriesSource = read("src/features/attendance/queries.ts");

assert(
  actionsSource.includes('supabase.rpc("record_attendance"') &&
    actionsSource.includes("p_tenant_id: parsed.data.tenantId") &&
    actionsSource.includes("p_subject_id: parsed.data.subjectId") &&
    actionsSource.includes(
      "p_academic_level_id: parsed.data.academicLevelId",
    ) &&
    actionsSource.includes("p_department_id: parsed.data.departmentId") &&
    actionsSource.includes("p_session_date: parsed.data.sessionDate") &&
    actionsSource.includes("p_entries: parsed.data.entries"),
  "recordAttendance calls the record_attendance RPC with every expected parameter",
);

assert(
  actionsSource.includes(
    'authorizeMutation(\n    parsed.data.tenantId,\n    "attendance.record.manage",\n  )',
  ) ||
    /authorizeMutation\(\s*parsed\.data\.tenantId,\s*"attendance\.record\.manage",?\s*\)/.test(
      actionsSource,
    ),
  "recordAttendance authorizes against attendance.record.manage specifically, not just module activation",
);

assert(
  actionsSource.includes(
    "revalidatePath(attendancePath(parsed.data.tenantSlug))",
  ),
  "recordAttendance revalidates the attendance page after a successful save",
);

// Nav entry: gated on real permissions (additive to isAdmin via
// hasModuleEntryPermission), NOT a hardcoded role check - the exact bug
// class fixed elsewhere in this same repo (3a36056/c69b16c) for every
// other Configuration/Operations item, must not be reintroduced here.
assert(
  navSource.includes(
    'attendance: ["attendance.record.read", "attendance.record.manage"]',
  ),
  "MODULE_ENTRY_PERMISSIONS.attendance lists both attendance permission codes",
);

const moduleItemsBody = navSource.slice(
  navSource.indexOf("const moduleItems: TenantNavItem[] = ["),
  navSource.indexOf("].filter("),
);

assert(
  moduleItemsBody.includes('label: "Attendance"') &&
    moduleItemsBody.includes('moduleSlug: "attendance"') &&
    !moduleItemsBody.includes("isAdmin"),
  "the Attendance nav item is a normal moduleItems entry (permission-gated via hasModuleEntryPermission), not isAdmin-gated",
);

// Roster form: initial `marks` state only seeds entries with a REAL
// status - undefined (not "absent") for anything not yet recorded, so a
// fresh session renders genuinely blank (AC2).
assert(
  /if \(entry\.status\) initial\[entry\.studentId\] = entry\.status;/.test(
    rosterFormSource,
  ),
  "the roster form's initial marks state only seeds students with a real (non-null) recorded status - unrecorded students stay unmarked, not defaulted to any status",
);

assert(
  rosterFormSource.includes("value={marks[entry.studentId] ?? null}"),
  "each student's status control reads null (not a default status) when nothing has been marked yet",
);

// Query layer: null return means "couldn't load" (distinct from "no
// session exists yet", a valid state with attendanceSessionId: null and
// every roster row's status: null).
assert(
  queriesSource.includes("console.error") &&
    /return null;\s*\n\s*\}\s*\n\s*\n\s*const rows/.test(queriesSource),
  "loadAttendanceSession returns null only on a genuine query error, not when no session exists yet for this slot",
);

console.log("Manual attendance recording wiring verified.");
