import "server-only";

import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

// The first public, unauthenticated, tenant-scoped read path in the
// examinations domain - mirrors
// src/features/admissions/public-portal-queries.ts's exact established
// pattern: no RLS policy grants anon/authenticated read on `assessments`
// directly for a visitor who may not even hold a membership yet (the
// access-code path), so this goes through the service-role client, never
// the server/browser client, and returns only a public-safe subset. Every
// failure reason (tenant missing/suspended, module disabled, assessment
// missing/outside its window) collapses into one generic "not found" -
// mirroring the public admissions portal's own reasoning that these must
// stay indistinguishable to a visitor.

// Logo signing (000079) - the "school-branding" storage bucket has no
// anon/public RLS policy at all (only `authenticated` active tenant
// members can read it directly), so a signed URL is the only way to
// surface a logo on an unauthenticated page. Same TTL as
// src/features/branding/queries.ts's getCurrentTenantBranding (not
// exported from there, so duplicated here rather than importing across
// domains) - regenerated fresh on every page load regardless, the TTL
// just needs to outlive one render.
const LOGO_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24;

export type PublicExaminationsBranding = {
  logoUrl: string | null;
  primaryColor: string | null;
  fontFamily: string | null;
};

function toBranding(metadata: unknown): {
  logoPath: string | null;
  primaryColor: string | null;
  fontFamily: string | null;
} {
  const branding =
    metadata && typeof metadata === "object"
      ? (metadata as Record<string, unknown>).branding
      : null;
  const record =
    branding && typeof branding === "object"
      ? (branding as Record<string, unknown>)
      : {};

  const stringOrNull = (value: unknown) =>
    typeof value === "string" && value.length > 0 ? value : null;

  return {
    logoPath: stringOrNull(record.logoPath),
    primaryColor: stringOrNull(record.primaryColor),
    fontFamily: stringOrNull(record.fontFamily),
  };
}

type PublicExaminationsTenant = {
  id: string;
  slug: string;
  branding: PublicExaminationsBranding;
};

// Extracted so the landing page can ALSO check "admissions" is active (for
// the prospect access-code tab) using the identical is_active + status
// logic, without duplicating it a second time.
async function checkTenantModuleActive(
  supabase: ReturnType<typeof createServiceRoleSupabaseClient>,
  tenantId: string,
  moduleSlug: string,
): Promise<boolean> {
  const { data: moduleRow } = await supabase
    .from("tenant_modules")
    .select("status, modules!inner(slug, is_active)")
    .eq("tenant_id", tenantId)
    .eq("modules.slug", moduleSlug)
    .maybeSingle();

  const moduleRowTyped = moduleRow as {
    status: string;
    modules: { slug: string; is_active: boolean };
  } | null;

  // is_active (code review fix) was previously selected but never
  // actually checked - only tenant_modules.status was, so a globally
  // disabled module wouldn't correctly block entry.
  return (
    Boolean(moduleRowTyped) &&
    ["active", "trial"].includes(moduleRowTyped!.status) &&
    moduleRowTyped!.modules.is_active === true
  );
}

// Shared by resolvePublicAssessmentEntry (single assessment, known id) and
// resolvePublicExamLanding (000074 - tenant-wide open list, no id known
// yet) - both need the identical tenant/module gate, and now both need
// the identical branding resolution.
async function resolvePublicExaminationsTenant(
  tenantSlug: string,
): Promise<PublicExaminationsTenant | null> {
  const supabase = createServiceRoleSupabaseClient();

  const { data: tenant, error: tenantError } = await supabase
    .from("tenants")
    .select("id, slug, status, tenant_type, deleted_at, metadata")
    .eq("slug", tenantSlug)
    .maybeSingle();

  // Aligned with start_assessment_session/redeem_assessment_access_code's
  // own tenant-status gate (code review fix - this previously only
  // blocked "suspended", looser than the RPCs' "not in ('setup','active')",
  // so this page could render for a tenant state the RPCs would then
  // reject on entry).
  if (
    tenantError ||
    !tenant ||
    tenant.tenant_type !== "school" ||
    tenant.deleted_at ||
    !["setup", "active"].includes(tenant.status)
  ) {
    return null;
  }

  const moduleActive = await checkTenantModuleActive(
    supabase,
    tenant.id,
    "examinations",
  );

  if (!moduleActive) {
    return null;
  }

  const { logoPath, primaryColor, fontFamily } = toBranding(tenant.metadata);
  let logoUrl: string | null = null;
  if (logoPath) {
    const { data: signed } = await supabase.storage
      .from("school-branding")
      .createSignedUrl(logoPath, LOGO_SIGNED_URL_TTL_SECONDS);
    logoUrl = signed?.signedUrl ?? null;
  }

  return {
    id: tenant.id,
    slug: tenant.slug,
    branding: { logoUrl, primaryColor, fontFamily },
  };
}

