// Client-fetch queries for the notification bell - matches this app's
// established admin-table/client-fetch convention (e.g. use-broadcast-
// credit-ledger.ts), not a server round-trip, since the bell needs to
// refresh its unread count/list independent of full-page navigation.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type NotificationRow = {
  id: string;
  category: string;
  title: string;
  body: string;
  actionUrl: string | null;
  readAt: string | null;
  createdAt: string;
};

export type NotificationListResult = {
  rows: NotificationRow[];
  unreadCount: number;
};

const RECENT_NOTIFICATIONS_LIMIT = 20;

type NotificationRawRow = {
  id: string;
  category: string;
  title: string;
  body: string;
  action_url: string | null;
  read_at: string | null;
  created_at: string;
};

function mapNotificationRow(row: NotificationRawRow): NotificationRow {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    body: row.body,
    actionUrl: row.action_url,
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

// RLS already scopes every row to the caller's own recipient_profile_id
// (000139) - no tenant_id filter needed for correctness, but it's included
// anyway to keep this query cheap and to match every other tenant-scoped
// client-fetch query's own shape in this codebase.
export async function fetchRecentNotifications(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<NotificationListResult> {
  const [recent, unread] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, category, title, body, action_url, read_at, created_at")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(RECENT_NOTIFICATIONS_LIMIT),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .is("read_at", null),
  ]);

  if (recent.error || unread.error) {
    throw new Error("NOTIFICATION_LIST_FAILED");
  }

  return {
    rows: ((recent.data ?? []) as unknown as NotificationRawRow[]).map(
      mapNotificationRow,
    ),
    unreadCount: unread.count ?? 0,
  };
}
