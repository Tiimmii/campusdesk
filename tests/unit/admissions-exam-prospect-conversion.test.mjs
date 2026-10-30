import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Admissions <-> Examinations integration, Phase 4: "Convert to student"
// moves onto Records -> Prospects, so an officer never has to know it's
// only reachable through Admissions -> Applications -> Review. No new
// migration - convert_admissions_prospect (000041) and
// ProspectConversionDialog already existed and are reused as-is, not
// forked. Static-guardrail assertions against file contents, matching this
// project's established convention for UI-only phases.

test("ProspectRow/fetchProspectList now select and map updated_at, needed for the conversion RPC's optimistic-concurrency check", () => {
  const query = read("src/features/records/prospect-list-query.ts");
  assert(query.includes("updatedAt: string;"));
  assert(query.includes("updated_at: string;"));
  assert(query.includes("updatedAt: row.updated_at,"));
  assert(
    query.includes(
      "id, first_name, last_name, email, phone, date_of_birth, status, eligibility_status, updated_at, photo_path, prospect_guardians",
    ),
  );
});

test("fetchProspectConversionOptions is period-independent (no admission_period_id anywhere) - deliberately not reusing fetchApplicationDetail, which throws for prospects with no period", () => {
  const query = read("src/features/records/prospect-conversion-query.ts");
  assert(!query.includes("admission_period_id"));
  assert(query.includes("academic_levels"));
  assert(query.includes("departments"));
  assert(query.includes("student_account_requirement"));
  assert(query.includes("prospect_guardians"));
});

test("ProspectConversionDialog gained an optional controlled mode (hideTrigger/open/onOpenChange), mirroring ArchiveProspectButton's existing pattern, without changing its own trigger-button default behavior", () => {
  const dialog = read(
    "src/features/admissions/components/prospect-conversion-dialog.tsx",
  );
  assert(dialog.includes("hideTrigger?: boolean;"));
  assert(dialog.includes("open?: boolean;"));
  assert(dialog.includes("onOpenChange?: (open: boolean) => void;"));
  assert(dialog.includes("{hideTrigger ? null : ("));
});

test("records/prospects/page.tsx resolves admissionsModuleActive/canConvert/canManageStudents/conversionScope and threads them down, mirroring the exact pattern already on admissions/applications/page.tsx", () => {
  const page = read("src/app/(tenant)/[tenantSlug]/records/prospects/page.tsx");
  assert(page.includes('activeModuleSlugs.includes("admissions")'));
  assert(page.includes('"admissions.conversion.manage"'));
  assert(page.includes('"records.student.manage"'));
  assert(page.includes("conversionScope={context.data.membership.scope}"));
});

test("ProspectRecordsSection and ProspectRecordsTable both accept and thread the four new props through to the table", () => {
  const section = read(
    "src/features/records/components/prospect-records-section.tsx",
  );
  assert(section.includes("admissionsModuleActive: boolean;"));
  assert(section.includes("canConvert: boolean;"));
  assert(section.includes("canManageStudents: boolean;"));
  assert(section.includes("conversionScope: Record<string, unknown>;"));
  assert(section.includes("admissionsModuleActive={admissionsModuleActive}"));
  assert(section.includes("canConvert={canConvert}"));

  const table = read(
    "src/features/records/components/prospect-records-table.tsx",
  );
  assert(table.includes("admissionsModuleActive: boolean;"));
  assert(table.includes("canConvert: boolean;"));
});

test("ProspectRecordsTable's 'Convert to student' row action is gated on row.status === 'accepted' via disabledReason (visible-but-disabled, not hidden) when not yet accepted, and hidden entirely only when the actor lacks canConvert/admissionsModuleActive", () => {
  const table = read(
    "src/features/records/components/prospect-records-table.tsx",
  );
  assert(table.includes("canConvert && admissionsModuleActive"));
  assert(
    table.includes(
      'row.status !== "accepted"\n                                            ? "Accept this application in Admissions first."',
    ),
  );
  assert(table.includes("setConvertTargetId(row.id)"));
});

test("ProspectRecordsTable fetches conversion options lazily (only once a specific prospect is targeted), not for every row up front, and renders ProspectConversionDialog in controlled mode with missingLabels always empty (no admissions_requirements concept applies to Records-initiated conversion)", () => {
  const table = read(
    "src/features/records/components/prospect-records-table.tsx",
  );
  assert(table.includes("useEffect(() => {"));
  assert(table.includes("fetchProspectConversionOptions("));
  assert(table.includes("missingLabels={[]}"));
  assert(table.includes("hideTrigger"));
  assert(table.includes("<ProspectConversionDialog"));
});

test("convert_admissions_prospect and ProspectConversionDialog are reused as-is, not forked - no new migration, no new conversion RPC", () => {
  const table = read(
    "src/features/records/components/prospect-records-table.tsx",
  );
  assert(
    table.includes(
      'import { ProspectConversionDialog } from "@/features/admissions/components/prospect-conversion-dialog";',
    ),
  );
  const dialog = read(
    "src/features/admissions/components/prospect-conversion-dialog.tsx",
  );
  assert(
    dialog.includes(
      'import { convertProspect } from "@/features/admissions/conversion-action";',
    ),
  );
});
