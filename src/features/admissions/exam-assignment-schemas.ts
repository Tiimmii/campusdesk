import { z } from "zod";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

export const listAdmissionsExamCandidateProspectsSchema = z
  .object({
    ...tenantFields,
  })
  .strict();

// prospectIds is the explicit, officer-driven selection - mirrors
// generateAssessmentAccessCodesSchema's studentIds field exactly.
// list_admissions_exam_candidate_prospects has no p_search param (000093),
// so there is no search field here either - filtering is entirely the
// assign dialog's own client-side job.
export const assignAdmissionsExamPackageSchema = z
  .object({
    ...tenantFields,
    packageId: z.uuid("Choose a valid exam package."),
    prospectIds: z.array(z.uuid()).min(1, "Select at least one prospect."),
  })
  .strict();
