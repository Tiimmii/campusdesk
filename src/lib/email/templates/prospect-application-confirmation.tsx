import { Text } from "@react-email/components";

import { EmailLayout, type EmailBranding } from "@/lib/email/templates/base";

// Story 10.5: a short, generic acknowledgment - no admissions-period-
// specific content is required by any AC, and this story's own Dev Notes
// explicitly warn against scope-creeping into a rich per-period template.
// Composed on EmailLayout exactly like BroadcastEmail (s14-3) - not a new
// rendering path.
export function ApplicationReceivedEmail({
  firstName,
  tenantName,
  branding,
}: {
  firstName: string;
  tenantName: string;
  branding?: EmailBranding;
}) {
  return (
    <EmailLayout
      branding={branding}
      eyebrow="Application received"
      heading={`Thanks for applying, ${firstName}!`}
      previewText={`Your application to ${tenantName} has been received.`}
    >
      <Text>Hi {firstName},</Text>
      <Text>
        We&apos;ve received your application to {tenantName}. Our admissions
        team will review it and follow up with next steps.
      </Text>
      <Text>
        There&apos;s nothing else you need to do right now - thanks for your
        patience while we review your application.
      </Text>
    </EmailLayout>
  );
}
