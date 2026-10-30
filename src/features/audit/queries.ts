import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { AuditLogListParams } from "@/features/audit/filters";
import {
  fetchAuditLogList,
  fetchDistinctAuditActions,
  fetchDistinctAuditEntityTypes,
  fetchDistinctAuditModules,
  fetchDistinctAuditTenants,
  type AuditFilterOption,
  type AuditLogListResult,
  type AuditLogScope,
} from "@/features/audit/audit-log-query";

export type {
  AuditFilterOption,
  AuditLogEntry,
  AuditLogListResult,
  AuditLogScope,
} from "@/features/audit/audit-log-query";

export type AuditLogFilterOptions = {
  actions: string[];
  modules: AuditFilterOption[];
  entityTypes: string[];
  tenants: AuditFilterOption[];
};

// Server-rendered initial load for either audit page - the client hook
// (use-audit-log-list.ts) takes over for subsequent filter/pagination
// changes using the browser client directly, mirroring
// listPlatformAccessRequests's identical split in platform-queries.ts.
export async function loadAuditLogList(
  scope: AuditLogScope,
  params: AuditLogListParams,
): Promise<AuditLogListResult> {
  const supabase = await createServerSupabaseClient();
  return fetchAuditLogList(supabase, scope, params);
}

export async function loadAuditLogFilterOptions(
  scope: AuditLogScope,
): Promise<AuditLogFilterOptions> {
  const supabase = await createServerSupabaseClient();
  const [actions, modules, entityTypes, tenants] = await Promise.all([
    fetchDistinctAuditActions(supabase, scope),
    fetchDistinctAuditModules(supabase, scope),
    fetchDistinctAuditEntityTypes(supabase, scope),
    scope.kind === "platform"
      ? fetchDistinctAuditTenants(supabase)
      : Promise.resolve([]),
  ]);

  return { actions, modules, entityTypes, tenants };
}
