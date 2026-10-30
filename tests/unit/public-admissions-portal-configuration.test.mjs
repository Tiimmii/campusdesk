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

// AC1-AC3, Tasks 2-6 - the files this story adds/touches exist.
const requiredPaths = [
  "supabase/migrations/000037_admissions_public_portal.sql",
  "supabase/migrations/000038_admissions_public_portal_value_guards.sql",
  "supabase/tests/admissions_public_portal_configuration.sql",
  "src/features/admissions/public-portal-queries.ts",
  "src/features/admissions/public-portal-rate-limit.ts",
  "src/features/admissions/public-portal-schemas.ts",
  "src/features/admissions/public-portal-service.ts",
  "src/features/admissions/components/public-admissions-form.tsx",
  "src/app/api/public-admissions/[tenantSlug]/route.ts",
  "src/app/(public)/admissions/[tenantSlug]/page.tsx",
];
for (const requiredPath of requiredPaths) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const migration = read(
  "supabase/migrations/000037_admissions_public_portal.sql",
);
const valueGuardsMigration = read(
  "supabase/migrations/000038_admissions_public_portal_value_guards.sql",
);
const rlsTest = read(
  "supabase/tests/admissions_public_portal_configuration.sql",
);
const queries = read("src/features/admissions/public-portal-queries.ts");
const rateLimit = read("src/features/admissions/public-portal-rate-limit.ts");
const schemas = read("src/features/admissions/public-portal-schemas.ts");
const service = read("src/features/admissions/public-portal-service.ts");
const form = read(
  "src/features/admissions/components/public-admissions-form.tsx",
);
const route = read("src/app/api/public-admissions/[tenantSlug]/route.ts");
const page = read("src/app/(public)/admissions/[tenantSlug]/page.tsx");

// ---------------------------------------------------------------------------
// AC2 - migration: source_metadata column, answers table, no direct writes,
// private Storage bucket with no anon/authenticated policy.
// ---------------------------------------------------------------------------
for (const token of [
  "add column source_metadata jsonb not null default '{}'::jsonb",
  "create table public.admissions_application_answers",
  "check (kind in ('document', 'question'))",
  "unique (prospect_id, requirement_id)",
  "alter table public.admissions_application_answers enable row level security",
  "admissions_application_answers_select_permitted",
  "has_active_tenant_module(tenant_id, 'admissions')",
  "has_tenant_permission(tenant_id, 'records.prospect.read')",
  "'admissions-documents'",
  "5242880",
]) {
  assert(
    migration.replaceAll(" ", "").includes(token.replaceAll(" ", "")),
    `Expected migration 000037 to include token: ${token}`,
  );
}

// No insert/update/delete RLS policy anywhere in this migration - every
// write is service-role-mediated (Open Question 4).
assert(
  !/create policy .*admissions_application_answers.*for (insert|update|delete)/i.test(
    migration,
  ),
  "admissions_application_answers must have no direct insert/update/delete RLS policy",
);

// No Storage RLS policy for the admissions-documents bucket - the server
// always writes/reads it via the service-role client (Open Question 2).
assert(
  !/create policy .*admissions[-_]documents/i.test(migration),
  "no Storage RLS policy should be created for the admissions-documents bucket in this story",
);

// ---------------------------------------------------------------------------
// Code-review follow-up: DB-level guards on admissions_application_answers.value
// (000038), added as a new migration rather than editing the already-shipped 000037.
// ---------------------------------------------------------------------------
for (const token of [
  "admissions_application_answers_value_not_blank",
  "admissions_application_answers_value_max_length",
  "check (length(trim(value)) > 0)",
  "check (char_length(value) <= 5000)",
]) {
  assert(
    valueGuardsMigration.includes(token),
    `Expected migration 000038 to include token: ${token}`,
  );
}

// ---------------------------------------------------------------------------
// pgTAP coverage didn't silently drop between edits.
// ---------------------------------------------------------------------------
for (const token of [
  "select plan(17)",
  "has_column",
  "admissions_application_answers",
  "throws_ok",
  "on delete cascade",
  "rollback;",
]) {
  assert(
    rlsTest.includes(token),
    `Expected the pgTAP test file to include token: ${token}`,
  );
}

