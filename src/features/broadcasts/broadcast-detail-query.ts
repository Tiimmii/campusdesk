// Client-fetch, same convention as history-query.ts (no "server-only" guard
// - used from the detail dialog, a client component). Reuses the same
// broadcasts/broadcast_recipients/broadcast_attachments RLS the history list
// already relies on (gated on broadcast_credits.view) - no new permission
// needed to view one broadcast's full detail.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

// A broadcast can have up to 5000 recipients (queue_broadcast's own cap) -
// showing all of them inline in a dialog isn't useful past a page or two,
// so this fetches one page and reports whether more exist rather than
// building a full paginated recipient list inside the dialog.
const RECIPIENT_PREVIEW_LIMIT = 100;

export type BroadcastDetail = {
  id: string;
  subject: string;
  body: string;
  audienceLabel: string;
  recipientCount: number;
  creditsSpent: number;
  status: string;
  sentByDisplayName: string | null;
  createdAt: string;
  attachments: { fileName: string; contentType: string }[];
  recipientStatusCounts: { sent: number; failed: number; pending: number };
  recipients: BroadcastRecipientPreview[];
  recipientsTruncated: boolean;
};

export type BroadcastRecipientPreview = {
  displayName: string | null;
  email: string;
  sendStatus: string;
  sendError: string | null;
};

type BroadcastDetailRawRow = {
  id: string;
  subject: string;
  body: string;
  audience_label: string;
  recipient_count: number;
  credits_spent: number;
  status: string;
  created_at: string;
  user_profiles: { display_name: string | null } | null;
};

export async function fetchBroadcastDetail(
  supabase: SupabaseClientLike,
  broadcastId: string,
): Promise<BroadcastDetail> {
  const [
    broadcastResult,
    attachmentsResult,
    sentResult,
    failedResult,
    pendingResult,
    recipientsResult,
  ] = await Promise.all([
    supabase
      .from("broadcasts")
      .select(
        "id, subject, body, audience_label, recipient_count, credits_spent, status, created_at, user_profiles ( display_name )",
      )
      .eq("id", broadcastId)
      .single(),
    supabase
      .from("broadcast_attachments")
      .select("file_name, content_type")
      .eq("broadcast_id", broadcastId)
      .order("created_at"),
    supabase
      .from("broadcast_recipients")
      .select("id", { count: "exact", head: true })
      .eq("broadcast_id", broadcastId)
      .eq("send_status", "sent"),
    supabase
      .from("broadcast_recipients")
      .select("id", { count: "exact", head: true })
      .eq("broadcast_id", broadcastId)
      .eq("send_status", "failed"),
    supabase
      .from("broadcast_recipients")
      .select("id", { count: "exact", head: true })
      .eq("broadcast_id", broadcastId)
      .eq("send_status", "pending"),
    supabase
      .from("broadcast_recipients")
      .select("display_name, email, send_status, send_error")
      .eq("broadcast_id", broadcastId)
      .order("display_name")
      .limit(RECIPIENT_PREVIEW_LIMIT + 1),
  ]);

  if (broadcastResult.error || !broadcastResult.data) {
    throw new Error("BROADCAST_DETAIL_LOAD_FAILED");
  }

  const row = broadcastResult.data as unknown as BroadcastDetailRawRow;
  const recipientRows = recipientsResult.data ?? [];
  const recipientsTruncated = recipientRows.length > RECIPIENT_PREVIEW_LIMIT;
  const recipients = recipientRows
    .slice(0, RECIPIENT_PREVIEW_LIMIT)
    .map((recipient) => ({
      displayName: recipient.display_name,
      email: recipient.email,
      sendStatus: recipient.send_status,
      sendError: recipient.send_error,
    }));

  return {
    id: row.id,
    subject: row.subject,
    body: row.body,
    audienceLabel: row.audience_label,
    recipientCount: row.recipient_count,
    creditsSpent: row.credits_spent,
    status: row.status,
    sentByDisplayName: row.user_profiles?.display_name ?? null,
    createdAt: row.created_at,
    attachments: (attachmentsResult.data ?? []).map((attachment) => ({
      fileName: attachment.file_name,
      contentType: attachment.content_type,
    })),
    recipientStatusCounts: {
      sent: sentResult.count ?? 0,
      failed: failedResult.count ?? 0,
      pending: pendingResult.count ?? 0,
    },
    recipients,
    recipientsTruncated,
  };
}
