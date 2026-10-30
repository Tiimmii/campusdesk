"use server";

import { z } from "zod";

import { requirePermission } from "@/lib/authorization/permissions";
import { fail, ok, type ActionResult } from "@/lib/errors/action-result";
import {
  buildProspectImportTemplate,
  buildStaffImportTemplate,
  buildStudentImportTemplate,
} from "@/features/records/bulk-import-template";
import {
  getStudentAccountRequirement,
  listActiveAcademicLevelOptions,
  listActiveDepartmentOptions,
} from "@/features/records/queries";
import { authorizeMembershipAssignment } from "@/features/records/staff-actions";
import { listAssignableRoleTemplates } from "@/features/records/staff-queries";
import { STAFF_BULK_IMPORT_MAX_ROWS } from "@/lib/inngest/functions/staff-bulk-import";
import { STUDENT_BULK_IMPORT_MAX_ROWS } from "@/lib/inngest/functions/student-bulk-import";
import { PROSPECT_BULK_IMPORT_MAX_ROWS } from "@/lib/inngest/functions/prospect-bulk-import";

const downloadTemplateSchema = z.object({
  tenantId: z.uuid("Choose a valid tenant."),
});

export type BulkImportTemplateFile = {
  base64: string;
  fileName: string;
};

// Every mutation/read in this feature area gates through requirePermission +
// an explicit isPlatformActor rejection - mirrored exactly here rather
// than inventing a new authorization shape for a read-only convenience
// feature. No audit event: every other unaudited read-only option query this
// story reuses (listAssignableRoleTemplates, listActive*Options) already
// sets that precedent.
async function authorizeDomainTemplate(
  tenantId: string,
  permissionCode: string,
  forbiddenMessage: string,
) {
  const permission = await requirePermission({
    tenantId,
    permissionCode,
    moduleSlug: "records",
    allowSetupTenant: true,
  });
  if (!permission.ok) {
    return permission;
  }
  if (permission.data.actor.isPlatformActor) {
    return fail("FORBIDDEN", forbiddenMessage);
  }
  return permission;
}

// Staff's bulk-import feature is an invitation mechanism (creates
// memberships + sends invites), not staff-employment-record CRUD - it is
// gated by membership.manage everywhere else in this codebase (see
// StaffBulkImportForm's parent section's canManageMembership,
// authorizeMembershipAssignment in staff-actions.ts), not
// records.staff.manage. Matched here so an actor who can already see the
// "Download template" button never hits a permission mismatch when they
// click it.
export async function downloadStaffImportTemplate(input: {
  tenantId: string;
}): Promise<ActionResult<BulkImportTemplateFile>> {
  const parsed = downloadTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid tenant.");
  }

  const permission = await authorizeMembershipAssignment(parsed.data.tenantId);
  if (!permission.ok) {
    return permission;
  }

  const roleOptions = await listAssignableRoleTemplates();
  const base64 = await buildStaffImportTemplate(
    roleOptions,
    STAFF_BULK_IMPORT_MAX_ROWS,
  );

  return ok({ base64, fileName: "staff-import-template.xlsx" });
}

export async function downloadStudentImportTemplate(input: {
  tenantId: string;
}): Promise<ActionResult<BulkImportTemplateFile>> {
  const parsed = downloadTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid tenant.");
  }

  const permission = await authorizeDomainTemplate(
    parsed.data.tenantId,
    "records.student.manage",
    "School tenant student records require a matching school tenant membership.",
  );
  if (!permission.ok) {
    return permission;
  }

  const [academicLevelOptions, departmentOptions, accountRequirement] =
    await Promise.all([
      listActiveAcademicLevelOptions(parsed.data.tenantId),
      listActiveDepartmentOptions(parsed.data.tenantId),
      getStudentAccountRequirement(parsed.data.tenantId),
    ]);

  const base64 = await buildStudentImportTemplate(
    { academicLevelOptions, departmentOptions, accountRequirement },
    STUDENT_BULK_IMPORT_MAX_ROWS,
  );

  return ok({ base64, fileName: "student-import-template.xlsx" });
}

export async function downloadProspectImportTemplate(input: {
  tenantId: string;
}): Promise<ActionResult<BulkImportTemplateFile>> {
  const parsed = downloadTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return fail("VALIDATION_FAILED", "Choose a valid tenant.");
  }

  const permission = await authorizeDomainTemplate(
    parsed.data.tenantId,
    "records.prospect.manage",
    "School tenant prospect records require a matching school tenant membership.",
  );
  if (!permission.ok) {
    return permission;
  }

  // Prospect has no catalog-backed dropdown fields (AC5) - no live queries
  // needed. PROSPECT_BULK_IMPORT_MAX_ROWS is still passed through though,
  // to bound the dateOfBirth date-validation and header/border styling
  // rows. The file is still generated fresh per request rather than served
  // as a static asset, keeping the generation path uniform across all
  // three domains.
  const base64 = await buildProspectImportTemplate(
    PROSPECT_BULK_IMPORT_MAX_ROWS,
  );

  return ok({ base64, fileName: "prospect-import-template.xlsx" });
}
