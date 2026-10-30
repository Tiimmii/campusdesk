import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// Bug fix: "I can't edit the subject/courses on academic structure page."
// Root cause: the create/edit form (academic-structure-record-form.tsx) is
// a server-rendered sibling of the client-fetched table above it (all five
// sections - Sessions/Terms/Levels/Departments/Subjects - share this same
// architecture via use-academic-structure-list.ts). A successful save only
// ever revalidated the Next.js cache server-side; the table's own
// useState-seeded client list had no way to notice, so a saved edit (or a
// newly created record) never appeared without an unrelated action
// (search/filter/page change, or a full page reload) forcing a client
// refetch - indistinguishable, from the user's side, from "editing doesn't
// work at all". Fixed with the same two-part pattern already established
// for assessment-grading-form.tsx's identical class of bug: the form calls
// router.refresh() on success, and the list hook syncs its local state
// whenever the server hands down fresh initialList/initialParams.

test("academic-structure-record-form.tsx calls router.refresh() on a successful save when no onSuccess is provided, mirroring assessment-grading-form.tsx's identical fix", () => {
  const form = read(
    "src/features/academic-structure/components/academic-structure-record-form.tsx",
  );
  assert(form.includes('import { useRouter } from "next/navigation";'));
  assert(form.includes("const router = useRouter();"));
  const start = form.indexOf("useEffect(() => {\n    if (state.ok) {");
  assert(start !== -1, "must have a useEffect gated on state.ok");
  const end = form.indexOf("}, [state, router, onSuccess]);", start);
  assert(end !== -1);
  const body = form.slice(start, end);
  assert(body.includes("router.refresh();"));
  assert(body.includes("onSuccess();"));
});

test("router.refresh() and onSuccess() are mutually exclusive per save, not both fired - two independent refresh mechanisms racing to setList last was the actual bug reported after the Subjects sheet shipped ('Record updated' toast appeared but the department change never visibly landed)", () => {
  const form = read(
    "src/features/academic-structure/components/academic-structure-record-form.tsx",
  );
  const start = form.indexOf("useEffect(() => {\n    if (state.ok) {");
  const end = form.indexOf("}, [state, router, onSuccess]);", start);
  const body = form.slice(start, end);
  assert(
    body.includes(
      "if (onSuccess) {\n        onSuccess();\n      } else {\n        router.refresh();\n      }",
    ),
    "onSuccess must take over entirely when provided, not run alongside router.refresh()",
  );
});

test("use-academic-structure-list.ts syncs local params/searchInput/list state whenever the server-provided initialList/initialParams change", () => {
  const hook = read(
    "src/features/academic-structure/components/use-academic-structure-list.ts",
  );
  const start = hook.indexOf(
    "useEffect(() => {\n    setParams(initialParams);",
  );
  assert(
    start !== -1,
    "must have a useEffect that resyncs state from the initial* props",
  );
  const end = hook.indexOf("}, [initialList, initialParams]);", start);
  assert(end !== -1);
  const body = hook.slice(start, end);
  assert(body.includes("setParams(initialParams);"));
  assert(body.includes("setSearchInput(initialParams.search);"));
  assert(body.includes("setList(initialList);"));
});

test("the resync effect is a separate effect from the unmount-only debounce-cleanup effect, and does not fire on every render (only when initialList/initialParams actually change identity)", () => {
  const hook = read(
    "src/features/academic-structure/components/use-academic-structure-list.ts",
  );
  const cleanupEffectCount = (
    hook.match(/useEffect\(\s*\(\)\s*=>\s*\(\)\s*=>/g) ?? []
  ).length;
  assert.equal(
    cleanupEffectCount,
    1,
    "the debounce-timeout cleanup effect must still be present, unchanged",
  );
  const resyncEffectIndex = hook.indexOf("}, [initialList, initialParams]);");
  assert(resyncEffectIndex !== -1);
});

test("this fix applies to all five Academic Structure sections (Sessions/Terms/Levels/Departments/Subjects), since they all share this one form component and one list hook", () => {
  const sections = read(
    "src/features/academic-structure/components/academic-structure-sections.tsx",
  );
  const sectionsFormUsageCount = (
    sections.match(/<AcademicStructureRecordForm/g) ?? []
  ).length;
  // Bug fix: "the Session/Term/Level/Department edit sidebar doesn't come
  // out when I click edit" - those four sections were left on the old
  // inline create-or-edit swap (easy to miss - it renders below the table,
  // not as a visible panel) after Subjects alone was migrated to a real
  // RecordDetailSheet. All five sections now follow the same pattern: this
  // file only ever renders the create form (1 usage each = 5); every
  // section's edit form lives inside its own table component's sheet.
  assert.equal(
    sectionsFormUsageCount,
    5,
    "5 sections x 1 create-form usage = 5 - edit forms all moved into their table's RecordDetailSheet",
  );

  for (const table of [
    "academic-sessions-table.tsx",
    "academic-terms-table.tsx",
    "academic-levels-table.tsx",
    "departments-table.tsx",
    "subjects-table.tsx",
  ]) {
    const content = read(`src/features/academic-structure/components/${table}`);
    assert(
      content.includes("<AcademicStructureRecordForm"),
      `${table}'s edit form should live in the table component, wrapped in a RecordDetailSheet`,
    );
    assert(
      content.includes("<RecordDetailSheet"),
      `${table} must wrap its edit form in a RecordDetailSheet`,
    );
    assert(
      content.includes("onSuccess={refetch}"),
      `${table}'s edit form must wire onSuccess={refetch}, not fall back to router.refresh()`,
    );
    assert(
      content.includes("useAcademicStructureList("),
      `${table} must use the shared hook that now carries the fix`,
    );
  }
});
