import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// User request: back buttons on the Records pages, matching the same
// "← Back to X" convention already added to the Examinations dashboard
// pages (examinations-dashboard-back-links.test.mjs) - a plain Link
// styled "text-sm text-muted-foreground underline-offset-4 hover:underline",
// placed just above the "Records" eyebrow label. Each of the four record-
// type sub-pages already had a separate "Back to settings" Button (linking
// all the way to the tenant root) - left untouched, since it's a
// legitimate, deliberate shortcut, not something this request replaces.
// This adds the missing link back to the immediate parent (the Records
// hub), matching Examinations' sub-page-to-module-hub pattern.

const BASE = "src/app/(tenant)/[tenantSlug]/records";

test("students page links back to the Records hub", () => {
  const page = read(`${BASE}/students/page.tsx`);
  assert(page.includes("← Back to records"));
  assert(page.includes("href={`/${tenantSlug}/records`}"));
  assert(
    page.includes(
      'className="text-sm text-muted-foreground underline-offset-4 hover:underline"',
    ),
  );
  assert(
    page.includes("Back to settings"),
    "the pre-existing 'Back to settings' button must stay untouched",
  );
});

test("staff page links back to the Records hub", () => {
  const page = read(`${BASE}/staff/page.tsx`);
  assert(page.includes("← Back to records"));
  assert(page.includes("href={`/${tenantSlug}/records`}"));
  assert(page.includes("Back to settings"));
});

test("guardians page links back to the Records hub", () => {
  const page = read(`${BASE}/guardians/page.tsx`);
  assert(page.includes("← Back to records"));
  assert(page.includes("href={`/${tenantSlug}/records`}"));
  assert(page.includes("Back to settings"));
});

test("prospects page links back to the Records hub", () => {
  const page = read(`${BASE}/prospects/page.tsx`);
  assert(page.includes("← Back to records"));
  assert(page.includes("href={`/${tenantSlug}/records`}"));
  assert(page.includes("Back to settings"));
});

test("the Records hub itself has no back link - it's the module root, reachable from the sidebar, matching the Examinations hub's own precedent", () => {
  const page = read(`${BASE}/page.tsx`);
  assert(!page.includes("← Back to"));
});

test("every new back link uses the same styling convention already established for Examinations", () => {
  for (const file of [
    `${BASE}/students/page.tsx`,
    `${BASE}/staff/page.tsx`,
    `${BASE}/guardians/page.tsx`,
    `${BASE}/prospects/page.tsx`,
  ]) {
    const page = read(file);
    assert(
      page.includes(
        'className="text-sm text-muted-foreground underline-offset-4 hover:underline"',
      ),
      `${file} must use the established back-link styling`,
    );
  }
});