// ---------------------------------------------------------------------------
// AC1/AC3 - public-portal-queries.ts: service-role only, never leaks
// tenant.metadata wholesale, one generic { ok: false } for every failure
// reason (AC3 - don't distinguish not-found/suspended/module-disabled).
// ---------------------------------------------------------------------------
assert(
  queries.includes("createServiceRoleSupabaseClient"),
  "public-portal-queries.ts must use the service-role client (no RLS-protected read path exists for an anonymous caller)",
);
assert(
  !queries.includes("createServerSupabaseClient") &&
    !queries.includes("resolveTenantContextBySlug"),
  "public-portal-queries.ts must not use the authenticated tenant-context helpers - they require an authenticated actor",
);
assert(
  (queries.match(/\{ ok: false \}/g) ?? []).length >= 3,
  "resolvePublicAdmissionsPortal must return the same generic { ok: false } shape for every failure reason",
);
for (const cachingPrimitive of [
  "unstable_cache",
  '"use cache"',
  "revalidateTag",
]) {
  assert(
    !queries.includes(cachingPrimitive),
    `public-portal-queries.ts must not use ${cachingPrimitive} - public admissions outcomes must stay a fresh read`,
  );
}
assert(
  /try\s*{/.test(queries) && queries.includes("} catch {"),
  "resolvePublicAdmissionsPortal must wrap its service-role calls in try/catch so an unexpected throw still returns the generic { ok: false } shape",
);

// ---------------------------------------------------------------------------
// AC3 - rate limiting: honeypot + in-memory window, tenant-scoped key.
// ---------------------------------------------------------------------------
for (const token of [
  "server-only",
  "honeypotValue",
  "rate_guard",
  "honeypot",
  "WINDOW_MS",
  "MAX_REQUESTS_PER_WINDOW",
  "tenantId",
]) {
  assert(
    rateLimit.includes(token),
    `Expected public-portal-rate-limit.ts to include token: ${token}`,
  );
}

// ---------------------------------------------------------------------------
// AC1 - schemas.ts: dynamic per-tenant schema, required-ness driven by the
// tenant's own admissions_requirements, not a static shape.
// ---------------------------------------------------------------------------
for (const token of [
  "buildPublicAdmissionsSubmissionSchema",
  "requirements: PublicAdmissionsRequirement[]",
  'kind === "question"',
  'kind === "document"',
  "instanceof(File",
  "website",
  "MAX_DOCUMENT_SIZE_BYTES",
  "MAX_ANSWER_LENGTH",
  "guardianFirstName",
  "guardianLastName",
  "guardianRelationship",
  "guardianEmail",
  "guardianPhone",
]) {
  assert(
    schemas.includes(token),
    `Expected schemas.ts to include token: ${token}`,
  );
}

// ---------------------------------------------------------------------------
// AC2 - service.ts: service-role prospect insert + document upload +
// answers insert, no RPC.
// ---------------------------------------------------------------------------
for (const token of [
  "createServiceRoleSupabaseClient",
  '.from("prospects")',
  '.from("admissions_application_answers")',
  ".storage",
  "admissions-documents",
  "source_metadata",
  "sniffAllowedDocumentType",
  "arrayBuffer",
  '.from("guardians")',
  '.from("prospect_guardians")',
  "relationship_label",
  "is_primary_contact",
]) {
  assert(
    service.includes(token),
    `Expected service.ts to include token: ${token}`,
  );
}
assert(
  !service.includes(".rpc("),
  "public-portal-service.ts must not call an RPC - the write pattern is service-role bypass (Open Question 4)",
);
assert(
  !service.includes("document.file.type") &&
    !service.includes("document.file.name"),
  "public-portal-service.ts must not trust the client-declared file.type/filename - the Storage content-type/extension must come from server-side magic-byte sniffing",
);

// ---------------------------------------------------------------------------
// AC2/AC3 - Route Handler: no auth check, generic responses, rate-limit +
// honeypot wired, audit event recorded with the tenant-association pattern
// resolved for Open Question 5, never RATE_LIMITED distinguishes honeypot
// from real rate-limiting to the client.
// ---------------------------------------------------------------------------
for (const token of [
  "export async function POST",
  "resolvePublicAdmissionsPortal",
  "checkPublicAdmissionsRateLimit",
  "buildPublicAdmissionsSubmissionSchema",
  "createPublicProspectSubmission",
  "recordAuditEvent",
  "verifiedPlatformActor: true",
  "targetTenantId",
  "AUDIT_SOURCES.ROUTE_HANDLER",
  "GENERIC_UNAVAILABLE_MESSAGE",
  "GENERIC_FAILURE_MESSAGE",
  "content-length",
  "MAX_DOCUMENT_SIZE_BYTES",
  "toFieldErrors",
  "guardian:",
  "guardianFirstName",
  "guardianRelationship",
]) {
  assert(route.includes(token), `Expected route.ts to include token: ${token}`);
}
assert(
  !route.includes("requirePermission") &&
    !route.includes("requireTenantContext"),
  "the public Route Handler must never call an authenticated-actor gate - it has no actor to check",
);
assert(
  !route.includes("as Record<\n    string,\n    string[]\n  >") &&
    !/flatten\(\)\.fieldErrors as Record/.test(route),
  "route.ts must not blindly cast Zod's flatten().fieldErrors - use toFieldErrors() to filter undefined entries",
);
// A throw from recordAuditEvent must not turn an already-created prospect
// into a false SUBMISSION_FAILED response to the client - the audit call
// must sit in its own try/catch, separate from createPublicProspectSubmission's.
const auditCallIndex = route.indexOf("await recordAuditEvent(");
const submissionCallIndex = route.indexOf(
  "await createPublicProspectSubmission(",
);
assert(
  auditCallIndex > submissionCallIndex &&
    submissionCallIndex >= 0 &&
    auditCallIndex >= 0,
  "expected createPublicProspectSubmission to run before recordAuditEvent in route.ts",
);
const betweenCalls = route.slice(auditCallIndex - 40, auditCallIndex);
assert(
  betweenCalls.includes("try"),
  "recordAuditEvent must be wrapped in its own try block, separate from the prospect-creation try/catch",
);

// ---------------------------------------------------------------------------
// AC1 - public page: no auth check, generic not-found for every failure
// reason, renders the dynamic form.
// ---------------------------------------------------------------------------
for (const token of [
  "resolvePublicAdmissionsPortal",
  "notFound()",
  "PublicAdmissionsForm",
  "fontFamily",
]) {
  assert(page.includes(token), `Expected page.tsx to include token: ${token}`);
}
assert(
  !page.includes("requirePermission") && !page.includes("requireTenantContext"),
  "the public page must never call an authenticated-actor gate - it has no actor to check",
);

// ---------------------------------------------------------------------------
// AC1 - form: accessible labels, mobile input types, recoverable
// validation (values never cleared on error), honeypot field present.
// ---------------------------------------------------------------------------
for (const token of [
  'type="email"',
  'type="tel"',
  'type="date"',
  'type="file"',
  "aria-describedby",
  'aria-hidden="true"',
  "tabIndex={-1}",
  'autoComplete="off"',
  "multipart",
  "Guardian information",
  "guardianFirstName",
  "guardianLastName",
  "guardianRelationship",
  "guardianEmail",
  "guardianPhone",
]) {
  assert(
    form.includes(token),
    `Expected public-admissions-form.tsx to include token: ${token}`,
  );
}
// "Recoverable validation" - entered values must never be reset inside the
// error-handling branch of the submit handler.
const submitHandlerMatch = form.match(
  /async function handleSubmit[\s\S]*?\n\}/,
);
assert(
  Boolean(submitHandlerMatch),
  "handleSubmit function not found in public-admissions-form.tsx",
);
assert(
  !/setValues\(\s*initial|setValues\(\{\}\)/.test(submitHandlerMatch[0]),
  "handleSubmit must never reset form values (AC1's recoverable validation)",
);
