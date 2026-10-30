import { existsSync, readFileSync } from "node:fs";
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

// AC1/AC2/AC3/AC5/AC6/Task 4 - the files this story adds/touches exist.
const requiredPaths = [
  "src/features/records/bulk-import-template.ts",
  "src/features/records/bulk-import-template-actions.ts",
  "src/features/records/components/staff-bulk-import-form.tsx",
  "src/features/records/components/student-bulk-import-form.tsx",
  "src/features/records/components/prospect-bulk-import-form.tsx",
];
for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const builder = read("src/features/records/bulk-import-template.ts");
const actions = read("src/features/records/bulk-import-template-actions.ts");
const staffForm = read(
  "src/features/records/components/staff-bulk-import-form.tsx",
);
const studentForm = read(
  "src/features/records/components/student-bulk-import-form.tsx",
);
const prospectForm = read(
  "src/features/records/components/prospect-bulk-import-form.tsx",
);
const staffQueries = read("src/features/records/staff-queries.ts");
const queries = read("src/features/records/queries.ts");
const utils = read("src/lib/utils.ts");

// AC1/AC2/AC3/AC5 - the exact column headers parseRows() expects per
// domain, and the Student template's account-column set adapting to the
// tenant's account-requirement policy (Open Question 2's confirmed
// resolution: disabled omits both account columns, required keeps only
// accountEmail, optional keeps both).
for (const token of [
  '"email", key: "email"',
  '"displayName", key: "displayName"',
  '"role", key: "role"',
]) {
  assert(builder.includes(token), `Staff template missing column: ${token}`);
}
for (const token of [
  '"firstName", key: "firstName"',
  '"lastName", key: "lastName"',
  '"admissionNumber", key: "admissionNumber"',
  '"gender", key: "gender"',
  '"academicLevel", key: "academicLevel"',
  '"department", key: "department"',
]) {
  assert(builder.includes(token), `Student template missing column: ${token}`);
}
// dateOfBirth/requestAccount/accountEmail column defs carry a 4th property
// (numFmt or width beyond the others), which Prettier wraps onto their own
// lines - matched loosely by header string alone rather than the "key:"
// pair used above, which assumes a single-line object.
for (const token of [
  'header: "dateOfBirth"',
  'header: "requestAccount"',
  'header: "accountEmail"',
]) {
  assert(builder.includes(token), `Student template missing column: ${token}`);
}
assert(
  builder.includes('accountRequirement === "optional"') &&
    builder.includes('accountRequirement !== "disabled"'),
  "Student template must adapt requestAccount/accountEmail columns to the tenant's account-requirement policy, not always include both",
);
for (const token of [
  '"firstName", key: "firstName"',
  '"lastName", key: "lastName"',
  '"email", key: "email"',
  '"phone", key: "phone"',
]) {
  assert(builder.includes(token), `Prospect template missing column: ${token}`);
}
assert(
  (builder.match(/header: "dateOfBirth"/g) ?? []).length === 2,
  "Both Student and Prospect templates must define a dateOfBirth column",
);

// AC2/AC3/AC7 - dropdowns must be formula-based, referencing a hidden
// reference sheet (never an inline comma-separated list, which silently
// truncates past Excel's ~255 character limit for a long catalog), and
// gender's dropdown source is the fixed GENDER_OPTIONS constant, not a
// live query.
assert(
  builder.includes('type: "list"') && builder.includes("formulae"),
  "Template builder must use exceljs formula-based list validation",
);
assert(
  builder.includes("veryHidden"),
  "The dropdown reference sheet must be hidden from the end user",
);
assert(
  builder.includes("GENDER_OPTIONS"),
  "Gender's dropdown must come from the fixed GENDER_OPTIONS constant, not a live query",
);
assert(
  !/formulae:\s*\[\s*"[^$][^"]*,[^"]*"\s*\]/.test(builder),
  "List validation must reference a sheet range (e.g. Lists!$A$2:$A$N), not an inline comma-separated value list",
);

// AC6 - server-side permission gating, matching every other mutation/read
// in this feature area (requirePermission + isPlatformActor
// rejection), not a bespoke authorization shape. Staff is gated on
// membership.manage (authorizeMembershipAssignment) - the same permission
// StaffBulkImportForm's parent section already requires as
// canManageMembership - not records.staff.manage, since the bulk-import
// feature is an invitation mechanism, not employment-record CRUD.
assert(
  actions.includes("authorizeMembershipAssignment"),
  "Staff template must gate through authorizeMembershipAssignment (membership.manage), matching StaffBulkImportForm's own canManageMembership gate",
);
for (const token of [
  '"records.student.manage"',
  '"records.prospect.manage"',
  "isPlatformActor",
]) {
  assert(
    actions.includes(token),
    `Template download actions missing permission gate token: ${token}`,
  );
}

// AC2/AC3 - dropdown data must come from the exact same option-fetching
// functions the preview dialogs already use, not a duplicated/parallel
// query.
for (const token of [
  "listAssignableRoleTemplates",
  "listActiveAcademicLevelOptions",
  "listActiveDepartmentOptions",
  "getStudentAccountRequirement",
]) {
  assert(
    actions.includes(token),
    `Template download actions must reuse ${token}, not a parallel query`,
  );
}
assert(
  staffQueries.includes("listAssignableRoleTemplates") &&
    queries.includes("listActiveAcademicLevelOptions") &&
    queries.includes("listActiveDepartmentOptions") &&
    queries.includes("getStudentAccountRequirement"),
  "The reused option-fetching functions must still be the real, single source of truth (staff-queries.ts / queries.ts)",
);

