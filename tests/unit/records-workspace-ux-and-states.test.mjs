import { existsSync, readdirSync, readFileSync } from "node:fs";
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

const requiredPaths = [
  "src/components/admin/record-detail-sheet.tsx",
  "src/components/admin/critical-action-dialog.tsx",
];

for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const recordDetailSheet = read("src/components/admin/record-detail-sheet.tsx");
const criticalActionDialog = read(
  "src/components/admin/critical-action-dialog.tsx",
);

// Shared components: no schema/RPC changes belong in this story - these are
// pure UI-layer wrappers around existing Server Actions.
assert(
  recordDetailSheet.startsWith('"use client";'),
  "RecordDetailSheet must be a Client Component (Sheet requires client-side open/onOpenChange)",
);
// Was URL-driven (useRouter + onCloseHref, a `?edit={id}` navigation that
// forced a server round trip on every open/close) until the s7-support
// "edit sidebar performance" fix made every records table own its edit
// state client-side (already has the row data from its own client fetch)
// and close via a plain callback instead - see staff/student/guardian/
// prospect-records-table.tsx for the callers.
assert(
  !recordDetailSheet.includes("useRouter") &&
    recordDetailSheet.includes("onClose"),
  "RecordDetailSheet must close via a caller-owned onClose callback, not a URL navigation (see s7-support hardening doc)",
);
assert(
  recordDetailSheet.includes("Cancel editing"),
  "RecordDetailSheet must keep a keyboard/no-JS-friendly close link at the end of its content, replacing the per-entity 'Cancel editing' link it removed",
);
assert(
  criticalActionDialog.startsWith('"use client";'),
  "CriticalActionDialog must be a Client Component",
);
for (const requiredProp of ["objectLabel", "sideEffect"]) {
  assert(
    criticalActionDialog.includes(requiredProp),
    `CriticalActionDialog must expose a ${requiredProp} prop - epics.md UX-DR9 requires object, scope, and side effect before submit`,
  );
}
// s12-3: auditConsequence was dropped as a per-caller prop (every one of
// its 14 call sites just spelled out a raw internal audit-event key -
// meaningless jargon for a school administrator) in favor of one fixed,
// short line rendered unconditionally - still satisfies UX-DR9's "shows...
// audit consequence" requirement, just not via a caller-supplied string.
assert(
  criticalActionDialog.includes("recorded in the activity log"),
  "CriticalActionDialog must still communicate that the action is audited, even without a per-caller auditConsequence prop",
);
assert(
  criticalActionDialog.includes("isSuccess") &&
    criticalActionDialog.includes("setOpen(false)"),
  "CriticalActionDialog must auto-close on a fresh success transition, mirroring the tenant-suspend dialog precedent",
);

// The four entities' archive buttons must route through CriticalActionDialog
// - no bare, unconfirmed archive submit should remain anywhere.
const archiveButtonPaths = {
  student: "src/features/records/components/archive-student-button.tsx",
  guardian: "src/features/records/components/archive-guardian-button.tsx",
  staff: "src/features/records/components/archive-staff-button.tsx",
  prospect: "src/features/records/components/archive-prospect-button.tsx",
};
for (const [entity, filePath] of Object.entries(archiveButtonPaths)) {
  const source = read(filePath);
  assert(
    source.includes("CriticalActionDialog"),
    `${entity}'s archive button must render inside CriticalActionDialog, not a bare submit button`,
  );
  assert(
    source.includes("sideEffect="),
    `${entity}'s archive button must supply sideEffect copy to the confirmation dialog`,
  );
  assert(
    source.includes("scopeLabel"),
    `${entity}'s archive button must supply a scopeLabel (even a static "N/A" one) - AC3 requires naming the scope, not just object/side-effect/audit-consequence`,
  );
}

// The staff membership role/scope reassignment is the "permission changes"
// critical-workflow case the UX design doc explicitly names - it must
// preview the pending role/scope selection before submitting, and must
// still ultimately call the real, unmodified updateMembershipAssignment
// Server Action (no new RPC/permission was introduced for this).
const membershipAssignmentForm = read(
  "src/features/records/components/membership-assignment-form.tsx",
);
assert(
  membershipAssignmentForm.includes("updateMembershipAssignment"),
  "MembershipAssignmentForm must still call the existing updateMembershipAssignment Server Action - s6-6 does not touch the RPC/permission layer",
);
assert(
  membershipAssignmentForm.includes("pendingSelection") &&
    membershipAssignmentForm.includes("handlePreviewSubmit"),
  "MembershipAssignmentForm must preview the pending role/scope selection before the real submit (critical workflow panel for a 'permission change')",
);
assert(
  membershipAssignmentForm.includes("staffName"),
  "MembershipAssignmentForm's confirmation dialog must name the affected staff member as the 'object' of the change",
);

// All four sections must render the edit view inside RecordDetailSheet (row
// detail sheets, AC1) and wire a create action into the empty state (AC2).
const sectionPaths = {
  student: "src/features/records/components/student-records-section.tsx",
  guardian: "src/features/records/components/guardian-records-section.tsx",
  staff: "src/features/records/components/staff-records-section.tsx",
  prospect: "src/features/records/components/prospect-records-section.tsx",
};
const tablePaths = {
  student: "src/features/records/components/student-records-table.tsx",
  guardian: "src/features/records/components/guardian-records-table.tsx",
  staff: "src/features/records/components/staff-records-table.tsx",
  prospect: "src/features/records/components/prospect-records-table.tsx",
};
// The edit sheet itself moved from each *-records-section.tsx (Server
// Component) into its *-records-table.tsx (already a Client Component) as
// part of the s7-support "edit sidebar performance" fix - the table
// already has the row data from its own client fetch, so opening the
// sheet no longer needs a `?edit={id}` server round trip. The section
// still exists and still renders the table, just not the sheet directly.
for (const entity of Object.keys(sectionPaths)) {
  const tableSource = read(tablePaths[entity]);
  assert(
    tableSource.includes("RecordDetailSheet"),
    `${entity}'s records table must render its edit view inside RecordDetailSheet`,
  );
  assert(
    tableSource.includes("AdminTableEmptyState") &&
      tableSource.includes("action={"),
    `${entity}'s records table must wire a create action into its empty state (AC2)`,
  );
}

// Out-of-scope guardrails: no new migration, permission, or RPC should have
// been introduced by a UX-only story - the highest migration prefix at the
// end of s6-5 was 000021 (prospect records); this story must not add 000022+.
const migrationFiles = readdirSync(
  path.join(root, "supabase/migrations"),
).filter((name) => name.endsWith(".sql"));
assert(
  migrationFiles.every((name) => !/^0002[2-9]|^00[3-9]/.test(name)),
  "s6-6 is a UI-only story - no new migration (000022+) should exist for it",
);

console.log("Records workspace UX and states (S6.6) verified.");
