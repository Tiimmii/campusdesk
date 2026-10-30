import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// Story 10.4 (Epic 10, Notification Engine core delivery): unlike s14-3's
// broadcast.send, this story deliberately introduces NO new permission code
// (see this story's own Context Dev Notes) - the real gate is the SQL-side
// create_notification's own module-derivation-from-category, already
// covered by pgTAP (supabase/tests/notification_engine.sql). This suite
// covers the TS-layer wiring instead: every real trigger actually calls the
// notification-email trigger with the right category, the admissions-
// decision hook is a documented no-op (not silently missing), the Inngest
// job is registered, and the notification bell stays TenantShell-only.

const publicationActions = read(
  "src/features/examinations/assessment-publication-actions.ts",
);
const paymentActions = read("src/features/finance/payment-actions.ts");
const prospectMigration = read(
  "supabase/migrations/000139_notification_engine.sql",
);
const inngestRoute = read("src/app/api/inngest/route.ts");
const notificationSendJob = read(
  "src/lib/inngest/functions/notification-send.ts",
);
const tenantShell = read("src/components/app-shell/tenant-shell.tsx");
const platformShell = read("src/components/app-shell/platform-shell.tsx");
const shellTopBar = read("src/components/app-shell/shell-top-bar.tsx");
const notificationBell = read(
  "src/features/notifications/components/notification-bell.tsx",
);
const useNotifications = read(
  "src/features/notifications/components/use-notifications.ts",
);
const trigger = read("src/features/notifications/trigger.ts");

assert(
  publicationActions.includes("triggerPendingNotificationEmails") &&
    publicationActions.includes('"examination"'),
  "publishAssessmentResults should trigger notification emails with category 'examination'",
);

assert(
  paymentActions.includes("triggerPendingNotificationEmails") &&
    paymentActions.includes('"payment"'),
  "recordPayment should trigger notification emails with category 'payment'",
);

// AC2's own scope boundary: this story is deliberately a no-op for Prospect
// recipients, not a missing implementation - the hook must exist as a
// documented comment pointing at Story 10.5, and no create_notification
// call should exist inside update_prospect_record for the admissions
// category (there is no recipient_profile_id to notify - a Prospect has no
// user_profiles row at all).
const updateProspectRecordBody = prospectMigration.slice(
  prospectMigration.indexOf(
    "create or replace function public.update_prospect_record",
  ),
);
assert(
  updateProspectRecordBody.includes("Story 10.5") &&
    updateProspectRecordBody.includes("deliberate no-op"),
  "update_prospect_record should document the admissions-decision hook as a deliberate Story 10.5 boundary",
);
assert(
  !/perform public\.create_notification\(\s*p_tenant_id,\s*[^,]*,\s*'admissions'/.test(
    updateProspectRecordBody,
  ),
  "update_prospect_record must not actually call create_notification for the admissions category in this story's scope",
);

assert(
  inngestRoute.includes("processNotificationSend") &&
    inngestRoute.includes(
      'import { processNotificationSend } from "@/lib/inngest/functions/notification-send"',
    ),
  "The Inngest route should register processNotificationSend",
);

assert(
  notificationSendJob.includes("'records-bulk-import-invite-relay'"),
  "The notification-send job should join the existing shared Resend-relay throttle lane",
);

assert(
  trigger.includes("list_pending_notification_ids_for_entity") &&
    trigger.includes("triggerNotificationEmail"),
  "triggerPendingNotificationEmails should look up pending ids then trigger the Inngest email job",
);

// Tenant-only affordance: every notification this story creates is
// tenant-scoped, so Platform platform staff are never a real recipient.
assert(
  tenantShell.includes("NotificationBell") &&
    tenantShell.includes("notificationBellSlot"),
  "TenantShell should render the notification bell into ShellTopBar's slot",
);
assert(
  !platformShell.includes("NotificationBell") &&
    !platformShell.includes("notificationBellSlot"),
  "PlatformShell must not render the notification bell - no notification this story creates is platform-scoped",
);
assert(
  shellTopBar.includes("notificationBellSlot"),
  "ShellTopBar should expose the notificationBellSlot prop",
);

assert(
  notificationBell.includes("markRead") &&
    notificationBell.includes("markAllRead"),
  "NotificationBell should wire both mark-one and mark-all-as-read actions from the shared hook",
);
assert(
  useNotifications.includes("mark_notification_read") &&
    useNotifications.includes("mark_all_notifications_read"),
  "useNotifications should call both RPCs, not reimplement read-state locally",
);

console.log("Notification engine wiring verified.");
