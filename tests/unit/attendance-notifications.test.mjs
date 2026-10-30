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

// S17-6 (Epic 13, Story 13.6): attendance notifications. Two-tier
// convention (pgTAP for the migration/RPCs, this file for TS/JS wiring) -
// pgTAP already covers every RPC/recipient-resolution/threshold/
// correctness property in supabase/tests/attendance_notifications.sql.

const migrationSource = read(
  "supabase/migrations/000174_attendance_notifications.sql",
);
const actionsSource = read("src/features/attendance/actions.ts");
const triggerSource = read("src/features/notifications/trigger.ts");
const settingsActionsSource = read(
  "src/features/attendance/notification-settings-actions.ts",
);
const settingsFormSource = read(
  "src/features/attendance/components/attendance-notification-settings-form.tsx",
);
const settingsPageSource = read(
  "src/app/(tenant)/[tenantSlug]/attendance/settings/page.tsx",
);
const attendancePageSource = read(
  "src/app/(tenant)/[tenantSlug]/attendance/page.tsx",
);
const navGroupsSource = read("src/components/app-shell/tenant-nav-groups.ts");
const intakeSource = read("supabase/functions/attendance-intake/index.ts");
const deviceIntakeSource = read(
  "supabase/functions/attendance-device-intake/index.ts",
);
const qrMigration = read("supabase/migrations/000169_qr_code_attendance.sql");
const deviceMigration = read(
  "supabase/migrations/000171_self_matching_hardware_device_attendance.sql",
);
const fingerprintMigration = read(
  "supabase/migrations/000172_mini_fingerprint_scanner_attendance.sql",
);

// Scope Decision 2 - the central simplifying discovery: QR/device/
// fingerprint recording never write 'absent', only ever the literal
// 'present'. Re-verified here so a future change to any of those three
// RPCs can't silently introduce an absence path without this test
// catching it.
for (const [name, source] of [
  ["record_qr_attendance", qrMigration],
  ["record_device_attendance", deviceMigration],
  ["record_fingerprint_attendance", fingerprintMigration],
]) {
  assert(
    !source.includes("'absent'"),
    `${name}'s migration never references the literal 'absent' status`,
  );
}

// Scope Decision 2 - this story touches no Edge Function.
assert(
  !intakeSource.includes("notify") &&
    !intakeSource.includes("attendance_notification"),
  "attendance-intake was not touched by this notifications story",
);
assert(
  !deviceIntakeSource.includes("notify") &&
    !deviceIntakeSource.includes("attendance_notification"),
  "attendance-device-intake was not touched by this notifications story",
);

// Scope Decision 4 - create_notification's case statement is extended
// with exactly the one new branch, copied forward from the LATEST prior
// definition (000161's, which already had role_approval).
assert(
  migrationSource.includes("when 'attendance' then 'attendance'"),
  "create_notification's case statement is extended with the attendance category",
);
assert(
  migrationSource.includes("when 'role_approval' then 'custom_role_templates'"),
  "create_notification's redefinition was copied forward from the latest prior body (000161's), not 000139's stale one",
);

// Scope Decision 3 - record_attendance's signature is unchanged (Postgres
// function-overload gotcha).
assert(
  /create or replace function public\.record_attendance\(\s*p_tenant_id uuid,\s*p_tenant_slug text,\s*p_subject_id uuid,\s*p_academic_level_id uuid,\s*p_department_id uuid,\s*p_session_date date,\s*p_entries jsonb\s*\)\s*returns table \(attendance_session_id uuid, recorded_count integer\)/.test(
    migrationSource,
  ),
  "record_attendance's signature is unchanged from its original 000168 definition",
);

// Scope Decision 5 - idempotent transition detection (pre-write status
// capture, not re-notifying on no-op re-saves).
assert(
  migrationSource.includes("v_previous_status") &&
    migrationSource.includes(
      "v_status = 'absent' and v_previous_status is distinct from 'absent'",
    ),
  "record_attendance only notifies on a genuine transition into 'absent'",
);

// Scope Decision 8 - the self-exclusion fix (caught during this story's
// own implementation, not in the original spec) - never notify the
// acting staff member about their own action.
assert(
  migrationSource.includes("p_actor_profile_id") &&
    migrationSource.includes("up.id is distinct from p_actor_profile_id"),
  "notify_attendance_absence excludes the acting staff member from its own staff recipient set",
);

// Task 3 - the Server Action trigger.
assert(
  actionsSource.includes("triggerPendingNotificationEmails") &&
    actionsSource.includes('"attendance"'),
  "recordAttendance calls triggerPendingNotificationEmails with category 'attendance'",
);
assert(
  triggerSource.includes('"attendance"') &&
    /category:\s*\n?\s*\|?\s*"examination"[\s\S]{0,120}"attendance"/.test(
      triggerSource,
    ),
  "triggerPendingNotificationEmails' category union type includes 'attendance'",
);

// Settings Server Actions / RPC wiring.
assert(
  settingsActionsSource.includes('"get_attendance_notification_settings"'),
  "getAttendanceNotificationSettings calls get_attendance_notification_settings",
);
assert(
  settingsActionsSource.includes('"set_attendance_notification_settings"'),
  "setAttendanceNotificationSettings calls set_attendance_notification_settings",
);
assert(
  (settingsActionsSource.match(/"attendance\.record\.manage"/g) ?? []).length >=
    2,
  "both settings Server Actions authorize against attendance.record.manage",
);

// Subtask 3.4 - setAttendanceNotificationSettings follows the FormData/
// useActionState mutation convention (unlike the plain-object read-only
// report queries), matching every other write action in this feature.
assert(
  settingsActionsSource.includes("_previousState") &&
    settingsActionsSource.includes("formData: FormData"),
  "setAttendanceNotificationSettings follows the FormData/useActionState convention",
);
assert(
  settingsFormSource.includes("useActionState") &&
    settingsFormSource.includes("setAttendanceNotificationSettings"),
  "AttendanceNotificationSettingsForm uses useActionState with setAttendanceNotificationSettings",
);

// Subtask 4.1 - the settings route is gated on .manage, not .read.
assert(
  settingsPageSource.includes('"attendance.record.manage"') &&
    !settingsPageSource.includes('"attendance.record.read"'),
  "the settings route is gated on attendance.record.manage only",
);

// Subtask 4.3 - a link from /attendance to /attendance/settings, gated on
// canManage, and no new sidebar nav entry (mirrors Scope Decision 6 from
// Story 13.5).
assert(
  attendancePageSource.includes("/attendance/settings"),
  "the attendance page links to /attendance/settings",
);
assert(
  !navGroupsSource.includes("/attendance/settings"),
  "no new tenant-nav-groups.ts entry was added for /attendance/settings",
);

console.log("Attendance notifications wiring verified.");
