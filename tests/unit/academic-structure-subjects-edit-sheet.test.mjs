import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");
const table = read(
  "src/features/academic-structure/components/subjects-table.tsx",
);
const sections = read(
  "src/features/academic-structure/components/academic-structure-sections.tsx",
);

// User follow-up: "Like the edit modal dosent show" - clarifying that the
// actual problem wasn't (only) stale data after a save, but that clicking
// Edit never opened anything resembling a modal in the first place.
// Subjects used the old `?edit=<id>` Link-to-a-server-round-trip pattern
// (an inline form swap far below the table, easy to miss entirely) -
// exactly the pattern the Records domain moved away from for this same
// reason (see RecordDetailSheet's own header comment and the s7-support
// hardening doc's "edit sidebar performance" theme). Fixed by moving
// Subjects to the identical fully-client-driven RecordDetailSheet pattern
// staff-records-table.tsx already established: edit state lives in the
// table's own client state (sourced from list.rows, no server round trip
// to open), the row action opens it via onSelect instead of a Link href,
// and a save triggers onSuccess={refetch} to update the table immediately.

test("SubjectsTable owns its own client-side edit-target state, seeded once from an initialEditId prop (not re-derived from editId on every server render)", () => {
  assert(table.includes("initialEditId: string | null;"));
  assert(
    table.includes(
      "const [editTargetId, setEditTargetId] = useState<string | null>(\n    initialEditId,\n  );",
    ),
  );
  assert(
    table.includes(
      "const editingSubject = editTargetId\n    ? (list.rows.find((row) => row.id === editTargetId) ?? null)\n    : null;",
    ),
    "editingSubject must be found in the table's own client-fetched list.rows, not a server-passed row",
  );
});

test("openEdit/closeEdit update history.replaceState (bookmarkable, but never a navigation) instead of using a Link href", () => {
  const openStart = table.indexOf("function openEdit(id: string) {");
  const openEnd = table.indexOf("function closeEdit", openStart);
  const openBody = table.slice(openStart, openEnd);
  assert(openBody.includes("setEditTargetId(id);"));
  assert(openBody.includes("window.history.replaceState("));
  assert(openBody.includes("withEditParam("));

  const closeStart = table.indexOf("function closeEdit() {");
  const closeEnd = table.indexOf("return (", closeStart);
  const closeBody = table.slice(closeStart, closeEnd);
  assert(closeBody.includes("setEditTargetId(null);"));
  assert(closeBody.includes("window.history.replaceState("));

  assert(
    !table.includes("href: withEditParam("),
    "the old Link-href Edit action must be gone",
  );
});

test("the row's Edit action calls openEdit via onSelect (a DropdownMenuItem element), not an href", () => {
  const start = table.indexOf('label: "Edit"');
  const end = table.indexOf("},", start);
  const block = table.slice(start, end);
  assert(block.includes("onSelect={(event) => {"));
  assert(block.includes("openEdit(row.id)"));
});

test("the edit sheet is a real RecordDetailSheet (matches every other domain's modal pattern), wraps the shared form, and wires onSuccess to refetch so a save is reflected immediately without a page reload", () => {
  const sheetStart = table.indexOf("{editingSubject ? (");
  assert(sheetStart !== -1);
  const sheetBlock = table.slice(sheetStart, table.indexOf("</>", sheetStart));
  assert(sheetBlock.includes("<RecordDetailSheet"));
  assert(sheetBlock.includes("onClose={closeEdit}"));
  assert(sheetBlock.includes("title={editingSubject.name}"));
  assert(sheetBlock.includes("action={updateSubject}"));
  assert(sheetBlock.includes("id={editingSubject.id}"));
  assert(sheetBlock.includes("onSuccess={refetch}"));
});

test("SubjectsSection no longer computes/renders an inline edit form - it only renders the always-visible create form, and threads departmentOptions/initialEditId down to the table instead", () => {
  const start = sections.indexOf("export async function SubjectsSection(");
  const end = sections.indexOf("\nexport async function", start + 1);
  const block = sections.slice(start, end === -1 ? undefined : end);

  assert(
    !block.includes("editingSubject"),
    "no server-computed editingSubject should remain in this section",
  );
  assert(!block.includes("action={updateSubject}"));
  assert(block.includes("action={createSubject}"));
  assert(block.includes("initialEditId={editId}"));
  assert(block.includes("departmentOptions={departmentFieldOptions}"));
});

test("updateSubject is no longer imported/used in academic-structure-sections.tsx (its only remaining call site is subjects-table.tsx)", () => {
  assert(!sections.includes("updateSubject"));
  assert(table.includes("archiveSubject,\n  updateSubject,"));
});
