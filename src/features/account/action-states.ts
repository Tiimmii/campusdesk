import { ok, type ActionResult } from "@/lib/errors/action-result";

export type OwnProfileUpdateResult = {
  displayName: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  avatarPath: string | null;
  platformPrimaryColorHex: string | null;
  platformAccentColorHex: string | null;
  platformHighlightColorHex: string | null;
  platformNotificationColorHex: string | null;
  platformFontFamily: string | null;
};

export type OwnProfileUpdateState = ActionResult<OwnProfileUpdateResult>;

export const initialOwnProfileUpdateState: OwnProfileUpdateState = ok({
  displayName: null,
  firstName: null,
  lastName: null,
  phone: null,
  avatarPath: null,
  platformPrimaryColorHex: null,
  platformAccentColorHex: null,
  platformHighlightColorHex: null,
  platformNotificationColorHex: null,
  platformFontFamily: null,
});