export type PublicAssessmentEntry = {
  tenantId: string;
  tenantSlug: string;
  assessmentId: string;
  title: string;
  durationMinutes: number;
  branding: PublicExaminationsBranding;
};

export async function resolvePublicAssessmentEntry(
  tenantSlug: string,
  assessmentId: string,
): Promise<PublicAssessmentEntry | null> {
  const tenant = await resolvePublicExaminationsTenant(tenantSlug);
  if (!tenant) {
    return null;
  }

  const supabase = createServiceRoleSupabaseClient();
  const { data: assessment, error: assessmentError } = await supabase
    .from("assessments")
    .select("id, tenant_id, title, duration_minutes, status")
    .eq("id", assessmentId)
    .eq("tenant_id", tenant.id)
    .maybeSingle();

  if (
    assessmentError ||
    !assessment ||
    !["scheduled", "active"].includes(assessment.status)
  ) {
    return null;
  }

  return {
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    assessmentId: assessment.id,
    title: assessment.title,
    durationMinutes: assessment.duration_minutes,
    branding: tenant.branding,
  };
}

export type PublicOpenAssessmentSummary = {
  id: string;
  title: string;
  durationMinutes: number;
  scheduledOpensAt: string;
  scheduledClosesAt: string;
};

export type PublicExamLanding = {
  tenantId: string;
  tenantSlug: string;
  openAssessments: PublicOpenAssessmentSummary[];
  branding: PublicExaminationsBranding;
  // Drives the Student/Prospect tab switcher on the landing page - only
  // shown when the school also has Admissions active. Examinations being
  // active is already guaranteed just by reaching this function.
  admissionsModuleActive: boolean;
};

// 000074 - the tenant-level landing page's orientation list. Purely
// informational (title/duration/window only, no student data) and purely
// tenant-wide, unfiltered by class/level - it exists so a visitor can see
// "yes, exams are open today" before identifying themselves, not to gate
// or drive the actual access-code redemption (which derives its own
// assessment from the code, independent of this list).
export async function resolvePublicExamLanding(
  tenantSlug: string,
): Promise<PublicExamLanding | null> {
  const tenant = await resolvePublicExaminationsTenant(tenantSlug);
  if (!tenant) {
    return null;
  }

  const supabase = createServiceRoleSupabaseClient();
  const nowIso = new Date().toISOString();
  const [{ data }, admissionsModuleActive] = await Promise.all([
    supabase
      .from("assessments")
      .select(
        "id, title, duration_minutes, scheduled_opens_at, scheduled_closes_at",
      )
      .eq("tenant_id", tenant.id)
      .in("status", ["scheduled", "active"])
      .lte("scheduled_opens_at", nowIso)
      .gte("scheduled_closes_at", nowIso)
      .order("scheduled_closes_at", { ascending: true }),
    checkTenantModuleActive(supabase, tenant.id, "admissions"),
  ]);

  return {
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    openAssessments: (data ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      durationMinutes: row.duration_minutes,
      scheduledOpensAt: row.scheduled_opens_at as string,
      scheduledClosesAt: row.scheduled_closes_at as string,
    })),
    branding: tenant.branding,
    admissionsModuleActive,
  };
}
