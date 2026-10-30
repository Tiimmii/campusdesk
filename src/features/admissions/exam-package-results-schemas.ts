import { z } from "zod";

import { PROSPECT_ELIGIBILITY_STATUS_VALUES } from "@/features/records/prospect-constants";

const tenantFields = {
  tenantId: z.uuid("Choose a valid tenant."),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Choose a valid tenant route."),
};

export const getAdmissionsExamPackageResultsSchema = z
  .object({
    ...tenantFields,
    packageId: z.uuid("Choose a valid exam package."),
  })
  .strict();

// Mirrors bulk_set_prospect_eligibility's own validation (000094) - a
// plain, direct officer click from the results grid, never automatic (the
// migration's own header: "seamless" means easy, not automatic).
// PROSPECT_ELIGIBILITY_STATUS_VALUES is reused from records/
// prospect-constants.ts rather than redefined here, matching
// application-review-actions.ts's bulkDecisionSchema precedent for the
// exact same enum.
export const bulkSetProspectEligibilitySchema = z
  .object({
    ...tenantFields,
    prospectIds: z
      .array(z.uuid("Choose valid prospects."))
      .min(1, "Select at least one prospect."),
    eligibilityStatus: z.enum(PROSPECT_ELIGIBILITY_STATUS_VALUES),
  })
  .strict();
