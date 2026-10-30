"use server";

import { revalidatePath } from "next/cache";
import { convertProspectSchema } from "@/features/admissions/conversion-schema";
import { resolveStudentAccountDecision } from "@/features/records/student-account-policy";
import { deliverStudentInvitation } from "@/features/records/student-invitation-service";
import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  assertProspectPeriodMutable,
  periodMutabilityFailure,
} from "@/features/admissions/period-mutability";
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_MODULE_SLUGS,
  AUDIT_OUTCOMES,
} from "@/lib/audit/events";
import { recordAuditEvent } from "@/lib/audit/record-event";

export type ConversionResult = {
  conversionId: string;
  studentId: string;
  prospectId: string;
  alreadyConverted: boolean;
};
export type ConversionActionState = ActionResult<ConversionResult>;

function rpcFailure(message: string): ConversionActionState {
  if (message.includes("PROSPECT_CONVERSION_NOT_ACCEPTED"))
    return fail("CONFLICT", "Only an accepted application can be converted.");
  if (message.includes("PROSPECT_CONVERSION_MISSING_REQUIRED_DATA")) {
    const labels = message
      .split(":")
      .slice(1)
      .join(":")
      .split("|")
      .filter(Boolean);
    return fail(
      "VALIDATION_FAILED",
      "Complete the required application data before conversion.",
      {
        fieldErrors: {
          confirmation: labels.length
            ? labels
            : ["Required application data is missing."],
        },
      },
    );
  }
  if (message.includes("PROSPECT_CONVERSION_ACCOUNT_EMAIL_REQUIRED"))
    return fail(
      "VALIDATION_FAILED",
      "A valid email is required for the student account.",
      {
        fieldErrors: { accountEmail: ["Enter a valid student account email."] },
      },
    );
  if (message.includes("PROSPECT_CONVERSION_INVALID_PLACEMENT"))
    return fail(
      "VALIDATION_FAILED",
      "Choose an active class/level and department from this school.",
    );
  if (message.includes("PROSPECT_CONVERSION_SCOPE_DENIED"))
    return fail(
      "SCOPE_DENIED",
      "That placement is outside your assigned academic scope.",
    );
  if (message.includes("PROSPECT_CONVERSION_DUPLICATE_ADMISSION_NUMBER"))
    return fail(
      "VALIDATION_FAILED",
      "That admission number is already in use.",
      {
        fieldErrors: {
          admissionNumber: ["That admission number is already in use."],
        },
      },
    );
  if (message.includes("CONFLICT"))
    return fail(
      "CONFLICT",
      "The application changed. Refresh it before converting.",
    );
  if (message.includes("MODULE_DISABLED"))
    return fail(
      "MODULE_DISABLED",
      "Admissions and Records must both be active.",
    );
  if (message.includes("FORBIDDEN") || message.includes("UNAUTHORIZED"))
    return fail("PERMISSION_DENIED", "You cannot convert this application.");
  if (message.includes("NOT_FOUND"))
    return fail("NOT_FOUND", "Application not found.");
  return fail("INTERNAL_ERROR", "The application could not be converted.");
}

