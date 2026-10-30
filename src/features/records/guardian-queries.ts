import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  fetchGuardianList,
  sanitizeSearchTerm,
} from "@/features/records/guardian-list-query";
import type { GuardianListParams } from "@/features/records/guardian-filters";

export type {
  GuardianLinkedStudent,
  GuardianRow,
  GuardianListResult,
} from "@/features/records/guardian-list-query";

// Server-rendered initial page load only - once mounted, the client table
// takes over search/filter/pagination via use-guardian-list.ts, querying
// Supabase directly from the browser (see guardian-list-query.ts).
export async function listGuardians(
  tenantId: string,
  params: GuardianListParams,
) {
  const supabase = await createServerSupabaseClient();
  return fetchGuardianList(supabase, tenantId, params);
}

export type GuardianForBulkAccount = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  status: string;
};

// Used by bulkCreateGuardianAccounts (guardian-actions.ts) to resolve the
// selected rows' current email/status before deciding per-guardian
// eligibility - a read, so it lives here rather than in guardian-actions.ts
// (that file's own guardrail keeps every guardians-table access, read or
// write, out of it in favor of RPCs/query functions like this one).
export async function listGuardiansByIds(tenantId: string, ids: string[]) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("guardians")
    .select("id, first_name, last_name, email, status")
    .eq("tenant_id", tenantId)
    .in("id", ids);

  if (error) {
    throw new Error("GUARDIAN_RECORD_LIST_FAILED");
  }

  return (
    (data ?? []) as Array<{
      id: string;
      first_name: string;
      last_name: string;
      email: string | null;
      status: string;
    }>
  ).map((row) => ({
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    status: row.status,
  })) satisfies GuardianForBulkAccount[];
}

export type PossibleGuardianMatch = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
};

// Simple existing-record search for AC2's "possible duplicate" UI - exact
// email/phone match or name ilike, no fuzzy matching. Tenant-scoped and
// RLS-bound like every other query here, so cross-tenant data can never
// surface regardless of what the caller passes in.
export async function findPossibleGuardianMatches(
  tenantId: string,
  candidate: {
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
  },
): Promise<PossibleGuardianMatch[]> {
  const supabase = await createServerSupabaseClient();
  const firstName = sanitizeSearchTerm(candidate.firstName);
  const lastName = sanitizeSearchTerm(candidate.lastName);

  const email = candidate.email ? sanitizeSearchTerm(candidate.email) : "";
  const phone = candidate.phone ? sanitizeSearchTerm(candidate.phone) : "";

  const filters: string[] = [];
  if (email) {
    filters.push(`email.ilike.${email}`);
  }
  if (phone) {
    filters.push(`phone.eq.${phone}`);
  }
  // Match each name field against its own column - matching a combined
  // "first last" term against each column separately would never find a
  // normal split first_name/last_name row.
  if (firstName) {
    filters.push(`first_name.ilike.%${firstName}%`);
  }
  if (lastName) {
    filters.push(`last_name.ilike.%${lastName}%`);
  }

  if (filters.length === 0) {
    return [];
  }

  const { data, error } = await supabase
    .from("guardians")
    .select("id, first_name, last_name, email, phone")
    .eq("tenant_id", tenantId)
    .neq("status", "archived")
    .or(filters.join(","))
    .limit(5);

  if (error) {
    throw new Error("GUARDIAN_RECORD_MATCH_SEARCH_FAILED");
  }

  return (
    (data ?? []) as Array<{
      id: string;
      first_name: string;
      last_name: string;
      email: string | null;
      phone: string | null;
    }>
  ).map((row) => ({
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
  }));
}

export async function getGuardianAccountRequirement(
  tenantId: string,
): Promise<"required" | "optional" | "disabled"> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenants")
    .select("parent_account_requirement")
    .eq("id", tenantId)
    .single();

  if (error) {
    throw new Error("GUARDIAN_ACCOUNT_REQUIREMENT_FAILED");
  }

  const requirement = data.parent_account_requirement;
  return requirement === "required" ||
    requirement === "optional" ||
    requirement === "disabled"
    ? requirement
    : "disabled";
}

export async function listActiveStudentOptions(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("students")
    .select("id, first_name, last_name")
    .eq("tenant_id", tenantId)
    .neq("status", "archived")
    .order("last_name", { ascending: true })
    .order("first_name", { ascending: true });

  if (error) {
    throw new Error("GUARDIAN_RECORD_STUDENT_OPTIONS_FAILED");
  }

  return (data ?? []) as {
    id: string;
    first_name: string;
    last_name: string;
  }[];
}
