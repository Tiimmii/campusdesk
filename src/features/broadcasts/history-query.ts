// Shared between the server-rendered initial load (page.tsx) and the
// client-side refetch used for pagination (use-broadcast-history.ts).
// Deliberately has no "server-only" guard - it must be importable from a
// "use client" file. Matches broadcast-credits/queries.ts's own
// fetchBroadcastCreditLedger pattern exactly.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type BroadcastHistoryParams = {
  page: number;
  pageSize: number;
};

export type BroadcastHistoryEntry = {
  id: string;
  subject: string;
  audienceLabel: string;
  recipientCount: number;
  creditsSpent: number;
  status: string;
  sentByDisplayName: string | null;
  createdAt: string;
};

export type BroadcastHistoryResult = {
  rows: BroadcastHistoryEntry[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

function paginationRange(params: BroadcastHistoryParams) {
  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  return { from, to };
}

type BroadcastRawRow = {
  id: string;
  subject: string;
  audience_label: string;
  recipient_count: number;
  credits_spent: number;
  status: string;
  created_at: string;
  user_profiles: { display_name: string | null } | null;
};

function mapBroadcastRow(row: BroadcastRawRow): BroadcastHistoryEntry {
  return {
    id: row.id,
    subject: row.subject,
    audienceLabel: row.audience_label,
    recipientCount: row.recipient_count,
    creditsSpent: row.credits_spent,
    status: row.status,
    sentByDisplayName: row.user_profiles?.display_name ?? null,
    createdAt: row.created_at,
  };
}

// AC3: "who sent it, to which audience, when, and how many credits it
// cost" - every column here maps directly to one of those.
export async function fetchBroadcastHistory(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: BroadcastHistoryParams,
): Promise<BroadcastHistoryResult> {
  const { from, to } = paginationRange(params);

  const { data, count, error } = await supabase
    .from("broadcasts")
    .select(
      "id, subject, audience_label, recipient_count, credits_spent, status, created_at, user_profiles ( display_name )",
      { count: "exact" },
    )
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .range(from, to);

  if (error) {
    throw new Error("BROADCAST_HISTORY_LIST_FAILED");
  }

  const rows = ((data ?? []) as unknown as BroadcastRawRow[]).map(
    mapBroadcastRow,
  );
  const totalCount = count ?? 0;

  return {
    rows,
    totalCount,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / params.pageSize)),
  };
}
