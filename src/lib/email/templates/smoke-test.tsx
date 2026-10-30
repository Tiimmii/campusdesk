import { Text } from "@react-email/components";

import {
  EmailLayout,
  getPlatformEmailBranding,
  type EmailBranding,
} from "@/lib/email/templates/base";
import { getCanonicalAppUrl } from "@/lib/auth/app-url";

// Internal-only template for src/lib/inngest/functions/internal-smoke-test.ts
// - not a product-facing email. Do not reference this from a Server Action.
export type SmokeTestBrandingMode = "tenant" | "default" | "platform";

// Story 10.1: no real product email flow exists yet to verify the branding
// redesign against, so this internal smoke test is deliberately extended to
// exercise all three branding states manually. "tenant" uses illustrative
// example values (not a real tenant lookup - this file has no tenant
// context and must stay internal-only per its own existing convention).
function resolveSmokeTestBranding(
  mode: SmokeTestBrandingMode,
): EmailBranding | undefined {
  switch (mode) {
    case "platform":
      // Code review: getPlatformEmailBranding() intentionally throws if
      // APP_URL/NEXT_PUBLIC_APP_URL is unconfigured (see its own comment
      // in base.tsx) - deferred to call time so only an actual
      // Platform-branded send is affected, but nothing was catching that
      // deferred throw. A misconfigured env would otherwise fail the
      // entire send instead of degrading gracefully.
      try {
        return getPlatformEmailBranding();
      } catch (error) {
        console.error(
          "getPlatformEmailBranding() failed, degrading to default branding:",
          error,
        );
        return undefined;
      }
    case "tenant":
      // Illustrative only - reuses the repo's own campusdesk-logo.png as a stand-in
      // logo (not the real tenant-branding read path, which this
      // internal-only file has no tenant context to call) purely so the
      // <Img> rendering branch is visually exercised with an accent color
      // distinct from both Platform's and the generic default, during manual
      // verification.
      return {
        displayName: "Example Academy",
        logoUrl: `${getCanonicalAppUrl()}/img/campusdesk-logo.png`,
        accentColor: "#B45309",
      };
    case "default":
      return undefined;
    default:
      // Code review: brandingMode arrives from an Inngest event payload
      // that is only compile-time-typed, not runtime-validated (see
      // internal-smoke-test.ts's `as InngestEventEnvelope<...>` cast) - an
      // unrecognized value crossing the event bus must not silently fall
      // through as if nothing were wrong.
      console.error(
        `Unexpected SmokeTestBrandingMode: ${String(mode)} - falling back to default branding`,
      );
      return undefined;
  }
}

export function SmokeTestEmail({
  triggeredAt,
  brandingMode = "default",
}: {
  triggeredAt: string;
  brandingMode?: SmokeTestBrandingMode;
}) {
  return (
    <EmailLayout
      branding={resolveSmokeTestBranding(brandingMode)}
      ctaHref="https://github.com/example/campusdesk"
      ctaLabel="View pipeline status"
      eyebrow="Internal check"
      heading="Email pipeline smoke test"
      previewText="Inngest -> email dispatch pipeline check"
    >
      <Text>
        This is an internal smoke-test email confirming the Inngest -&gt;
        Resend/Nodemailer dispatch pipeline is wired up correctly.
      </Text>
      <Text>Triggered at: {triggeredAt}</Text>
      <Text>Branding mode: {brandingMode}</Text>
    </EmailLayout>
  );
}