export async function convertProspect(
  _previous: ConversionActionState,
  formData: FormData,
): Promise<ConversionActionState> {
  const parsed = convertProspectSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success)
    return fail("VALIDATION_FAILED", "Check the conversion details.", {
      fieldErrors: parsed.error.flatten().fieldErrors,
    });
  const input = parsed.data;
  const permission = await requirePermission({
    tenantId: input.tenantId,
    permissionCode: "admissions.conversion.manage",
    moduleSlug: "admissions",
    allowSetupTenant: true,
  });
  if (!permission.ok) return permission;
  if (!permission.data.activeModuleSlugs.includes("records"))
    return fail(
      "MODULE_DISABLED",
      "Admissions and Records must both be active.",
    );

  const supabase = await createServerSupabaseClient();
  const period = await assertProspectPeriodMutable({
    supabase,
    tenantId: input.tenantId,
    prospectId: input.prospectId,
    allowAcceptedProspectConversion: true,
  });
  if (!period.ok) return periodMutabilityFailure(period.code);
  const [tenantResult, prospectResult] = await Promise.all([
    supabase
      .from("tenants")
      .select("student_account_requirement")
      .eq("id", input.tenantId)
      .single(),
    supabase
      .from("prospects")
      .select("first_name,last_name")
      .eq("tenant_id", input.tenantId)
      .eq("id", input.prospectId)
      .single(),
  ]);
  const tenant = tenantResult.data;
  if (
    tenantResult.error ||
    !tenant ||
    prospectResult.error ||
    !prospectResult.data
  )
    return fail(
      "INTERNAL_ERROR",
      "The student account setting could not be read.",
    );
  const requirement = tenant.student_account_requirement;
  if (
    requirement !== "required" &&
    requirement !== "optional" &&
    requirement !== "disabled"
  )
    return fail("INTERNAL_ERROR", "The student account setting is invalid.");
  const accountDecision = resolveStudentAccountDecision(
    requirement,
    input.requestAccount,
  );
  if (accountDecision.kind === "create" && !input.accountEmail)
    return fail(
      "VALIDATION_FAILED",
      "A valid email is required for the student account.",
      {
        fieldErrors: { accountEmail: ["Enter a valid student account email."] },
      },
    );

  const { data, error } = await supabase.rpc("convert_admissions_prospect", {
    p_tenant_id: input.tenantId,
    p_tenant_slug: input.tenantSlug,
    p_prospect_id: input.prospectId,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_payload: {
      admission_number: input.admissionNumber,
      gender: input.gender,
      academic_level_id: input.academicLevelId,
      department_id: input.departmentId,
      request_account: accountDecision.kind === "create",
      account_email: input.accountEmail,
    },
  });
  if (error) return rpcFailure(error.message);
  const raw = Array.isArray(data) ? data[0] : data;
  if (!raw?.conversion_id || !raw?.student_id)
    return fail(
      "INTERNAL_ERROR",
      "The conversion result could not be confirmed.",
    );
  const result: ConversionResult = {
    conversionId: raw.conversion_id,
    studentId: raw.student_id,
    prospectId: raw.prospect_id,
    alreadyConverted: Boolean(raw.already_converted),
  };

  revalidatePath(`/${input.tenantSlug}/admissions/applications`);
  revalidatePath(`/${input.tenantSlug}/records/students`);
  if (result.alreadyConverted)
    return ok(result, "This application was already converted.");

  if (accountDecision.kind === "create" && input.accountEmail) {
    const invitation = await deliverStudentInvitation({
      actorProfileId: permission.data.actor.profileId,
      data: {
        tenantId: input.tenantId,
        tenantSlug: input.tenantSlug,
        studentId: result.studentId,
        email: input.accountEmail,
        displayName: `${prospectResult.data.first_name} ${prospectResult.data.last_name}`,
      },
    });
    if (invitation.ok) {
      const outcome = invitation.data.outcome;
      const audit = await recordAuditEvent({
        context: permission.data,
        action:
          outcome === "failed"
            ? AUDIT_ACTIONS.MEMBERSHIP_INVITATION_FAILED
            : outcome === "unknown"
              ? AUDIT_ACTIONS.MEMBERSHIP_INVITATION_OUTCOME_UNKNOWN
              : AUDIT_ACTIONS.MEMBERSHIP_INVITATION_SENT,
        entityType: AUDIT_ENTITY_TYPES.MEMBERSHIP,
        entityId: invitation.data.membershipId,
        outcome:
          outcome === "failed"
            ? AUDIT_OUTCOMES.FAILURE
            : outcome === "unknown"
              ? AUDIT_OUTCOMES.PENDING
              : AUDIT_OUTCOMES.SUCCESS,
        moduleSlug: AUDIT_MODULE_SLUGS.PLATFORM,
        previousValues: {
          invitationStatus: invitation.data.previousInvitationStatus,
        },
        newValues: {
          invitationStatus: invitation.data.invitationStatus,
          outcome,
        },
        data: {
          tenantId: input.tenantId,
          studentId: result.studentId,
          conversionId: result.conversionId,
          attemptNumber: invitation.data.attemptNumber,
          deliveryPath: invitation.data.deliveryPath,
        },
        critical: true,
      });
      if (!audit.ok)
        return ok(
          result,
          "Student created, but the account invitation audit could not be recorded. Review Student records before retrying.",
        );
    }
    if (!invitation.ok || invitation.data.outcome === "failed")
      return ok(
        result,
        "Student created, but the account invitation could not be sent. Retry it from Student records.",
      );
    if (invitation.data.outcome === "unknown")
      return ok(
        result,
        "Student created. The account invitation outcome is unknown; refresh before retrying.",
      );
    return ok(result, "Student created and account invitation sent.");
  }

  return ok(result, "Prospect converted to a student record.");
}
