import "server-only";

import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";

// The public, unauthenticated, tenant-scoped read path backing the
// admissions exam entry page - mirrors
// src/features/examinations/public-assessment-entry-queries.ts's exact
// pattern (service-role client only, since no RLS policy grants anon/
// authenticated read on `admissions_exams` to a visitor who may not even
// hold a membership yet; one generic "not found" for every unreachable
// reason). Forked rather than reused because entry here requires BOTH
// Admissions and Examinations active (matching
// redeem_admissions_exam_access_code's own module gate in 000092), not
// Examinations alone - and reads admissions_exams, not assessments.

const LOGO_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24;

export type PublicAdmissionsExamBranding = {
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

type PublicAdmissionsExamTenant = {
  id: string;
  slug: string;
  branding: PublicAdmissionsExamBranding;
};

async function resolvePublicAdmissionsExamTenant(
  tenantSlug: string,
): Promise<PublicAdmissionsExamTenant | null> {
  const supabase = createServiceRoleSupabaseClient();

  const { data: tenant, error: tenantError } = await supabase
    .from("tenants")
    .select("id, slug, status, tenant_type, deleted_at, metadata")
    .eq("slug", tenantSlug)
    .maybeSingle();

  // Aligned with redeem_admissions_exam_access_code's own tenant-status
  // gate (not in ('setup', 'active')) - this page must not render for a
  // tenant state the RPC would then reject on entry anyway.
  if (
    tenantError ||
    !tenant ||
    tenant.tenant_type !== "school" ||
    tenant.deleted_at ||
    !["setup", "active"].includes(tenant.status)
  ) {
    return null;
  }

  // Both modules required (unlike the Examinations entry page's single
  // check) - matches redeem_admissions_exam_access_code's own
  // has_active_tenant_module(..., 'admissions') AND (..., 'examinations')
  // gate exactly.
  const [{ data: admissionsActive }, { data: examinationsActive }] =
    await Promise.all([
      supabase.rpc("has_active_tenant_module", {
        target_tenant_id: tenant.id,
        target_module_slug: "admissions",
      }),
      supabase.rpc("has_active_tenant_module", {
        target_tenant_id: tenant.id,
        target_module_slug: "examinations",
      }),
    ]);

  if (!admissionsActive || !examinationsActive) {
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

export type PublicAdmissionsExamEntry = {
  tenantId: string;
  tenantSlug: string;
  admissionsExamId: string;
  title: string;
  durationMinutes: number;
  branding: PublicAdmissionsExamBranding;
};

export async function resolvePublicAdmissionsExamEntry(
  tenantSlug: string,
  admissionsExamId: string,
): Promise<PublicAdmissionsExamEntry | null> {
  const tenant = await resolvePublicAdmissionsExamTenant(tenantSlug);
  if (!tenant) {
    return null;
  }

  const supabase = createServiceRoleSupabaseClient();
  const { data: exam, error: examError } = await supabase
    .from("admissions_exams")
    .select("id, tenant_id, title, duration_minutes, status")
    .eq("id", admissionsExamId)
    .eq("tenant_id", tenant.id)
    .maybeSingle();

  if (examError || !exam || !["scheduled", "active"].includes(exam.status)) {
    return null;
  }

  return {
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    admissionsExamId: exam.id,
    title: exam.title,
    durationMinutes: exam.duration_minutes,
    branding: tenant.branding,
  };
}
