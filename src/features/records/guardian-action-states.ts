import { ok, type ActionResult } from "@/lib/errors/action-result";

export type GuardianRecordActionState = ActionResult<{ id: string }>;

export const initialGuardianRecordActionState: GuardianRecordActionState = ok({
  id: "",
});
