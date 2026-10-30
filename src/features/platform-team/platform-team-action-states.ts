import { ok, type ActionResult } from "@/lib/errors/action-result";

export type PlatformTeamActionState = ActionResult<{ id: string }>;

export const initialPlatformTeamActionState: PlatformTeamActionState = ok({
  id: "",
});
