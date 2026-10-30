import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(path, "utf8");

// ---------------------------------------------------------------------------
// Data layer: public-assessment-entry-queries.ts
// ---------------------------------------------------------------------------

test("resolvePublicExaminationsTenant selects metadata and resolves branding (logoUrl via signed URL, primaryColor, fontFamily) for both public exam pages", () => {
  const queries = read(
    "src/features/examinations/public-assessment-entry-queries.ts",
  );
  assert(
    queries.includes(
      '.select("id, slug, status, tenant_type, deleted_at, metadata")',
    ),
    "the tenant select must include metadata - branding lives at metadata.branding, same as admissions' public portal",
  );
  assert(queries.includes("function toBranding(metadata: unknown)"));
  assert(queries.includes('.from("school-branding")'));
  assert(
    queries.includes(".createSignedUrl(logoPath, LOGO_SIGNED_URL_TTL_SECONDS)"),
  );
  assert(queries.includes("const LOGO_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24"));
});

test("the school-branding bucket has no anon RLS policy, so the logo must always be resolved through the service-role client, never rendered as a raw storage path", () => {
  const queries = read(
    "src/features/examinations/public-assessment-entry-queries.ts",
  );
  const start = queries.indexOf(
    "async function resolvePublicExaminationsTenant",
  );
  const end = queries.indexOf("export type PublicAssessmentEntry");
  const body = queries.slice(start, end);
  assert(body.includes("createServiceRoleSupabaseClient()"));
  assert(
    !body.includes("createServerSupabaseClient"),
    "the authenticated server client (used by getCurrentTenantBranding) has no RLS access on a fully anonymous exam page",
  );
});

test("both PublicAssessmentEntry and PublicExamLanding carry branding through to their consumers", () => {
  const queries = read(
    "src/features/examinations/public-assessment-entry-queries.ts",
  );
  const entryTypeStart = queries.indexOf("export type PublicAssessmentEntry");
  const entryTypeEnd = queries.indexOf(
    "export async function resolvePublicAssessmentEntry",
  );
  assert(
    queries
      .slice(entryTypeStart, entryTypeEnd)
      .includes("branding: PublicExaminationsBranding"),
  );

  const landingTypeStart = queries.indexOf("export type PublicExamLanding");
  const landingTypeEnd = queries.indexOf(
    "export async function resolvePublicExamLanding",
  );
  assert(
    queries
      .slice(landingTypeStart, landingTypeEnd)
      .includes("branding: PublicExaminationsBranding"),
  );

  assert(queries.includes("branding: tenant.branding,"));
});

// ---------------------------------------------------------------------------
// UI: tenant landing page
// ---------------------------------------------------------------------------

test("the tenant exam landing page renders the school logo, Google Fonts link + resolved font stack, and primaryColor accents for both the authenticated and unauthenticated views", () => {
  const page = read("src/app/(public)/exam/[tenantSlug]/page.tsx");
  assert(
    page.includes(
      'import {\n  GOOGLE_FONTS_HREF,\n  resolveFontStack,\n} from "@/features/branding/font-stacks";',
    ) ||
      (page.includes("GOOGLE_FONTS_HREF") && page.includes("resolveFontStack")),
  );
  assert(page.includes("function ExamPageShell("));
  assert(page.includes("branding.logoUrl"));
  assert(page.includes("src={branding.logoUrl}"));
  assert(
    page.includes('alt=""'),
    "the logo image must have empty alt text (decorative, matches the receipts page precedent)",
  );
  assert(page.includes("branding={landing.branding}"));
  assert(
    (
      page.match(
        /style=\{primaryColor \? \{ borderColor: primaryColor \} : undefined\}/g,
      ) ?? []
    ).length >= 2,
    "primaryColor must be applied as a border accent in both the unauthenticated and authenticated views",
  );
});

test("the exam landing page's logo <img> is a plain img element, not next/image (matches the receipts page's own established exception for a signed/external URL)", () => {
  const page = read("src/app/(public)/exam/[tenantSlug]/page.tsx");
  assert(page.includes("@next/next/no-img-element"));
  assert(!page.includes('from "next/image"'));
});

// ---------------------------------------------------------------------------
// UI: per-assessment entry page/form
// ---------------------------------------------------------------------------

test("AssessmentEntryForm accepts and renders branding (logo, font stack, primaryColor), and the per-assessment page threads entry.branding through", () => {
  const form = read(
    "src/features/examinations/components/assessment-entry-form.tsx",
  );
  assert(form.includes("branding: PublicExaminationsBranding"));
  assert(form.includes("resolveFontStack(branding.fontFamily)"));
  assert(form.includes("branding.logoUrl"));
  assert(form.includes("GOOGLE_FONTS_HREF"));

  const entryPage = read(
    "src/app/(public)/exam/[tenantSlug]/[assessmentId]/page.tsx",
  );
  assert(entryPage.includes("branding={entry.branding}"));
});

test('AssessmentEntryForm imports PublicExaminationsBranding as a type-only import (it\'s a "use client" component, the source module is server-only)', () => {
  const form = read(
    "src/features/examinations/components/assessment-entry-form.tsx",
  );
  assert(form.includes('"use client"'));
  assert(
    form.includes(
      'import type { PublicExaminationsBranding } from "@/features/examinations/public-assessment-entry-queries";',
    ),
  );
});
