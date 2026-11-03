import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

// The landing page was rebuilt (Hallmark direction, src/components/landing).
// The old copy-snapshot checks are replaced by the guarantees that still
// matter: real destinations for every CTA, no data access, nothing
// invented, credited photography, reduced motion, and the metadata/PWA
// setup.
const root = process.cwd();
const read = (file) => readFileSync(path.join(root, file), "utf8");

const page = read("src/app/page.tsx");
const landingDir = path.join(root, "src/components/landing");
const landing = readdirSync(landingDir)
  .filter((file) => /\.(ts|tsx)$/.test(file))
  .map((file) => read(path.join("src/components/landing", file)))
  .join("\n");
const everything = `${page}\n${landing}`;
const layout = read("src/app/layout.tsx");
const manifest = read("src/app/manifest.ts");
const content = read("src/components/landing/content.ts");
const footer = read("src/components/landing/close.tsx");

test("the landing page composes its sections and offers request-access and sign-in", () => {
  assert.match(page, /<Hero/);
  assert.ok((everything.match(/href="\/request-access"/g) ?? []).length >= 2);
  assert.ok((everything.match(/href="\/sign-in"/g) ?? []).length >= 1);
});

test("the landing page never touches data or duplicates the request form", () => {
  assert.doesNotMatch(everything, /@\/lib\/supabase/);
  assert.doesNotMatch(everything, /"use server"/);
  assert.doesNotMatch(everything, /<form/);
});

test("nothing on the landing page is invented: no CampusDesk pricing, no metrics claims", () => {
  // The only currency on the page is the sample school receipt inside the
  // illustrated product panel (day-panels.tsx), never a CampusDesk price.
  assert.doesNotMatch(everything, /\$\d|per month|per term|\/month|pricing/i);
  assert.doesNotMatch(
    `${page}\n${landing.replace(read("src/components/landing/day-panels.tsx"), "")}`,
    /₦/,
  );
  assert.doesNotMatch(
    everything,
    /trusted by|\d[\d,]*\+? (schools|students|users)|\d+% (faster|more|less|of schools)/i,
  );
});

test("every photo is credited and the footer renders the credits", () => {
  const photos = content.match(/credit: "/g) ?? [];
  assert.ok(photos.length >= 3);
  assert.match(footer, /credit/);
  for (const file of [
    "blazers-morning.jpg",
    "classroom-lesson.jpg",
    "lesson-shadow.jpg",
  ]) {
    assert.ok(
      existsSync(path.join(root, "public/photos", file)),
      `${file} is shipped`,
    );
  }
});

test("landing motion is GSAP behind a reduced-motion media query", () => {
  assert.match(landing, /gsap\.matchMedia\(\)/);
  assert.match(landing, /prefers-reduced-motion: no-preference/);
});

test("root metadata and the PWA manifest stay in place", () => {
  assert.match(layout, /openGraph/);
  assert.match(layout, /twitter/);
  assert.match(layout, /getMetadataBaseUrl/);
  assert.match(layout, /return "http:\/\/localhost:3000"/);
  assert.match(manifest, /display: "standalone"/);
  assert.doesNotMatch(manifest, /serviceWorker/);
});
