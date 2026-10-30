import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Preview,
  Row,
  Section,
  Text,
} from "@react-email/components";

import { getCanonicalAppUrl } from "@/lib/auth/app-url";

// Shared layout every email template composes. Tenant branding is passed in
// by the caller and read only through the existing tenant branding/theme
// layer (src/features/branding/queries.ts's getCurrentTenantBranding) - this
// component does not fetch or invent its own branding source, matching
// architecture.md's "Tenant branding can decorate emails only through the
// approved branding/theming layer."
//
// Shape mirrors CurrentTenantBranding (logoUrl/accentColor/primaryColor/
// highlightColor/notificationColor/fontFamily) plus displayName, which
// CurrentTenantBranding doesn't carry - callers combine it from the
// tenant's own name/slug. Widened deliberately so a future caller (Story
// 10.3/10.4/10.5) can pass getCurrentTenantBranding()'s result straight
// through without a translation layer. Not every field is rendered by this
// story's layout yet (primaryColor/highlightColor/notificationColor are
// carried for forward compatibility) - only accentColor/logoUrl/displayName
// are used today.
export type EmailBranding = {
  displayName: string;
  logoUrl?: string | null;
  accentColor?: string | null;
  primaryColor?: string | null;
  highlightColor?: string | null;
  notificationColor?: string | null;
  fontFamily?: string | null;
};

const DEFAULT_ACCENT_COLOR = "#0F766E";

// Platform's brand color, not the generic tenant-default teal - measured as
// the actual average pixel color of campusdesk-logo-no-bg.png (a deep indigo/
// violet-blue), not an arbitrary pick. Live feedback: reusing the generic
// default here made Platform's email look like just another unbranded tenant
// instead of the platform's own distinct identity.
const PLATFORM_ACCENT_COLOR = "#1A1185";

// Platform's own fixed platform-level branding - distinct from both a
// tenant's branding AND the generic "no branding configured" default,
// per architecture.md's "Platform's own platform-level email is a separate,
// fixed template - never tenant-branded, regardless of which tenant it
// concerns." A function, not a top-level constant: getCanonicalAppUrl()
// throws if APP_URL/NEXT_PUBLIC_APP_URL is unconfigured in production, and
// evaluating that at module-load time would break every consumer of this
// file (not just Platform callers) if the env var were ever missing. Deferring
// to call time means only an actual Platform-branded send is affected.
//
// campusdesk-logo-no-bg.png (not campusdesk-logo.png) is deliberate - it's the
// transparent variant, safe against whatever background color an email
// client or dark-mode inbox renders behind it.
export function getPlatformEmailBranding(): EmailBranding {
  return {
    displayName: "Platform",
    logoUrl: `${getCanonicalAppUrl()}/img/campusdesk-logo-no-bg.png`,
    accentColor: PLATFORM_ACCENT_COLOR,
  };
}

