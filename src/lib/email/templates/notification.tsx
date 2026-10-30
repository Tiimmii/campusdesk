import { Text } from "@react-email/components";

import { EmailLayout, type EmailBranding } from "@/lib/email/templates/base";

// Story 10.4: one generic notification template shared across every
// category (examination/payment/admissions today, attendance/announcement
// once a later epic wires them) - mirrors s14-3's BroadcastEmail shape
// exactly (wraps EmailLayout, doesn't touch it), since a notification's
// title/body is already short, plain, system-composed text with no
// per-category layout need.
export function NotificationEmail({
  title,
  body,
  actionUrl,
  branding,
}: {
  title: string;
  body: string;
  actionUrl?: string | null;
  branding?: EmailBranding;
}) {
  return (
    <EmailLayout
      branding={branding}
      ctaHref={actionUrl ?? undefined}
      ctaLabel={actionUrl ? "View details" : undefined}
      eyebrow="Notification"
      heading={title}
      previewText={title}
    >
      <Text>{body}</Text>
    </EmailLayout>
  );
}
