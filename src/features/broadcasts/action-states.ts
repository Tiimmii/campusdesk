import { ok, type ActionResult } from "@/lib/errors/action-result";

export type ComposeBroadcastResult = {
  broadcastId: string;
  status: "queued" | "blocked" | string;
  recipientCount: number;
  creditsSpent: number;
  newBalance: number;
};

export type ComposeBroadcastState = ActionResult<ComposeBroadcastResult>;

export const initialComposeBroadcastState: ComposeBroadcastState = ok({
  broadcastId: "",
  status: "",
  recipientCount: 0,
  creditsSpent: 0,
  newBalance: 0,
});
