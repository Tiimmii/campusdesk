// Shared between the server-rendered initial load (queries.ts) and the
// client-side refetch used for filter/pagination changes
// (use-audit-log-list.ts). No "server-only" guard - must be importable
// from a "use client" file, mirroring
// platform-access-request-list-query.ts's identical split. RLS
// (audit_events_select_authenticated_member,
// 000001_platform_foundation.sql) already restricts this to active tenant
// members or platform_super_admin regardless of which Supabase client issues
// the query - the audit.read/audit.platform_read permission-code check
// happens one layer up, in each page's own server component (see
// Resolved Decision 4 in this story), not here.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { AuditLogListParams } from "@/features/audit/filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

// "tenant" scope always filters to one tenantId (the audit.read tenant
// page); "platform" scope is unrestricted (the audit.platform_read Platform
// page) except for whatever the caller's own params.tenantId filter adds -
// RLS's has_platform_role('platform_super_admin') branch already permits
// cross-tenant reads for that scope, so this is a UX filter, not a second
// authorization boundary (Resolved Decision 5).
export type AuditLogScope =
  | { kind: "tenant"; tenantId: string }
  | { kind: "platform" };

export type AuditLogEntry = {
  id: string;
  action: string;
  outcome: string;
  entityType: string;
  entityId: string | null;
  source: string | null;
  occurredAt: string;
  previousValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  actorDisplayName: string | null;
  actorEmail: string | null;
  tenantDisplayName: string | null;
  tenantSlug: string | null;
  moduleDisplayName: string | null;
  moduleSlug: string | null;
};

export type AuditLogListResult = {
  entries: AuditLogEntry[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

// Live-caught fix: the list query used to resolve actor/tenant/module
// display names via PostgREST embedded joins issued through the caller's
// own authenticated client (an embedded user_profiles relation, etc.).
// tenants/modules RLS are broad enough for that to work, but
// user_profiles' only SELECT policy (`user_profiles_select_self`) permits
// a user to read ONLY their own profile row - so for every audit row whose
// actor wasn't literally the viewer themselves, the embedded lookup
// returned null and the UI fell back to "System" unconditionally. Fixed by
// moving the entire query into a security definer RPC
// (000102_audit_log_list_rpc.sql), which can resolve any actor regardless
// of that self-only RLS, gated by its own explicit audit.read/
// audit.platform_read check (same permission boundary as before, just
// enforced inside the function instead of relying on RLS incidentally
// allowing the embed to succeed).
type AuditEventRpcRow = {
  id: string;
  action: string;
  outcome: string;
  entity_type: string;
  entity_id: string | null;
  source: string | null;
  occurred_at: string;
  previous_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  actor_display_name: string | null;
  actor_email: string | null;
  row_tenant_id: string | null;
  tenant_display_name: string | null;
  tenant_slug: string | null;
  module_display_name: string | null;
  module_slug: string | null;
  total_count: number;
};

function normalizeRpcRow(row: AuditEventRpcRow): AuditLogEntry {
  return {
    id: row.id,
    action: row.action,
    outcome: row.outcome,
    entityType: row.entity_type,
    entityId: row.entity_id,
    source: row.source,
    occurredAt: row.occurred_at,
    previousValues: row.previous_values,
    newValues: row.new_values,
    actorDisplayName: row.actor_display_name,
    actorEmail: row.actor_email,
    tenantDisplayName: row.tenant_display_name,
    tenantSlug: row.tenant_slug,
    moduleDisplayName: row.module_display_name,
    moduleSlug: row.module_slug,
  };
}

export async function fetchAuditLogList(
  supabase: SupabaseClientLike,
  scope: AuditLogScope,
  params: AuditLogListParams,
): Promise<AuditLogListResult> {
  const { data, error } = await supabase.rpc("list_audit_events", {
    p_tenant_id: scope.kind === "tenant" ? scope.tenantId : null,
    p_filter_tenant_id:
      scope.kind === "platform" && params.tenantId !== "all"
        ? params.tenantId
        : null,
    p_search: params.search || null,
    p_action: params.action !== "all" ? params.action : null,
    p_module_id:
      params.moduleId !== "all" && params.moduleId !== "platform"
        ? params.moduleId
        : null,
    p_module_platform_only: params.moduleId === "platform",
    p_entity_type: params.entityType !== "all" ? params.entityType : null,
    p_entity_id: params.entityId || null,
    p_outcome: params.outcome !== "all" ? params.outcome : null,
    p_date_from: params.dateFrom ? `${params.dateFrom}T00:00:00.000Z` : null,
    p_date_to: params.dateTo ? `${params.dateTo}T23:59:59.999Z` : null,
    p_page: params.page,
    p_page_size: params.pageSize,
  });

  if (error) {
    throw new Error("AUDIT_LOG_LIST_FAILED");
  }

  const rows = (data ?? []) as AuditEventRpcRow[];
  const totalCount = rows[0]?.total_count ?? 0;

  return {
    entries: rows.map(normalizeRpcRow),
    totalCount,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / params.pageSize)),
  };
}

