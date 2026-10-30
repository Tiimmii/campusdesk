import "server-only";

import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

// This is the first public, unauthenticated, tenant-scoped read path in the
// app - there is no RLS policy anywhere that lets an anonymous session read
// `tenants` or `admissions_requirements` (both are `to authenticated` only),
// so every read here goes through the service-role client, never the
// server/browser client. Every function returns only a public-safe subset -
// never the full `tenants.metadata` blob or anything beyond what an
// anonymous visitor should see.

// Same TTL as the Examinations/Admissions-exam public entry queries'
// identical pattern - regenerated fresh on every page load regardless, the
// TTL just needs to outlive one render.
const LOGO_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24;

export type PublicAdmissionsBranding = {
  logoUrl: string | null;
  accentColor: string | null;
  primaryColor: string | null;
  highlightColor: string | null;
  notificationColor: string | null;
  fontFamily: string | null;
};

export type PublicAdmissionsTenant = {
  id: string;
  slug: string;
  displayName: string;
  branding: PublicAdmissionsBranding;
};

export type PublicAdmissionsRequirement = {
  id: string;
  kind: "field" | "document" | "question";
  fieldKey: "email" | "phone" | "date_of_birth" | null;
  label: string;
  helperText: string | null;
  isRequired: boolean;
  sequence: number;
};

export type PublicAdmissionsPortalResult =
  | {
      ok: true;
      tenant: PublicAdmissionsTenant;
      period: {
        id: string;
        slug: string;
        title: string;
        status: string;
        opensAt: string | null;
        closesAt: string | null;
      };
      requirements: PublicAdmissionsRequirement[];
    }
  | { ok: false };

export type PublicAdmissionPeriodPortalResult =
  | {
      ok: true;
      tenant: PublicAdmissionsTenant;
      period: {
        id: string;
        slug: string;
        title: string;
        status: string;
        opensAt: string | null;
        closesAt: string | null;
      };
      requirements: PublicAdmissionsRequirement[];
    }
  | { ok: false };

type PublicAdmissionPeriodRow = {
  id: string;
  slug: string;
  title: string;
  status: string;
  opens_at: string | null;
  closes_at: string | null;
};

function isPeriodAccepting(period: PublicAdmissionPeriodRow, now = new Date()) {
  if (period.status !== "open") return false;
  const opensAt = period.opens_at ? new Date(period.opens_at) : null;
  const closesAt = period.closes_at ? new Date(period.closes_at) : null;
  if (opensAt && now < opensAt) return false;
  if (closesAt && now > closesAt) return false;
  return true;
}

export async function assertPublicAdmissionPeriodStillAccepting(input: {
  tenantId: string;
  admissionPeriodId: string;
}) {
  try {
    const supabase = createServiceRoleSupabaseClient();
    const { data: period, error } = await supabase
      .from("admission_periods")
      .select("id, slug, title, status, opens_at, closes_at")
      .eq("tenant_id", input.tenantId)
      .eq("id", input.admissionPeriodId)
      .maybeSingle();

    if (error || !period) {
      return false;
    }

    return isPeriodAccepting(period as PublicAdmissionPeriodRow);
  } catch {
    return false;
  }
}

// Bug fix: this previously returned the raw storage logoPath, which was
// never actually rendered by either public portal page or
// PublicAdmissionsForm - and even if it had been, the "school-branding"
// bucket has no anon/public RLS policy (only `authenticated` active tenant
// members can read it directly), so a raw path could never have worked as
// an <img src> here anyway. Resolving a signed URL (matching the
// Examinations/Admissions-exam public entry queries' identical, already-
// working pattern) is what actually lets these two pages show the
// tenant's logo, which they were not doing at all before this fix.
async function resolveBranding(
  supabase: ReturnType<typeof createServiceRoleSupabaseClient>,
  metadata: unknown,
): Promise<PublicAdmissionsBranding> {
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

  const logoPath = stringOrNull(record.logoPath);
  let logoUrl: string | null = null;
  if (logoPath) {
    // Code review fix: isolated in its own try/catch, not left to the
    // caller's broad wrapper. This function runs inside
    // resolvePublicAdmissionsPortal/resolvePublicAdmissionPeriodPortal's own
    // try/catch, which exists to turn an unexpected exception into the same
    // generic { ok: false } as every other failure branch (AC3 - never leak
    // internals). Without this local guard, a transient Storage API
    // exception (not just a returned `error`) here would propagate up and
    // fail the ENTIRE portal page over a logo that simply couldn't be
    // signed - degrading a cosmetic problem into the whole application
    // being unreachable. A signing failure should only ever mean "no logo",
    // matching how every other branding field already degrades to null.
    try {
      const { data: signed, error } = await supabase.storage
        .from("school-branding")
        .createSignedUrl(logoPath, LOGO_SIGNED_URL_TTL_SECONDS);
      if (error) {
        console.error(
          `[public-portal] failed to sign admissions portal logo URL: ${error.message}`,
        );
      }
      logoUrl = signed?.signedUrl ?? null;
    } catch (error) {
      console.error(
        "[public-portal] unexpected error signing admissions portal logo URL",
        error,
      );
      logoUrl = null;
    }
  }

  return {
    logoUrl,
    accentColor: stringOrNull(record.accentColor),
    primaryColor: stringOrNull(record.primaryColor),
    highlightColor: stringOrNull(record.highlightColor),
    notificationColor: stringOrNull(record.notificationColor),
    fontFamily: stringOrNull(record.fontFamily),
  };
}