// Task 6 / no new max-row constant invented - the existing per-domain caps
// are imported, not hardcoded. Prospect has no dropdown columns, but still
// needs a row cap to bound its dateOfBirth date-validation/border styling
// range, so it imports its own constant too, same as the other two.
assert(
  actions.includes("STAFF_BULK_IMPORT_MAX_ROWS") &&
    actions.includes("STUDENT_BULK_IMPORT_MAX_ROWS") &&
    actions.includes("PROSPECT_BULK_IMPORT_MAX_ROWS"),
  "Template download actions must import the existing max-row constants, not hardcode a row count",
);
assert(
  !/\b500\b/.test(actions),
  "Row caps must come from the imported constants, not a hardcoded literal",
);

// dateOfBirth formatting/validation consistency (Student + Prospect) -
// every date cell gets a fixed display format plus real date-type
// validation, applied per-cell rather than only at the column-definition
// level (confirmed during implementation: a column-level numFmt/style only
// propagates to cells that already exist, which is none of them for a
// blank template with no sample rows - see the applyDateFormat comment in
// the builder itself).
assert(
  builder.includes("applyDateFormat") &&
    builder.includes("applyDateValidation"),
  "Date-of-birth columns must get both a fixed display format and real date-type validation, not freeform text",
);
assert(
  builder.includes('type: "date"') && builder.includes('operator: "between"'),
  "Date validation must constrain entries to a real, plausible date range",
);
assert(
  builder.includes("Date.UTC"),
  "Date validation bounds must be built with Date.UTC, not the local-timezone Date constructor (which hits historical LMT offset quirks for pre-1970 dates in many timezones)",
);
assert(
  builder.includes('"yyyy-mm-dd"'),
  "Date-of-birth columns must have a fixed yyyy-mm-dd display format",
);

// Visual styling - a colored/bold header row and a bordered data-entry
// area, so the file's structure is obvious at a glance rather than relying
// on column headers alone.
for (const token of [
  "styleHeaderRow",
  "applyDataAreaBorders",
  "fill",
  "veryHidden",
  'state: "frozen"',
]) {
  assert(builder.includes(token), `Template builder missing styling: ${token}`);
}

// AC4 - no caching anywhere in the request path; every call re-fetches live
// tenant data and rebuilds the workbook from scratch.
for (const forbidden of ["unstable_cache", '"use cache"', "revalidateTag"]) {
  assert(
    !actions.includes(forbidden) && !builder.includes(forbidden),
    `Template generation must never cache (found ${forbidden}) - AC4 requires a fresh file on every request`,
  );
}

// Architecture compliance (Open Question 3's resolution): a Server Action
// returning a base64 payload in the standard ActionResult shape, not a
// Route Handler - and no audit event, matching every other unaudited
// read-only option query this story reuses.
assert(
  actions.startsWith('"use server"'),
  "Template downloads must be Server Actions, not a Route Handler (see project-context.md's Route-Handler-only-for-public-endpoints rule)",
);
assert(
  actions.includes("base64") && actions.includes("ActionResult"),
  "Template download actions must return a base64 payload inside the standard ActionResult shape",
);
assert(
  !actions.includes("recordAuditEvent"),
  "Template downloads are a read-only convenience feature - no audit event, matching every other unaudited option query this story reuses",
);

// Task 4 - a "Download template" affordance exists on all three forms and
// calls the corresponding Server Action, reconstructing the file client-
// side via the shared helper rather than a raw fetch/Route Handler.
assert(
  utils.includes("export function downloadBase64File"),
  "Shared downloadBase64File client helper must exist in src/lib/utils.ts",
);
for (const [label, source, actionName] of [
  ["staff", staffForm, "downloadStaffImportTemplate"],
  ["student", studentForm, "downloadStudentImportTemplate"],
  ["prospect", prospectForm, "downloadProspectImportTemplate"],
]) {
  assert(
    source.includes("Download template") && source.includes(actionName),
    `${label} bulk-import form must render a "Download template" action wired to ${actionName}`,
  );
  assert(
    source.includes("downloadBase64File"),
    `${label} bulk-import form must reconstruct the file client-side via the shared downloadBase64File helper`,
  );
}

// Out-of-scope guardrail: Staff's bulk-import schema must not silently gain
// a department field as a side effect of this story (Open Question 1's
// confirmed resolution - role dropdown only, no new column on the actual
// import schema).
assert(
  !read("src/lib/inngest/functions/staff-bulk-import.ts").includes(
    "department",
  ),
  "Staff's bulk-import ParsedRow/header contract must not gain a department field as a side effect of this story",
);
assert(
  !builder.includes('"department", key: "department"') ||
    builder.indexOf('"department", key: "department"') >
      builder.indexOf("buildStudentImportTemplate"),
  "A department column on the Staff template would mean Open Question 1 was silently resolved the other way - only the Student template may have one",
);

console.log(
  "Live, dropdown-validated bulk-import templates (Epic 4, Story 4.9) verified.",
);
