import { ok, type ActionResult } from "@/lib/errors/action-result";
import type { IssueOrRotateStudentQrTokenActionState } from "@/features/records/id-card-actions";

export type StudentRecordActionState = ActionResult<{ id: string }>;

export const initialStudentRecordActionState: StudentRecordActionState = ok({
  id: "",
});

export const initialRotateStudentQrTokenActionState: IssueOrRotateStudentQrTokenActionState =
  ok({ studentId: "", qrToken: "" });
