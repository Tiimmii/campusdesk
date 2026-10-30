import "server-only";

import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import type { ProvisionApprovedAccessRequestInput } from "@/features/access-requests/schemas";

type ProvisioningActor = {
  profileId: string;
};

export type ProvisionedTenantResult = {
  requestId: string;
  tenantId: string;
  tenantSlug: string;
  tenantStatus: string;
  selectedModules: string[];
  initialAdminProfileId: string;
  initialAdminMembershipId: string;
  invitationStatus: string;
  provisionedAt: string;
  previousAccessRequestStatus: string;
  previousAccessRequestTenantId: string | null;
};

type ProvisioningRpcRow = {
  request_id: string;
  tenant_id: string;
  tenant_slug: string;
  tenant_status: string;
  selected_modules: string[];
  initial_admin_profile_id: string;
  initial_admin_membership_id: string;
  invitation_status: string;
  provisioned_at: string;
  previous_access_request_status: string;
  previous_access_request_tenant_id: string | null;
};

function mapProvisioningError(message: string): ActionResult<never> {
  if (message.includes("ACCESS_REQUEST_NOT_FOUND")) {
    return fail("NOT_FOUND", "Approved access request could not be found.");
  }

  if (message.includes("ACCESS_REQUEST_ALREADY_PROVISIONED")) {
    return fail(
      "CONFLICT",
      "This access request has already been provisioned.",
    );
  }

  if (message.includes("ACCESS_REQUEST_NOT_APPROVED")) {
    return fail(
      "CONFLICT",
      "Only approved access requests can be provisioned.",
    );
  }

  if (message.includes("TENANT_SLUG_CONFLICT")) {
    return fail("CONFLICT", "A school with this slug already exists.", {
      fieldErrors: {
        tenantSlug: ["A school with this slug already exists."],
      },
    });
  }

  if (message.includes("MODULE_NOT_REQUESTED")) {
    return fail(
      "VALIDATION_FAILED",
      "Selected modules must match the approved request.",
      {
        fieldErrors: {
          moduleSlugs: [
            "Choose only modules listed on the approved access request.",
          ],
        },
      },
    );
  }

  if (
    message.includes("MODULES_REQUIRED") ||
    message.includes("MODULE_NOT_AVAILABLE")
  ) {
    return fail("VALIDATION_FAILED", "Choose valid modules.", {
      fieldErrors: {
        moduleSlugs: ["Choose valid modules for this school."],
      },
    });
  }

  if (message.includes("SCHOOL_ADMIN_ROLE_TEMPLATE_NOT_FOUND")) {
    return fail(
      "INTERNAL_ERROR",
      "School administrator role template could not be resolved.",
    );
  }

  return fail("INTERNAL_ERROR", "School provisioning could not be completed.");
}

export async function provisionTenantFromApprovedAccessRequest(input: {
  actor: ProvisioningActor;
  data: ProvisionApprovedAccessRequestInput;
}): Promise<ActionResult<ProvisionedTenantResult>> {
  // Provisioning spans tenants, profiles, memberships, tenant_modules, and access_requests.
  // This narrow service-role RPC is called only after the Server Action has validated
  // input and verified Platform platform authority. The SQL function locks the access request
  // row and performs all provisioning writes in one database transaction.
  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase.rpc(
    "provision_school_tenant_from_access_request",
    {
      p_request_id: input.data.requestId,
      p_tenant_display_name: input.data.tenantDisplayName,
      p_tenant_legal_name: input.data.tenantLegalName,
      p_tenant_slug: input.data.tenantSlug,
      p_tenant_status: input.data.tenantStatus,
      p_subscription_status: input.data.subscriptionStatus,
      p_school_type: input.data.schoolType,
      p_country_code: input.data.countryCode,
      p_time_zone: input.data.timeZone,
      p_module_slugs: input.data.moduleSlugs,
      p_branding_accent_color: input.data.brandingAccentColor,
      p_initial_admin_name: input.data.initialAdminName,
      p_initial_admin_email: input.data.initialAdminEmail,
      p_initial_admin_phone: input.data.initialAdminPhone,
      p_actor_profile_id: input.actor.profileId,
    },
  );

  if (error) {
    return mapProvisioningError(error.message);
  }

  const row = Array.isArray(data)
    ? (data[0] as ProvisioningRpcRow | undefined)
    : (data as ProvisioningRpcRow | null);

  if (!row) {
    return fail(
      "INTERNAL_ERROR",
      "School provisioning could not be completed.",
    );
  }

  return ok({
    requestId: row.request_id,
    tenantId: row.tenant_id,
    tenantSlug: row.tenant_slug,
    tenantStatus: row.tenant_status,
    selectedModules: row.selected_modules,
    initialAdminProfileId: row.initial_admin_profile_id,
    initialAdminMembershipId: row.initial_admin_membership_id,
    invitationStatus: row.invitation_status,
    provisionedAt: row.provisioned_at,
    previousAccessRequestStatus: row.previous_access_request_status,
    previousAccessRequestTenantId: row.previous_access_request_tenant_id,
  });
}
