import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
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

function walk(dir) {
  if (!existsSync(dir)) {
    return [];
  }

  return readdirSync(dir).flatMap((entry) => {
    const fullPath = path.join(dir, entry);
    const stat = statSync(fullPath);

    return stat.isDirectory() ? walk(fullPath) : [fullPath];
  });
}

const page = read("src/app/page.tsx");
const layout = read("src/app/layout.tsx");
const globals = read("src/app/globals.css");
const manifest = read("src/app/manifest.ts");
const packageJson = JSON.parse(read("package.json"));

const requiredLandingCopy = [
  "CampusDesk",
  "multi-school educational operations platform",
  "school operations command center",
  "Built for the real operating rhythm of schools",
  "Request access",
  "Sign in",
  "Core value proposition",
  "Features overview",
  "Why schools choose CampusDesk",
  "A product preview, not live school data",
  "Product modules overview",
  "Pricing preview",
  "Compare rollout directions",
  "Coming soon modules",
  "Trusted foundations",
  "Contact Platform",
];

for (const copy of requiredLandingCopy) {
  assert(page.includes(copy), `Landing page missing required copy: ${copy}`);
}

const v1Capabilities = [
  "Student records",
  "Admissions pipeline",
  "Finance tracking",
  "Examination engine",
  "Audit foundation",
  "Role and permission controls",
];

for (const capability of v1Capabilities) {
  assert(
    page.includes(capability),
    `Missing Product V1 capability: ${capability}`,
  );
}

const comingSoonModules = [
  "Hostel",
  "Transport",
  "Meal ticketing",
  "Library",
  "LMS",
  "AI assistant",
];

for (const moduleName of comingSoonModules) {
  assert(
    page.includes(moduleName),
    `Missing coming-soon module: ${moduleName}`,
  );
}

assert(
  page.includes('href="/request-access"'),
  "Request access CTA should navigate to the public request access form",
);
assert(
  page.includes('href="/sign-in"'),
  "Landing page should include a sign-in CTA link",
);
assert(
  !page.includes("<form"),
  "Landing page should not duplicate the request-access form",
);
assert(!page.includes("use server"), "S1.6 must not implement Server Actions");
assert(!page.includes("@/lib/supabase"), "Landing page must not call Supabase");
assert(
  page.includes("@/components/ui/button"),
  "Landing page should use shadcn Button",
);

for (const token of [
  "landing-page-v2",
  "t-stagger",
  "t-panel",
  "Premium SaaS marketing experience",
  "Static dashboard preview",
  "Illustrative sample data",
  "No live school data",
  "Admin confidence",
  "Operational clarity",
  "Implementation boundaries",
]) {
  assert(page.includes(token), `Landing Page V2 missing token: ${token}`);
}

for (const cta of [
  "Request platform access",
  "Discuss rollout with Platform",
  "Start with a controlled review",
]) {
  assert(page.includes(cta), `Landing Page V2 missing CTA: ${cta}`);
}

assert(
  (page.match(/<RequestAccessButton/g) ?? []).length >= 4 &&
    page.includes('href="/request-access"'),
  "Landing Page V2 should repeat request-access CTAs across major conversion sections",
);

assert(
  !page.includes("\u20a6") &&
    !page.includes("$99") &&
    !page.includes("per month") &&
    !page.includes("per term"),
  "Pricing preview must not invent final prices",
);

assert(
  page.includes("bg-background"),
  "Page should use shadcn background token",
);
assert(
  page.includes("text-foreground"),
  "Page should use shadcn foreground token",
);
assert(page.includes("dark:"), "Page should include dark-mode styling");
assert(
  page.includes("sm:"),
  "Page should include small breakpoint responsive styling",
);
assert(
  page.includes("lg:"),
  "Page should include large breakpoint responsive styling",
);
assert(
  page.includes("motion-safe:"),
  "Page should use reduced-motion-aware transition utilities",
);
assert(
  globals.includes("prefers-reduced-motion: reduce"),
  "Custom transition utilities must respect prefers-reduced-motion",
);
assert(
  globals.includes("--stagger-dur") &&
    globals.includes(".t-stagger") &&
    globals.includes(".t-panel-slide"),
  "Landing Page V2 should install transitions.dev-aligned stagger and panel reveal hooks",
);
assert(
  (page.match(/landing-section-reveal/g) ?? []).length >= 6 &&
    globals.includes(".landing-section-reveal") &&
    globals.includes("animation-timeline: view()"),
  "Landing Page V2 should include scroll-triggered progressive section reveal hooks",
);
assert(
  globals.includes(".landing-page-v2,") &&
    globals.includes(".landing-page-v2 *") &&
    !page.includes("the School operations command center"),
  "Landing Page V2 should disable page-level motion for reduced-motion users and keep hero copy polished",
);

assert(
  layout.includes("openGraph"),
  "Root metadata should include Open Graph metadata",
);
assert(
  layout.includes("twitter"),
  "Root metadata should include Twitter metadata",
);
assert(
  layout.includes("getMetadataBaseUrl"),
  "Metadata base URL should use a safe helper",
);
assert(
  layout.includes("try {"),
  "Metadata base URL helper should validate configured URLs",
);
assert(
  layout.includes('return "http://localhost:3000"'),
  "Metadata base URL helper should fall back safely for local development",
);
assert(
  layout.includes("multi-school educational operations platform"),
  "Metadata should describe CampusDesk's product category",
);
assert(
  manifest.includes('display: "standalone"'),
  "Manifest should remain PWA-ready",
);
assert(
  !manifest.includes("serviceWorker"),
  "S1.6 must not add service worker behavior",
);

const sourceFiles = walk(path.join(root, "src")).filter((file) =>
  /\.(ts|tsx|css)$/.test(file),
);
const sourceText = sourceFiles
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");

const forbiddenTerms = [
  "request_access",
  "Paystack",
  "serviceWorker",
  "exam-pwa",
  "zustand",
  "redux",
];

for (const term of forbiddenTerms) {
  assert(
    !sourceText.includes(term),
    `Out-of-scope implementation term found: ${term}`,
  );
}

assert(
  !existsSync(path.join(root, "src/app/request-access/route.ts")),
  "S1.6 must not add request-access route handler",
);
assert(
  !existsSync(path.join(root, "src/app/request-access/actions.ts")),
  "S1.6 must not add request-access Server Actions",
);
assert(!packageJson.dependencies.zustand, "S1.6 must not add Zustand");
assert(!packageJson.dependencies.redux, "S1.6 must not add Redux");

console.log("Public landing page verified.");