export function EmailLayout({
  previewText,
  eyebrow,
  heading,
  branding,
  ctaLabel,
  ctaHref,
  children,
}: {
  previewText: string;
  eyebrow: string;
  heading: string;
  branding?: EmailBranding;
  // Optional - not every email needs an action link. When both are
  // present, a CTA button renders; when either is missing, it's skipped
  // rather than rendering a broken/dead button.
  ctaLabel?: string;
  ctaHref?: string;
  children: React.ReactNode;
}) {
  // Code review: `??` only guards null/undefined, not an empty string a
  // caller could legitimately (if accidentally) pass - `||` catches both,
  // since neither a blank name nor a blank/malformed color is ever a
  // correct value to render.
  const accentColor =
    branding?.accentColor && /^#[0-9a-f]{6}$/i.test(branding.accentColor)
      ? branding.accentColor
      : DEFAULT_ACCENT_COLOR;
  const displayName = branding?.displayName || "CampusDesk";
  // Code review: only render a CTA when ctaHref is an absolute https URL -
  // this component is designed for reuse by future tenant-facing callers
  // (Story 10.3/10.4/10.5), so an unvalidated href (javascript:, a bare
  // relative path with nothing to resolve against in an email client, etc.)
  // must never reach the rendered anchor.
  const safeCtaHref =
    ctaHref && /^https:\/\//i.test(ctaHref) ? ctaHref : undefined;
  const showCta = Boolean(ctaLabel && safeCtaHref);
  // Code review: EmailBranding advertises fontFamily but nothing read it -
  // a caller passing it would reasonably assume it changes the rendered
  // font. Wire it through with a safe system-font fallback chain rather
  // than trusting an arbitrary tenant-supplied string as raw CSS.
  const fontFamily = branding?.fontFamily
    ? `${branding.fontFamily}, -apple-system, BlinkMacSystemFont, Segoe UI, Helvetica, Arial, sans-serif`
    : "-apple-system, BlinkMacSystemFont, Segoe UI, Helvetica, Arial, sans-serif";

  return (
    <Html>
      <Head />
      <Preview>{previewText}</Preview>
      <Body style={{ backgroundColor: "#f4f4f5", fontFamily }}>
        {/* Live feedback: moved away from a boxed/framed-card concept
            entirely (that took several rounds of border/margin tweaks that
            never quite landed) toward how real transactional email is
            actually designed - a slim top signal bar for brand presence
            instead of wrapping the whole message in color, a
            letterhead-style logo+name, a scannable eyebrow label, and a
            real call-to-action button (this layout previously had no
            action link at all). */}
        <Container
          style={{
            backgroundColor: "#ffffff",
            border: "1px solid #e4e4e7",
            borderRadius: "14px",
            margin: "40px auto",
            maxWidth: "600px",
            overflow: "hidden",
          }}
        >
          <Section
            style={{
              backgroundColor: accentColor,
              height: "4px",
              lineHeight: "4px",
              fontSize: "1px",
            }}
          >
            &nbsp;
          </Section>

          <Section style={{ padding: "32px 40px 0" }}>
            {/* Code review: dropped the raw div-element color-swatch
                fallback - it violated this component's own "no raw div" React-Email
                constraint, wasn't accessible (a decorative square with no
                label), and didn't match the "text-only" degrade this
                branch is meant to be. No logo simply means no logo
                column - name only, exactly as the "no branding" case
                already reads elsewhere in this layout. */}
            {branding?.logoUrl ? (
              <Row>
                <Column style={{ width: "36px", verticalAlign: "middle" }}>
                  <Img
                    alt={displayName}
                    height="28"
                    src={branding.logoUrl}
                    style={{ display: "block", maxWidth: "28px" }}
                    width="28"
                  />
                </Column>
                <Column
                  style={{ paddingLeft: "10px", verticalAlign: "middle" }}
                >
                  <Text
                    style={{
                      color: "#3f3f46",
                      fontSize: "14px",
                      fontWeight: 600,
                      margin: 0,
                    }}
                  >
                    {displayName}
                  </Text>
                </Column>
              </Row>
            ) : (
              <Text
                style={{
                  color: "#3f3f46",
                  fontSize: "14px",
                  fontWeight: 600,
                  margin: 0,
                }}
              >
                {displayName}
              </Text>
            )}
          </Section>

          <Section style={{ padding: "28px 40px 4px" }}>
            <Text
              style={{
                color: accentColor,
                fontSize: "11px",
                fontWeight: 700,
                letterSpacing: "0.06em",
                margin: "0 0 8px",
                textTransform: "uppercase",
              }}
            >
              {eyebrow}
            </Text>
            <Heading
              as="h1"
              style={{
                color: "#18181b",
                fontSize: "22px",
                // Code review: 650 is a non-standard weight step for HTML
                // email - some clients only honor the conventional
                // 400/700 buckets. 700 is universally safe.
                fontWeight: 700,
                letterSpacing: "-0.01em",
                lineHeight: "28px",
                margin: "0 0 18px",
              }}
            >
              {heading}
            </Heading>
            <Section
              style={{
                color: "#3f3f46",
                fontSize: "14.5px",
                lineHeight: "23px",
              }}
            >
              {children}
            </Section>
          </Section>

          {showCta ? (
            <Section style={{ padding: "8px 40px 36px" }}>
              <Button
                href={safeCtaHref}
                style={{
                  backgroundColor: accentColor,
                  borderRadius: "8px",
                  color: "#ffffff",
                  fontSize: "14px",
                  fontWeight: 600,
                  padding: "12px 22px",
                  textDecoration: "none",
                }}
              >
                {ctaLabel} &rarr;
              </Button>
            </Section>
          ) : null}

          <Hr style={{ borderColor: "#f0f0f1", margin: 0 }} />

          <Section style={{ padding: "20px 40px" }}>
            <Text style={{ color: "#a1a1aa", fontSize: "12px", margin: 0 }}>
              {displayName}
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}