export async function getPublicAdmissionPeriodRequirements(input: {
  tenantId: string;
  admissionPeriodId: string;
}): Promise<PublicAdmissionsRequirement[] | null> {
  const supabase = createServiceRoleSupabaseClient();
  const { data: requirementRows, error: requirementsError } = await supabase
    .from("admissions_requirements")
    .select(
      "id, kind, field_key, label, helper_text, is_required, sequence, admission_period_id",
    )
    .eq("tenant_id", input.tenantId)
    .eq("admission_period_id", input.admissionPeriodId)
    .eq("status", "active")
    .order("sequence", { ascending: true });

  if (requirementsError) {
    return null;
  }

  return (requirementRows ?? []).map((row) => ({
    id: row.id,
    kind: row.kind,
    fieldKey: row.field_key,
    label: row.label,
    helperText: row.helper_text,
    isRequired: row.is_required,
    sequence: row.sequence,
  }));
}

// Deliberately returns one generic "not available" result for every reason
// the portal might be unreachable (tenant not found, deleted, not active,
// or the admissions module not active for this tenant) - AC3 requires that
// invalid/suspicious requests never expose tenant internals, and "which of
// these four reasons applies" is exactly the kind of internal detail an
// anonymous visitor must never be able to distinguish.
export async function resolvePublicAdmissionsPortal(
  tenantSlug: string,
): Promise<PublicAdmissionsPortalResult> {
  // Wrapped end-to-end: an unexpected exception here (network blip, DB
  // unavailable) must still resolve to the same generic { ok: false } as
  // every other failure branch below - AC3 requires public responses never
  // leak internals, and an uncaught throw would otherwise surface Next.js's
  // default error page/response instead.
  try {
    const supabase = createServiceRoleSupabaseClient();

    const { data: tenant, error: tenantError } = await supabase
      .from("tenants")
      .select(
        "id, slug, display_name, status, tenant_type, metadata, deleted_at",
      )
      .eq("slug", tenantSlug)
      .eq("tenant_type", "school")
      .is("deleted_at", null)
      .maybeSingle();

    if (tenantError || !tenant || tenant.status !== "active") {
      return { ok: false };
    }

    const { data: moduleActive, error: moduleError } = await supabase.rpc(
      "has_active_tenant_module",
      { target_tenant_id: tenant.id, target_module_slug: "admissions" },
    );

    if (moduleError || !moduleActive) {
      return { ok: false };
    }

    const { data: periods, error: periodsError } = await supabase
      .from("admission_periods")
      .select("id, slug, title, status, opens_at, closes_at")
      .eq("tenant_id", tenant.id)
      .eq("status", "open")
      .order("created_at", { ascending: true });

    if (periodsError) {
      return { ok: false };
    }

    const period =
      ((periods ?? []) as PublicAdmissionPeriodRow[]).find(
        (candidate) =>
          candidate.slug === "current-admissions" &&
          isPeriodAccepting(candidate),
      ) ??
      ((periods ?? []) as PublicAdmissionPeriodRow[]).find((candidate) =>
        isPeriodAccepting(candidate),
      );

    if (!period) {
      return { ok: false };
    }

    const requirements = await getPublicAdmissionPeriodRequirements({
      tenantId: tenant.id,
      admissionPeriodId: period.id,
    });

    if (!requirements) {
      return { ok: false };
    }

    return {
      ok: true,
      tenant: {
        id: tenant.id,
        slug: tenant.slug,
        displayName: tenant.display_name,
        branding: await resolveBranding(supabase, tenant.metadata),
      },
      period: {
        id: period.id,
        slug: period.slug,
        title: period.title,
        status: period.status,
        opensAt: period.opens_at,
        closesAt: period.closes_at,
      },
      requirements,
    };
  } catch {
    return { ok: false };
  }
}

export async function resolvePublicAdmissionPeriodPortal(input: {
  tenantSlug: string;
  periodSlug: string;
}): Promise<PublicAdmissionPeriodPortalResult> {
  try {
    const supabase = createServiceRoleSupabaseClient();

    const { data: tenant, error: tenantError } = await supabase
      .from("tenants")
      .select(
        "id, slug, display_name, status, tenant_type, metadata, deleted_at",
      )
      .eq("slug", input.tenantSlug)
      .eq("tenant_type", "school")
      .is("deleted_at", null)
      .maybeSingle();

    if (tenantError || !tenant || tenant.status !== "active") {
      return { ok: false };
    }

    const { data: moduleActive, error: moduleError } = await supabase.rpc(
      "has_active_tenant_module",
      { target_tenant_id: tenant.id, target_module_slug: "admissions" },
    );

    if (moduleError || !moduleActive) {
      return { ok: false };
    }

    const { data: period, error: periodError } = await supabase
      .from("admission_periods")
      .select("id, slug, title, status, opens_at, closes_at")
      .eq("tenant_id", tenant.id)
      .eq("slug", input.periodSlug)
      .maybeSingle();

    if (
      periodError ||
      !period ||
      !isPeriodAccepting(period as PublicAdmissionPeriodRow)
    ) {
      return { ok: false };
    }

    const requirements = await getPublicAdmissionPeriodRequirements({
      tenantId: tenant.id,
      admissionPeriodId: period.id,
    });

    if (!requirements) {
      return { ok: false };
    }

    return {
      ok: true,
      tenant: {
        id: tenant.id,
        slug: tenant.slug,
        displayName: tenant.display_name,
        branding: await resolveBranding(supabase, tenant.metadata),
      },
      period: {
        id: period.id,
        slug: period.slug,
        title: period.title,
        status: period.status,
        opensAt: period.opens_at,
        closesAt: period.closes_at,
      },
      requirements,
    };
  } catch {
    return { ok: false };
  }
}
