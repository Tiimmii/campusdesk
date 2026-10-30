import { ok, type ActionResult } from "@/lib/errors/action-result";

export type StaffRecordActionState = ActionResult<{ id: string }>;

export const initialStaffRecordActionState: StaffRecordActionState = ok({
  id: "",
});
