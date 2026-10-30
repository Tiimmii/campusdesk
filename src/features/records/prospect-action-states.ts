import { ok, type ActionResult } from "@/lib/errors/action-result";

export type ProspectRecordActionState = ActionResult<{ id: string }>;

export const initialProspectRecordActionState: ProspectRecordActionState = ok({
  id: "",
});
