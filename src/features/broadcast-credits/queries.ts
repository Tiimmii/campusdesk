// Shared between the server-rendered initial load (page.tsx) and the
// client-side refetch used for pagination (use-broadcast-credit-ledger.ts).
// Deliberately has no "server-only" guard - it must be importable from a
// "use client" file. Takes an already-constructed Supabase client so the
// caller decides whether that's the server (cookie-based) or browser
// (session-storage-based) client; both carry the same user session/JWT, so
// RLS scopes the result identically either way (see
// broadcast_credit_ledger_select_permitted, 000137) - there is no separate
// authorization check performed here beyond what RLS enforces.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { BroadcastCreditLedgerParams } from "@/features/broadcast-credits/filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type BroadcastCreditLedgerEntry = {
  id: string;
  entryType: "grant" | "spend" | "blocked_attempt" | "adjustment";
  amount: number;
  note: string | null;
  grantedByDisplayName: string | null;
  createdAt: string;
  // Live feedback (2026-08-26): "include details of spent... so I can just
  // view at a glance who received the email" - only populated for a
  // Prospect application confirmation spend/block (Story 10.5), since that
  // is always exactly one recipient (unlike a broadcast spend, which can
  // be thousands - that case already has its own detail surface, the
  // broadcast history dialog).
  prospectConfirmation: {
    prospectName: string;
    recipientEmail: string | null;
    emailStatus: "pending" | "sent" | "failed";
    sendError: string | null;
  } | null;
};

export type BroadcastCreditLedgerResult = {
  balance: number;
  rows: BroadcastCreditLedgerEntry[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

function paginationRange(params: BroadcastCreditLedgerParams) {
  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  return { from, to };
}

type LedgerRawRow = {
  id: string;
  entry_type: "grant" | "spend" | "blocked_attempt" | "adjustment";
  amount: number;
  note: string | null;
  created_at: string;
  user_profiles: { display_name: string | null } | null;
};

type ProspectConfirmationRawRow = {
  ledger_entry_id: string | null;
  email_status: "pending" | "sent" | "failed";
  send_error: string | null;
  prospects: {
    first_name: string;
    last_name: string;
    email: string | null;
    prospect_guardians: Array<{
      is_primary_contact: boolean;
      guardians: { email: string | null } | null;
    }> | null;
  } | null;
};

function resolveRecipientEmail(
  prospect: ProspectConfirmationRawRow["prospects"],
): string | null {
  if (!prospect) return null;
  if (prospect.email) return prospect.email;

  // Mirrors prospect-confirmation-send.ts's own fallback: the primary-
  // contact guardian's email when the prospect has none of their own.
  const links = prospect.prospect_guardians ?? [];
  const primary = links.find((link) => link.is_primary_contact);
  return (primary ?? links[0])?.guardians?.email ?? null;
}

function mapLedgerRow(
  row: LedgerRawRow,
  confirmationsByLedgerEntryId: Map<string, ProspectConfirmationRawRow>,
): BroadcastCreditLedgerEntry {
  const confirmation = confirmationsByLedgerEntryId.get(row.id);

  return {
    id: row.id,
    entryType: row.entry_type,
    amount: row.amount,
    note: row.note,
    grantedByDisplayName: row.user_profiles?.display_name ?? null,
    createdAt: row.created_at,
    prospectConfirmation: confirmation
      ? {
          prospectName: confirmation.prospects
            ? `${confirmation.prospects.first_name} ${confirmation.prospects.last_name}`
            : "Applicant",
          recipientEmail: resolveRecipientEmail(confirmation.prospects),
          emailStatus: confirmation.email_status,
          sendError: confirmation.send_error,
        }
      : null,
  };
}

// Balance is always the live sum of every row for this tenant, not just the
// current page - matches the append-only ledger's own design (see
// grant_broadcast_credits, 000137). Code-review fix: computed via the
// broadcast_credit_ledger_balance() RPC (server-side aggregation) rather
// than fetching every row and summing in JS - the previous version risked
// PostgREST's default row cap silently truncating the sum for a tenant
// with a large ledger.
export async function fetchBroadcastCreditLedger(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: BroadcastCreditLedgerParams,
): Promise<BroadcastCreditLedgerResult> {
  const { from, to } = paginationRange(params);

  const [balanceResult, pageResult] = await Promise.all([
    supabase.rpc("broadcast_credit_ledger_balance", {
      p_tenant_id: tenantId,
    }),
    supabase
      .from("broadcast_credit_ledger")
      .select(
        "id, entry_type, amount, note, created_at, user_profiles ( display_name )",
        { count: "exact" },
      )
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .range(from, to),
  ]);

  if (balanceResult.error || balanceResult.data === null || pageResult.error) {
    throw new Error("BROADCAST_CREDIT_LEDGER_LIST_FAILED");
  }

  const balance = Number(balanceResult.data);
  const pageRows = (pageResult.data ?? []) as unknown as LedgerRawRow[];

  // A second, bounded lookup (only this page's row ids) rather than a join
  // on the main query - most ledger rows are broadcast grants/spends with
  // no confirmation row at all, and this keeps that common case a single
  // simple select instead of an outer join every caller pays for.
  const ledgerEntryIds = pageRows.map((row) => row.id);
  const confirmationsByLedgerEntryId = new Map<
    string,
    ProspectConfirmationRawRow
  >();

  if (ledgerEntryIds.length > 0) {
    const { data: confirmationRows } = await supabase
      .from("prospect_application_confirmations")
      .select(
        "ledger_entry_id, email_status, send_error, prospects ( first_name, last_name, email, prospect_guardians ( is_primary_contact, guardians ( email ) ) )",
      )
      .in("ledger_entry_id", ledgerEntryIds);

    for (const row of (confirmationRows ??
      []) as unknown as ProspectConfirmationRawRow[]) {
      if (row.ledger_entry_id) {
        confirmationsByLedgerEntryId.set(row.ledger_entry_id, row);
      }
    }
  }

  const rows = pageRows.map((row) =>
    mapLedgerRow(row, confirmationsByLedgerEntryId),
  );
  const totalCount = pageResult.count ?? 0;

  return {
    balance,
    rows,
    totalCount,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / params.pageSize)),
  };
}
