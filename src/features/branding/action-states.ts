import { ok, type ActionResult } from "@/lib/errors/action-result";

export type BrandingUpdateResult = {
  tenantId: string;
  tenantSlug: string;
  logoPath: string;
  accentColor: string;
  primaryColor: string;
  highlightColor: string;
  notificationColor: string;
  fontFamily: string;
  updatedAt: string;
};

export type BrandingUpdateState = ActionResult<BrandingUpdateResult>;

export const initialBrandingUpdateState: BrandingUpdateState = ok({
  tenantId: "",
  tenantSlug: "",
  logoPath: "",
  accentColor: "",
  primaryColor: "",
  highlightColor: "",
  notificationColor: "",
  fontFamily: "",
  updatedAt: "",
});
