import { ok } from "@/lib/errors/action-result";
import type { ExaminationActionState } from "@/features/examinations/examination-actions";

export const initialExaminationActionState: ExaminationActionState = ok({
  id: "",
});
