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

for (const requiredPath of [
  "src/features/branding/schemas.ts",
  "src/features/branding/action-states.ts",
  "src/features/branding/queries.ts",
  "src/features/branding/actions.ts",
  "src/features/branding/components/branding-form.tsx",
  "src/features/branding/theme-presets.tsx",
  "src/app/(tenant)/[tenantSlug]/branding/page.tsx",
  "src/lib/theme/contrast.ts",
  "src/lib/theme/tokens.ts",
  "supabase/migrations/000011_tenant_branding_configuration.sql",
  "supabase/tests/tenant_branding_configuration.sql",
]) {
  assert(existsSync(path.join(root, requiredPath)), `Missing ${requiredPath}`);
}

const schemas = read("src/features/branding/schemas.ts");
const actionStates = read("src/features/branding/action-states.ts");
const queries = read("src/features/branding/queries.ts");
const actions = read("src/features/branding/actions.ts");
const form = read("src/features/branding/components/branding-form.tsx");
const themePresets = read("src/features/branding/theme-presets.tsx");
const page = read("src/app/(tenant)/[tenantSlug]/branding/page.tsx");
const migration = read(
  "supabase/migrations/000011_tenant_branding_configuration.sql",
);
const sqlTest = read("supabase/tests/tenant_branding_configuration.sql");
const events = read("src/lib/audit/events.ts");
const contrast = read("src/lib/theme/contrast.ts");
const tokens = read("src/lib/theme/tokens.ts");
const settings = read("src/features/tenants/school-tenant-settings.tsx");
const seeds = read("supabase/seeds/001_platform_catalog.sql");

assert(
  schemas.includes("updateTenantBrandingSchema") &&
    schemas.includes(".strict()") &&
    schemas.includes('z.literal("confirm-branding-change"'),
  "updateTenantBrandingSchema should be strict and require explicit confirmation",
);

assert(
  actionStates.includes("BrandingUpdateState") &&
    actionStates.includes("initialBrandingUpdateState"),
  "action-states.ts should export BrandingUpdateState and initialBrandingUpdateState",
);

assert(
  queries.includes("getCurrentTenantBranding") &&
    queries.includes("throw new Error"),
  "queries.ts should export getCurrentTenantBranding and throw on error (fail-closed)",
);

assert(
  queries.includes("logoUrl") && queries.includes("createSignedUrl"),
  "getCurrentTenantBranding should resolve logoPath to a usable signed URL (school-branding is a private bucket - logoPath alone is not a fetchable <img src>)",
);

const actionStart = actions.indexOf(
  "export async function updateTenantBranding",
);
assert(
  actionStart >= 0,
  "updateTenantBranding should be exported from actions.ts",
);
const actionBody = actions.slice(actionStart);

assert(
  actionBody.includes("requirePermission") &&
    actionBody.includes('"tenant_branding.manage"') &&
    actionBody.includes("allowSetupTenant: true"),
  "Server Action should require tenant_branding.manage with allowSetupTenant: true",
);

assert(
  !actionBody.includes("allowPlatformAuthority: true"),
  "Server Action must not allow Platform platform authority bypass",
);

assert(
  actionBody.includes("isPlatformActor") &&
    actionBody.includes('"FORBIDDEN"'),
  "Server Action should deny Platform platform actors without a matching school membership",
);

assert(
  actions.includes("update_tenant_branding") &&
    actions.includes("persistBrandingUpdate") &&
    actionBody.includes("persistBrandingUpdate"),
  "Server Action should persist through the update_tenant_branding RPC",
);

assert(
  actionBody.includes(
    "revalidatePath(`/${persisted.data.tenant_slug}/branding`)",
  ),
  "Server Action should revalidate the branding route",
);

assert(
  actionBody.includes("revalidatePath(`/${persisted.data.tenant_slug}`)"),
  "Server Action should revalidate the settings route",
);

// Migration token checks
for (const token of [
  "school-branding",
  "update_tenant_branding",
  "security definer",
  "tenant_branding.manage",
  "school_administrator",
  "ict_administrator",
  "TENANT_BRANDING_PROFILE_REQUIRED",
  "TENANT_BRANDING_TENANT_NOT_FOUND",
  "TENANT_BRANDING_FORBIDDEN",
  "TENANT_BRANDING_TENANT_SUSPENDED",
  "TENANT_BRANDING_TENANT_NOT_ACTIVE",
  "TENANT_BRANDING_INVALID_ACCENT_COLOR",
  "TENANT_BRANDING_INVALID_LOGO_PATH",
  "TENANT_BRANDING_AUDIT_MODULE_NOT_FOUND",
  "jsonb_set",
  "tenant_branding.updated",
  "previous_values",
  "new_values",
  "audit_events",
]) {
  assert(migration.includes(token), `Migration missing token: ${token}`);
}

// No-op short-circuit appears before audit insert.
assert(
  migration.indexOf("No-op short-circuit") <
    migration.indexOf("insert into public.audit_events"),
  "Migration should short-circuit before the audit insert when values are unchanged",
);

// seeds file updated
assert(
  seeds.includes("tenant_branding.manage"),
  "supabase/seeds/001_platform_catalog.sql should include tenant_branding.manage",
);

// Audit constant
assert(
  events.includes('"tenant_branding.updated"'),
  "src/lib/audit/events.ts should define the tenant_branding.updated action constant",
);

// Contrast utility structure
for (const token of [
  "relativeLuminance",
  "contrastRatio",
  "meetsWcagAA",
  "isValidHex",
  "0.2126",
  "0.05",
]) {
  assert(
    contrast.includes(token),
    `src/lib/theme/contrast.ts missing: ${token}`,
  );
}

