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

// S17-7 (Epic 13, Story 13.7): Parent attendance visibility. Two-tier
// convention (pgTAP for the migration/RPCs, this file for TS/JS wiring) -
// pgTAP already covers every RPC/permission/scope/data-isolation property
// in supabase/tests/attendance_parent_visibility.sql.

const migrationSource = read(
  "supabase/migrations/000177_attendance_parent_visibility.sql",
);
const schemasSource = read("src/features/attendance/schemas.ts");
const actionHelpersSource = read(
  "src/features/attendance/attendance-action-helpers.ts",
);
const notificationSettingsActionsSource = read(
  "src/features/attendance/notification-settings-actions.ts",
);
const ownAttendanceQueriesSource = read(
  "src/features/attendance/own-attendance-queries.ts",
);
const settingsFormSource = read(
  "src/features/attendance/components/attendance-notification-settings-form.tsx",
);
const settingsPageSource = read(
  "src/app/(tenant)/[tenantSlug]/attendance/settings/page.tsx",
);
const myAttendancePageSource = read(
  "src/app/(tenant)/[tenantSlug]/my-attendance/page.tsx",
);
const ownAttendanceSummarySource = read(
  "src/features/attendance/components/own-attendance-summary.tsx",
);
const ownAttendanceLogSource = read(
  "src/features/attendance/components/own-attendance-log.tsx",
);
const navGroupsSource = read("src/components/app-shell/tenant-nav-groups.ts");

// Migration numbering - 000175/000176 were claimed by this same session's
// own live Records-avatars follow-up, written before this story started -
// confirms the real next-available number was used, not the story's own
// (now-stale) Project Structure Notes suggestion of 000175.
assert(
  migrationSource.includes(
    "create table public.attendance_parent_visibility_settings",
  ),
  "000177 creates attendance_parent_visibility_settings, not a bolted-on column on an existing table",
);
assert(
  migrationSource.includes(
    "create or replace function public.get_own_linked_students_attendance_summary",
  ) &&
    migrationSource.includes(
      "create or replace function public.get_own_linked_student_attendance_log",
    ),
  "000177 defines both self-service RPCs",
);
// Scope Decision 4 - no has_attendance_scope concept applies to the
// self-service RPCs at all (only the admin-facing settings RPCs go
// through resolve_attendance_actor, which is a different gate entirely).
const summaryRpcStart = migrationSource.indexOf(
  "create or replace function public.get_own_linked_students_attendance_summary",
);
const summaryRpcBody = migrationSource.slice(
  summaryRpcStart,
  summaryRpcStart + 3000,
);
assert(
  !summaryRpcBody.includes("has_attendance_scope"),
  "get_own_linked_students_attendance_summary has no has_attendance_scope call anywhere - a parent's access is scoped by student_guardians alone",
);

// Zod schemas (Subtask 3.3).
assert(
  schemasSource.includes(
    "export const getAttendanceParentVisibilitySettingSchema",
  ) &&
    schemasSource.includes(
      "export const setAttendanceParentVisibilitySettingSchema",
    ) &&
    schemasSource.includes(
      "export const getOwnLinkedStudentsAttendanceSummarySchema",
    ) &&
    schemasSource.includes(
      "export const getOwnLinkedStudentAttendanceLogSchema",
    ),
  "all four new Zod schemas are defined",
);
// Code review fix: the two parent-facing schemas were originally defined
// but never imported or called anywhere - a real gap the Acceptance
// Auditor caught (Subtask 3.3 claimed validation that didn't run). This
// asserts actual USAGE, not just definition, so that specific regression
// can't reoccur silently.
assert(
  ownAttendanceQueriesSource.includes(
    "getOwnLinkedStudentsAttendanceSummarySchema.safeParse",
  ) &&
    ownAttendanceQueriesSource.includes(
      "getOwnLinkedStudentAttendanceLogSchema.safeParse",
    ),
  "own-attendance-queries.ts actually calls .safeParse() on both of its own schemas, not just imports them",
);

// mapAttendanceRpcError extension (Subtask 3.4).
assert(
  actionHelpersSource.includes("ATTENDANCE_VISIBILITY_INVALID_ENABLED"),
  "mapAttendanceRpcError maps the new settings-side ATTENDANCE_VISIBILITY_* error code",
);

