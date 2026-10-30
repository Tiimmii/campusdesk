import { ok, type ActionResult } from "@/lib/errors/action-result";
import type { AssessmentActionState } from "@/features/admissions/assessment-actions";
import type { ConversionActionState } from "@/features/admissions/conversion-action";
import type { AdmissionPeriodActionState } from "@/features/admissions/period-actions";
import type { AdmissionsExamActionState } from "@/features/admissions/exam-action-helpers";

export type AdmissionsRequirementActionState = ActionResult<{ id: string }>;

export const initialAdmissionsRequirementActionState: AdmissionsRequirementActionState =
  ok({ id: "" });

export const initialAdmissionPeriodActionState: AdmissionPeriodActionState = ok(
  {
    id: "",
  },
);

export const initialAssessmentActionState: AssessmentActionState = ok({
  id: "",
});

export const initialConversionActionState: ConversionActionState = ok({
  conversionId: "",
  studentId: "",
  prospectId: "",
  alreadyConverted: false,
});

export const initialAdmissionsExamActionState: AdmissionsExamActionState = ok({
  id: "",
});
