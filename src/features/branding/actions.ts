"use server";

import { revalidatePath } from "next/cache";

import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { BrandingUpdateState } from "@/features/branding/action-states";
import { updateTenantBrandingSchema } from "@/features/branding/schemas";

type BrandingUpdateRpcRow = {
  tenant_id: string;
  tenant_slug: string;
  logo_path: string;
  accent_color: string;
  primary_color: string;
  highlight_color: string;
  notification_color: string;
  font_family: string;
  updated_at: string;
  audit_event_id: string | null;
};

function parseBrandingFormData(formData: FormData) {
  return updateTenantBrandingSchema.safeParse({
    tenantId: formData.get("tenantId"),
    tenantSlug: formData.get("tenantSlug"),
    logoPath: formData.get("logoPath") ?? "",
    accentColor: formData.get("accentColor") ?? "",
    primaryColor: formData.get("primaryColor") ?? "",
    highlightColor: formData.get("highlightColor") ?? "",
    notificationColor: formData.get("notificationColor") ?? "",
    fontFamily: formData.get("fontFamily") ?? undefined,
    confirmation: formData.get("confirmation"),
  });
}

function mapBrandingUpdateError(message: string): ActionResult<never> {
  if (message.includes("TENANT_BRANDING_TENANT_NOT_FOUND")) {
    return fail("VALIDATION_FAILED", "Choose a valid school workspace.", {
      fieldErrors: {
        tenantId: ["Choose a valid school workspace."],
        tenantSlug: ["Choose a valid school route."],
      },
    });
  }

  if (
    message.includes("TENANT_BRANDING_FORBIDDEN") ||
    message.includes("TENANT_BRANDING_PROFILE_REQUIRED")
  ) {
    return fail(
      "FORBIDDEN",
      "Only a School Administrator or ICT Administrator for this school can configure branding.",
    );
  }

  if (
    message.includes("TENANT_BRANDING_TENANT_SUSPENDED") ||
    message.includes("TENANT_BRANDING_TENANT_NOT_ACTIVE")
  ) {
    return fail(
      "TENANT_NOT_ACTIVE",
      "This school cannot be edited while its workspace is unavailable.",
    );
  }

  if (message.includes("TENANT_BRANDING_INVALID_ACCENT_COLOR")) {
    return fail("VALIDATION_FAILED", "Check the branding fields.", {
      fieldErrors: {
        accentColor: ["Enter a valid hex color in #RRGGBB format."],
      },
    });
  }

  if (message.includes("TENANT_BRANDING_INVALID_PRIMARY_COLOR")) {
    return fail("VALIDATION_FAILED", "Check the branding fields.", {
      fieldErrors: {
        primaryColor: ["Enter a valid hex color in #RRGGBB format."],
      },
    });
  }

  if (message.includes("TENANT_BRANDING_INVALID_HIGHLIGHT_COLOR")) {
    return fail("VALIDATION_FAILED", "Check the branding fields.", {
      fieldErrors: {
        highlightColor: ["Enter a valid hex color in #RRGGBB format."],
      },
    });
  }

  if (message.includes("TENANT_BRANDING_INVALID_NOTIFICATION_COLOR")) {
    return fail("VALIDATION_FAILED", "Check the branding fields.", {
      fieldErrors: {
        notificationColor: ["Enter a valid hex color in #RRGGBB format."],
      },
    });
  }

  if (message.includes("TENANT_BRANDING_INVALID_FONT_FAMILY")) {
    return fail("VALIDATION_FAILED", "Check the branding fields.", {
      fieldErrors: { fontFamily: ["Choose a font from the supported list."] },
    });
  }

  if (message.includes("TENANT_BRANDING_INVALID_LOGO_PATH")) {
    return fail("VALIDATION_FAILED", "Check the branding fields.", {
      fieldErrors: {
        logoPath: ["Logo path must reference a valid storage object."],
      },
    });
  }

  if (message.includes("TENANT_BRANDING_AUDIT_MODULE_NOT_FOUND")) {
    return fail(
      "AUDIT_WRITE_FAILED",
      "Branding was not saved because the audit module could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "School branding could not be saved.");
}

async function persistBrandingUpdate(input: {
  tenantId: string;
  tenantSlug: string;
  logoPath: string;
  accentColor: string;
  primaryColor: string;
  highlightColor: string;
  notificationColor: string;
  fontFamily: string;
}) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("update_tenant_branding", {
    p_tenant_id: input.tenantId,
    p_tenant_slug: input.tenantSlug,
    p_logo_path: input.logoPath,
    p_accent_color: input.accentColor,
    p_primary_color: input.primaryColor,
    p_highlight_color: input.highlightColor,
    p_notification_color: input.notificationColor,
    p_font_family: input.fontFamily,
  });

  if (error) {
    return mapBrandingUpdateError(error.message);
  }

  const row = Array.isArray(data)
    ? (data[0] as BrandingUpdateRpcRow | undefined)
    : (data as BrandingUpdateRpcRow | null);

  return row
    ? ok(row)
    : fail("INTERNAL_ERROR", "School branding could not be saved.");
}

export async function updateTenantBranding(
  _previousState: BrandingUpdateState,
  formData: FormData,
): Promise<BrandingUpdateState> {
  const parsed = parseBrandingFormData(formData);

  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Check the branding fields.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  }

  const permission = await requirePermission({
    tenantId: parsed.data.tenantId,
    permissionCode: "tenant_branding.manage",
    allowSetupTenant: true,
  });

  if (!permission.ok) {
    return permission;
  }

  if (permission.data.actor.isPlatformActor) {
    return fail(
      "FORBIDDEN",
      "School settings require a matching school membership.",
    );
  }

  const persisted = await persistBrandingUpdate({
    tenantId: parsed.data.tenantId,
    tenantSlug: parsed.data.tenantSlug,
    logoPath: parsed.data.logoPath ?? "",
    accentColor: parsed.data.accentColor,
    primaryColor: parsed.data.primaryColor,
    highlightColor: parsed.data.highlightColor,
    notificationColor: parsed.data.notificationColor,
    fontFamily: parsed.data.fontFamily ?? "Inter",
  });

  if (!persisted.ok) {
    return persisted;
  }

  revalidatePath(`/${persisted.data.tenant_slug}/branding`);
  revalidatePath(`/${persisted.data.tenant_slug}`);

  return ok(
    {
      tenantId: persisted.data.tenant_id,
      tenantSlug: persisted.data.tenant_slug,
      logoPath: persisted.data.logo_path,
      accentColor: persisted.data.accent_color,
      primaryColor: persisted.data.primary_color,
      highlightColor: persisted.data.highlight_color,
      notificationColor: persisted.data.notification_color,
      fontFamily: persisted.data.font_family,
      updatedAt: persisted.data.updated_at,
    },
    "Branding saved.",
  );
}