// Admin-side settings actions (Subtask 3.1) - same ActionResult/FormData
// convention as the existing notification settings, NOT the parent-side
// plain-object/empty-on-error convention.
assert(
  notificationSettingsActionsSource.includes(
    "export async function getAttendanceParentVisibilitySetting",
  ) &&
    notificationSettingsActionsSource.includes(
      "export async function setAttendanceParentVisibilitySetting",
    ),
  "both admin-facing settings actions are defined in notification-settings-actions.ts",
);
assert(
  /setAttendanceParentVisibilitySetting\s*\([\s\S]{0,200}formData: FormData/.test(
    notificationSettingsActionsSource,
  ),
  "setAttendanceParentVisibilitySetting is a FormData/useActionState mutation, matching setAttendanceNotificationSettings' own shape",
);

// Parent-side self-service queries (Subtask 3.2) - the
// guardian-dashboard-queries.ts null/empty-on-error convention, NOT
// ActionResult.
assert(
  ownAttendanceQueriesSource.includes('import "server-only"'),
  "own-attendance-queries.ts is server-only, matching guardian-dashboard-queries.ts",
);
assert(
  !ownAttendanceQueriesSource.includes('from "@/lib/errors/action-result"') &&
    !ownAttendanceQueriesSource.includes("fail(") &&
    !ownAttendanceQueriesSource.includes("return ok("),
  "own-attendance-queries.ts does NOT import or use the ActionResult/ok/fail convention - plain arrays only",
);
assert(
  (
    ownAttendanceQueriesSource.match(/if \(error\) \{\s*return \[\];\s*\}/g) ??
    []
  ).length === 2,
  "both self-service query functions degrade to an empty array on any RPC error, never throwing",
);

// Settings form (Subtask 4.1) - a separate, independently-saved
// form/action from the existing absence-threshold form (Scope Decision 9).
assert(
  settingsFormSource.includes(
    "export function AttendanceParentVisibilitySettingForm",
  ) &&
    settingsFormSource.includes("setAttendanceParentVisibilitySetting") &&
    settingsFormSource.includes(
      "initialSetAttendanceParentVisibilitySettingState",
    ),
  "AttendanceParentVisibilitySettingForm exists, wired to its own independent RPC pair",
);
// project-context.md's persistent-settings Save-button rule - disabled
// both while pending AND while unchanged from the last saved value.
assert(
  /disabled=\{isPending \|\| checked === lastSaved\}/.test(settingsFormSource),
  "the parent-visibility Save button is disabled when unchanged from the last saved value, not just while pending",
);
assert(
  settingsPageSource.includes("AttendanceParentVisibilitySettingForm") &&
    settingsPageSource.includes("getAttendanceParentVisibilitySetting") &&
    settingsPageSource.includes("Promise.all"),
  "the settings page loads and renders the new form, fetching both settings concurrently via Promise.all",
);

// /my-attendance route (Subtask 4.2) - role-gated, NOT permission-gated,
// and explicitly has no student-role branch.
assert(
  myAttendancePageSource.includes('roleTemplateSlug !== "parent_guardian"') &&
    !myAttendancePageSource.includes('roleTemplateSlug === "student"'),
  "/my-attendance is gated by roleTemplateSlug === parent_guardian only, no student branch",
);
assert(
  !myAttendancePageSource.includes("permissionCodes.includes"),
  "/my-attendance never checks a permission code - parents hold none",
);
assert(
  myAttendancePageSource.includes("getOwnLinkedStudentsAttendanceSummary") &&
    myAttendancePageSource.includes("getOwnLinkedStudentAttendanceLog"),
  "/my-attendance calls both self-service query functions",
);

// OwnAttendanceSummary's date-range filter (Subtask 4.3) MUST use
// useTransition, not a bare router.push - the exact bug class already
// reported twice this session on AttendanceSlotPicker/AttendanceReportFilters.
assert(
  ownAttendanceSummarySource.includes("useTransition") &&
    /startTransition\(\(\) => \{\s*router\.push/.test(
      ownAttendanceSummarySource,
    ),
  "OwnAttendanceSummary wraps its router.push navigation in useTransition/startTransition",
);
assert(
  ownAttendanceSummarySource.includes("isPending") &&
    ownAttendanceSummarySource.includes("Loading"),
  "OwnAttendanceSummary shows real pending/loading feedback, not a stiff no-feedback navigation",
);

// OwnAttendanceLog is purely presentational - no client interactivity of
// its own, so it should stay a plain Server Component.
assert(
  !ownAttendanceLogSource.trimStart().startsWith('"use client"'),
  "OwnAttendanceLog has no client interactivity of its own and stays a plain Server Component",
);

// Nav entry (Subtask 4.4) - gated on module activation only, NOT the
// visibility toggle itself (Scope Decision 8 - the page enforces the
// real-time toggle, not the nav).
assert(
  /roleTemplateSlug === "parent_guardian" &&\s*\n\s*activeModuleSlugs\.includes\("attendance"\)/.test(
    navGroupsSource,
  ),
  "the Family Attendance nav entry is gated on activeModuleSlugs.includes('attendance') only",
);
assert(
  navGroupsSource.includes("Family Attendance") &&
    navGroupsSource.includes(`/\${tenantSlug}/my-attendance`),
  "the nav entry is labeled 'Family Attendance' and links to /my-attendance",
);
assert(
  !/Family Attendance[\s\S]{0,200}parent_visibility/.test(navGroupsSource) &&
    !/Family Attendance[\s\S]{0,200}enabled/.test(navGroupsSource),
  "the nav entry's own gate never references the visibility settings/enabled flag",
);

console.log("Parent attendance visibility wiring verified.");