export type AuditFilterOption = { value: string; label: string };

// Code review fix: these 4 fetchers originally did `.select(...).limit(1000)`
// over raw rows and de-duplicated in JavaScript - once a scope exceeded
// 1000 events, a high-frequency value (e.g. auth.sign_in.success) could
// fill the entire cap and silently hide real, lower-frequency values from
// the dropdown - reproducing the exact "silently miss real actions"
// problem Resolved Decision 2 explicitly rejected the hardcoded
// AUDIT_ACTIONS constant for. Now backed by 4 permission-checked RPCs
// (000101_audit_log_distinct_filter_options.sql) doing a genuine, uncapped
// `select distinct` - the number of distinct values is inherently small
// (dozens, not thousands) regardless of total row count, so no cap is
// needed at all.

// Resolved Decision 2: the action filter's option list is populated from
// distinct values actually present in the table (scoped identically to the
// main list query), not from the AUDIT_ACTIONS TS constant - SQL-side RPCs
// (examinations, admissions-exam authoring) write action strings that
// constant map was never updated to include.
export async function fetchDistinctAuditActions(
  supabase: SupabaseClientLike,
  scope: AuditLogScope,
): Promise<string[]> {
  const { data, error } = await supabase.rpc("list_distinct_audit_actions", {
    p_tenant_id: scope.kind === "tenant" ? scope.tenantId : null,
  });

  if (error) {
    console.error("[audit] failed to load distinct actions", error);
    return [];
  }

  return ((data ?? []) as { action: string }[]).map((row) => row.action);
}

// Same dynamic-distinct-value reasoning as fetchDistinctAuditActions,
// applied to the module filter - resolves display names via the RPC's own
// join so the dropdown shows "Records" rather than a bare module_id uuid,
// and includes a synthetic "no-module" option for rows with module_id is
// null. Labeled distinctly from a real seeded module (also named
// "Platform") per Acceptance Auditor feedback - the two are not the same
// thing and shouldn't read as if they were.
export async function fetchDistinctAuditModules(
  supabase: SupabaseClientLike,
  scope: AuditLogScope,
): Promise<AuditFilterOption[]> {
  const { data, error } = await supabase.rpc("list_distinct_audit_modules", {
    p_tenant_id: scope.kind === "tenant" ? scope.tenantId : null,
  });

  if (error) {
    console.error("[audit] failed to load distinct modules", error);
    return [];
  }

  const rows = (data ?? []) as {
    module_id: string | null;
    display_name: string | null;
  }[];

  const options: AuditFilterOption[] = rows
    .filter((row) => row.module_id)
    .map((row) => ({
      value: row.module_id as string,
      label: row.display_name ?? (row.module_id as string),
    }));

  if (rows.some((row) => !row.module_id)) {
    options.unshift({
      value: "platform",
      label: "No module (platform events)",
    });
  }

  return options;
}

export async function fetchDistinctAuditEntityTypes(
  supabase: SupabaseClientLike,
  scope: AuditLogScope,
): Promise<string[]> {
  const { data, error } = await supabase.rpc(
    "list_distinct_audit_entity_types",
    { p_tenant_id: scope.kind === "tenant" ? scope.tenantId : null },
  );

  if (error) {
    console.error("[audit] failed to load distinct entity types", error);
    return [];
  }

  return ((data ?? []) as { entity_type: string }[]).map(
    (row) => row.entity_type,
  );
}

// Platform scope only - populates the cross-tenant filter dropdown. Lists all
// active tenants directly (not derived from which tenants already have
// audit_events rows), so a "View all audit activity" link to a
// freshly-provisioned tenant with zero history still has a matching,
// selectable option (Edge Case Hunter finding).
export async function fetchDistinctAuditTenants(
  supabase: SupabaseClientLike,
): Promise<AuditFilterOption[]> {
  const { data, error } = await supabase.rpc("list_distinct_audit_tenants");

  if (error) {
    console.error("[audit] failed to load distinct tenants", error);
    return [];
  }

  return ((data ?? []) as { tenant_id: string; display_name: string }[]).map(
    (row) => ({ value: row.tenant_id, label: row.display_name }),
  );
}
