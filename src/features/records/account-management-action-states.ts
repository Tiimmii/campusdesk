import { ok, type ActionResult } from "@/lib/errors/action-result";

export type AccountManagementActionState = ActionResult<{ id: string }>;

export const initialAccountManagementActionState: AccountManagementActionState =
  ok({ id: "" });

// Distinct from AccountManagementActionState - the password itself must
// round-trip back to the dialog once, to be shown on screen (never
// persisted anywhere in AMS - it only ever lives in this response and
// whatever the admin does with it after).
export type ResetAccountPasswordActionState = ActionResult<{
  id: string;
  password: string;
}>;

export const initialResetAccountPasswordActionState: ResetAccountPasswordActionState =
  ok({ id: "", password: "" });