// Token constants
assert(
  tokens.includes("#0F766E"),
  "src/lib/theme/tokens.ts should define PRIMARY_TEAL (#0F766E)",
);
assert(
  tokens.includes("#0F172A"),
  "src/lib/theme/tokens.ts should define DARK_BG (#0F172A)",
);

// Form component checks
for (const token of [
  "useActionState",
  "PendingButton",
  "FeedbackMessage",
  'name="logoPath"',
  'name="accentColor"',
  'name="confirmation"',
  'value="confirm-branding-change"',
  "DialogContent",
  "disabled={isPending}",
  "onEscapeKeyDown",
  "isValidHex",
  "school-branding",
]) {
  assert(form.includes(token), `branding-form.tsx missing: ${token}`);
}

// s12-6 follow-on: SCHOOL_THEMES/ColorSlot/ThemeCard/BrandingPreview and the
// contrast-checking helpers that back them were extracted out of
// branding-form.tsx into a shared module, so Platform's personal branding
// picker (account-settings-form.tsx) can reuse the exact same
// theme-picker/preview UX instead of a smaller, inconsistent reimplementation.
// branding-form.tsx still imports and uses all of these; only their
// definitions moved.
for (const token of [
  "SCHOOL_THEMES",
  "ThemeCard",
  "ColorSlot",
  "BrandingPreview",
  "meetsWcagAA",
  "ocean-teal",
  "royal-blue",
]) {
  assert(themePresets.includes(token), `theme-presets.tsx missing: ${token}`);
}
assert(
  form.includes('from "@/features/branding/theme-presets"'),
  "branding-form.tsx should import the shared theme presets, not redefine them",
);

// Page checks
assert(
  page.includes('"tenant_branding.manage"') && page.includes("canManage"),
  "Branding page should gate access by tenant_branding.manage",
);

// Settings link card
assert(
  settings.includes("branding") && settings.includes("Branding"),
  "school-tenant-settings.tsx should link to the branding route",
);

// pgTAP structure
assert(
  sqlTest.includes("select plan(") &&
    sqlTest.includes("select * from finish()"),
  "SQL test should use pgTAP plan/finish",
);

// Scope-creep absence
const combinedSource = [
  schemas,
  actionStates,
  queries,
  actionBody,
  form,
  page,
  migration,
].join("\n");

for (const forbiddenToken of [
  "src/features/records",
  "src/features/admissions",
  "src/features/finance",
  "src/features/examinations",
  "tenant-theme",
  "Redux",
  "Zustand",
  "Resend",
  "Inngest",
  "Paystack",
]) {
  assert(
    !combinedSource.toLowerCase().includes(forbiddenToken.toLowerCase()),
    `S4.5 should not introduce out-of-scope tokens: ${forbiddenToken}`,
  );
}

// Regression: a prop-driven "resync local state from currentBranding"
// effect used to overwrite the user's in-progress theme/color selection
// whenever the parent Server Component re-rendered with fresh props (e.g.
// the revalidatePath-triggered refresh after a successful save arriving
// asynchronously, after the user had already picked a *different* theme).
// The fix removes that effect entirely and derives the dialog's "previous"
// comparison values from a `confirmedBranding` state that only ever
// advances from the Server Action's own return value on success - never
// from the currentBranding prop refreshing on its own.
assert(
  !form.includes(
    "currentBranding.accentColor,\n    currentBranding.primaryColor,",
  ),
  "branding-form.tsx must not resync accentColor/primaryColor/etc from the currentBranding prop inside a useEffect dependency array - that races with the user picking a new theme before a post-save prop refresh arrives",
);
assert(
  form.includes("confirmedBranding"),
  "branding-form.tsx must track a confirmedBranding baseline updated directly from a successful save, not from the currentBranding prop",
);
for (const token of [
  "prev: confirmedBranding.accentColor",
  "prev: confirmedBranding.primaryColor",
  "prev: confirmedBranding.highlightColor",
  "prev: confirmedBranding.notificationColor",
  "describeLogoChange(confirmedBranding.logoPath, logoPath)",
  "{confirmedBranding.fontFamily ||",
]) {
  assert(
    form.includes(token),
    `branding-form.tsx's confirmation dialog must diff against confirmedBranding, not the raw currentBranding prop: missing "${token}"`,
  );
}

// Live feedback (2026-09-03): the outer "Save branding" button previously
// gated only on validity (canOpenDialog), never on whether anything had
// actually changed since the last save - confirmedBranding already tracked
// the right baseline (for the dialog's own diff above), it just wasn't
// being compared against. Mirrors FeeCategoryPaymentPlanRow's isDirty
// pattern (project-context.md's UI standard). The dialog's own
// BrandingSubmitButton stays gated on confirmChecked alone, unchanged - a
// one-shot dialog action, excluded by that standard's own wording.
assert(
  form.includes(
    "!isUploading && allHexValid && allHexAccessible && !isPending && isDirty",
  ),
  "canOpenDialog must also require isDirty, not just validity/pending state",
);
for (const comparison of [
  'logoPath !== (confirmedBranding.logoPath ?? "")',
  'accentColor !== (confirmedBranding.accentColor ?? "")',
  'primaryColor !== (confirmedBranding.primaryColor ?? "")',
  'highlightColor !== (confirmedBranding.highlightColor ?? "")',
  'notificationColor !== (confirmedBranding.notificationColor ?? "")',
  "fontFamily !== safeFont(confirmedBranding.fontFamily)",
]) {
  assert(
    form.includes(comparison),
    `isDirty must compare every field against confirmedBranding: missing "${comparison}"`,
  );
}
