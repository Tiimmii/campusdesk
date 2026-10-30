"use client";

import { useCallback, useEffect, useState } from "react";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchRecentNotifications,
  type NotificationListResult,
} from "@/features/notifications/queries";

const EMPTY_RESULT: NotificationListResult = { rows: [], unreadCount: 0 };

export function useNotifications(tenantId: string) {
  const [result, setResult] = useState<NotificationListResult>(EMPTY_RESULT);
  const [isLoading, setIsLoading] = useState(false);

  const refetch = useCallback(async () => {
    setIsLoading(true);
    try {
      const supabase = createBrowserSupabaseClient();
      const next = await fetchRecentNotifications(supabase, tenantId);
      setResult(next);
    } catch {
      // Matches this app's own established client-fetch hook convention
      // (e.g. use-broadcast-credit-ledger.ts) - a failed refetch is a
      // silent no-op, the bell simply keeps showing its last-known state.
    } finally {
      setIsLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  async function markRead(notificationId: string) {
    // try/catch (code review fix, matches composeBroadcast's own s14-3
    // review fix): a genuine network/transport-level throw from .rpc()
    // (rather than a normal { error } result) would otherwise propagate
    // uncaught out of this handler and out of NotificationBell's onSelect.
    try {
      const supabase = createBrowserSupabaseClient();
      const { error } = await supabase.rpc("mark_notification_read", {
        p_notification_id: notificationId,
      });
      if (!error) {
        setResult((previous) => ({
          unreadCount: Math.max(0, previous.unreadCount - 1),
          rows: previous.rows.map((row) =>
            row.id === notificationId && row.readAt === null
              ? { ...row, readAt: new Date().toISOString() }
              : row,
          ),
        }));
      }
    } catch {
      // Matches refetch's own silent-no-op convention above.
    }
  }

  async function markAllRead() {
    try {
      const supabase = createBrowserSupabaseClient();
      const { error } = await supabase.rpc("mark_all_notifications_read", {
        p_tenant_id: tenantId,
      });
      if (!error) {
        const now = new Date().toISOString();
        setResult((previous) => ({
          unreadCount: 0,
          rows: previous.rows.map((row) =>
            row.readAt === null ? { ...row, readAt: now } : row,
          ),
        }));
      }
    } catch {
      // Matches refetch's own silent-no-op convention above.
    }
  }

  return { result, isLoading, refetch, markRead, markAllRead };
}
