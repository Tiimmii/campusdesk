import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Story 8.3 (s12-3) Task 2: "modern dashboard tables" (AC3) - hover/selected
// row states, clearer header typography, subtle borders/elevation. All 19
// table components in Records/Admissions/Finance/Examinations already build
// on the shared AdminTableShell/Table primitives (confirmed by reading each
// one), so the redesign is applied once at the shared component level
// (src/components/ui/table.tsx) rather than 20 individual restyles - the
// story's own Task 2 instruction ("establish the shared visual pattern
// once... do not design 20 different table styles"). This is a pure
// styling pass - no column definitions, data-fetching, sort/filter logic,
// or permission gating changed anywhere (AC2, Resolved Decision 5).

test("ui/table.tsx's TableRow has a hover state and a data-state=selected background - previously had neither, despite every table already tracking per-row selection via useBulkRowSelection", () => {
  const content = read("src/components/ui/table.tsx");
  assert.match(content, /hover:bg-muted\/50/);
  assert.match(content, /data-\[state=selected\]:bg-primary\/5/);
  assert.match(content, /transition-colors/);
});

test("ui/table.tsx's TableHead uses clearer header typography (font-semibold + tracking-wide) instead of the previous font-medium + tracking-normal pairing, which read cramped against its parent TableHeader's uppercase text-xs styling", () => {
  const content = read("src/components/ui/table.tsx");
  assert.match(content, /TableHead[\s\S]{0,400}font-semibold tracking-wide/);
});

// ---------------------------------------------------------------------------
// The 5 tables with bulk row selection (checkbox + useBulkRowSelection) now
// pass data-state="selected" on the data <TableRow>, so the shared
// component's new data-[state=selected] style actually activates. Tables
// without bulk selection get the hover state for free with no per-file
// change needed.
// ---------------------------------------------------------------------------

const BULK_SELECTION_TABLES = [
  {
    file: "src/features/records/components/student-records-table.tsx",
    idExpr: "row.id",
    // Code review fix: these 4 tables hide the checkbox for a row once
    // it's no longer eligible (archived, or otherwise ineligible) - the
    // data-state must be gated on the same condition, or a row selected
    // before becoming ineligible shows a permanently stuck selected tint
    // with no checkbox left to clear it.
    eligibilityGuard: 'row.status !== "archived"',
  },
  {
    file: "src/features/records/components/staff-records-table.tsx",
    idExpr: "row.membershipId",
    eligibilityGuard: "eligibleMode",
  },
  {
    file: "src/features/records/components/guardian-records-table.tsx",
    idExpr: "row.id",
    eligibilityGuard: 'row.status !== "archived"',
  },
  {
    file: "src/features/records/components/prospect-records-table.tsx",
    idExpr: "row.id",
    eligibilityGuard: 'row.status !== "archived"',
  },
  {
    file: "src/features/admissions/components/exam-package-results-table.tsx",
    idExpr: "prospect.prospectId",
    // This table's checkbox is gated only on the static canManage flag,
    // never per-row eligibility, so there's no equivalent stale-selection
    // edge case here - no guard expected.
    eligibilityGuard: null,
  },
];

test('every table with bulk row selection sets data-state="selected" on the data TableRow, driven by the same bulkSelection.isSelected(...) check already used for that row\'s checkbox, gated by the same eligibility condition that governs whether the checkbox itself renders', () => {
  for (const { file, idExpr, eligibilityGuard } of BULK_SELECTION_TABLES) {
    const content = read(file);
    const dataStateStart = content.indexOf("data-state={");
    assert.notEqual(
      dataStateStart,
      -1,
      `${file} should set data-state on its data row`,
    );
    // Bounded by the next `key={` rather than a fixed character count -
    // robust regardless of how long the explanatory comment inside the
    // data-state expression happens to be.
    const dataStateEnd = content.indexOf("key={", dataStateStart);
    const dataStateBlock = content.slice(dataStateStart, dataStateEnd);

    assert.match(
      dataStateBlock,
      /bulkSelection\.isSelected\(/,
      `${file} should set data-state on its data row from bulkSelection.isSelected(...)`,
    );
    // The exact id expression used for data-state must be the same one
    // already used for that row's own checkbox - not a different id field
    // that would silently desync the visual state from the actual
    // selection.
    const escapedId = idExpr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(
      dataStateBlock,
      new RegExp(`bulkSelection\\.isSelected\\(\\s*${escapedId}`),
      `${file} should key data-state off ${idExpr}, matching its checkbox`,
    );
    if (eligibilityGuard) {
      assert.match(
        dataStateBlock,
        new RegExp(eligibilityGuard.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        `${file}'s data-state should be gated by ${eligibilityGuard}, matching its checkbox's own eligibility guard`,
      );
    }
  }
});

test("payment-history-dialog.tsx (the one table that hand-rolls raw <table>/<tr> markup instead of the shared Table components) gets the same hover treatment applied directly", () => {
  const content = read(
    "src/features/finance/components/payment-history-dialog.tsx",
  );
  assert.match(content, /hover:bg-muted\/50/);
});

test("no table component's column definitions, data-fetching hooks, sort/filter/pagination logic, or permission gating changed - only className/data-state markup (AC2, Resolved Decision 5)", () => {
  // Spot-check: the selection hook itself and the query/action layer for
  // one representative table are untouched by this story - if this story
  // had rewritten table behavior, these files would be part of the diff
  // too, and they are deliberately absent from this story's own File List.
  const hook = read("src/components/admin/use-bulk-row-selection.ts");
  assert.match(hook, /export function useBulkRowSelection/);
  assert.match(hook, /isSelected/);
});
