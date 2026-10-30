// Adapts this codebase's existing Staff/Student/Guardian/Prospect
// client-fetch list queries (src/features/records/*-list-query.ts) into one
// shared shape for the broadcast recipient picker - reuses their real
// search/filter/pagination logic rather than re-deriving audience
// membership from scratch (see this story's own Context Dev Notes).
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchStaffList,
  type StaffListResult,
} from "@/features/records/staff-list-query";
import { fetchStudentList } from "@/features/records/student-list-query";
import { fetchGuardianList } from "@/features/records/guardian-list-query";
import {
  fetchApplicantProspectList,
  fetchProspectList,
} from "@/features/records/prospect-list-query";
import type { StaffListParams } from "@/features/records/staff-filters";
import type { StudentListParams } from "@/features/records/filters";
import type { GuardianListParams } from "@/features/records/guardian-filters";
import type { ProspectListParams } from "@/features/records/prospect-filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type RecipientType = "profile" | "guardian" | "prospect";

export type AudienceCandidateRow = {
  recipientType: RecipientType;
  recipientId: string;
  email: string | null;
  displayName: string;
  // false when this candidate can be seen but not selected (e.g. a student
  // with no active account, per this story's own Context Dev Notes on why
  // that's a real, expected gap - not every enrolled person has an email).
  reachable: boolean;
  unreachableReason?: string;
  secondaryLabel?: string;
};

export type AudienceCandidateResult = {
  rows: AudienceCandidateRow[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export async function fetchStaffCandidates(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: StaffListParams,
): Promise<AudienceCandidateResult> {
  const result: StaffListResult = await fetchStaffList(
    supabase,
    tenantId,
    params,
  );

  return {
    ...result,
    rows: result.rows.map((row) => ({
      recipientType: "profile",
      recipientId: row.userProfileId,
      email: row.email || null,
      displayName: row.displayName,
      reachable: Boolean(row.email),
      secondaryLabel: row.roleTemplateLabel,
    })),
  };
}

export async function fetchStudentCandidates(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: StudentListParams,
): Promise<AudienceCandidateResult> {
  const result = await fetchStudentList(supabase, tenantId, params);

  return {
    ...result,
    rows: result.rows.map((row) => ({
      recipientType: "profile",
      recipientId: row.accountProfileId ?? row.id,
      email: row.accountEmail,
      displayName: `${row.firstName} ${row.lastName}`,
      reachable: row.hasAccount && Boolean(row.accountEmail),
      unreachableReason: row.hasAccount
        ? undefined
        : "No account - not reachable by email.",
      secondaryLabel: row.academicLevelName ?? undefined,
    })),
  };
}

export async function fetchParentCandidates(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: GuardianListParams,
): Promise<AudienceCandidateResult> {
  const result = await fetchGuardianList(supabase, tenantId, params);

  return {
    ...result,
    rows: result.rows.map((row) => ({
      recipientType: "guardian",
      recipientId: row.id,
      email: row.email,
      displayName: `${row.firstName} ${row.lastName}`,
      reachable: Boolean(row.email),
      secondaryLabel:
        row.links.length > 0
          ? `Guardian of ${row.links.map((link) => link.studentName).join(", ")}`
          : undefined,
    })),
  };
}

// Live feedback (2026-08-26): narrowed from the original
// ["rejected", "converted", "archived"] - the user explicitly asked to be
// able to filter and broadcast to accepted/declined applicants (e.g. a
// decision follow-up email), so "rejected" can no longer be a blanket
// exclusion; the status filter below (recipient-picker.tsx) is exactly how
// a user opts into that segment. "converted" stays excluded - that person
// is now a real enrolled student, reachable via the "Students" category
// instead, not "Prospects"/"Applicants". "archived" stays excluded - an
// explicitly inactive/withdrawn application isn't a "person you might
// still want to email". Excluded server-side (via fetchProspectList's
// options.excludeStatuses) rather than filtered here after pagination -
// filtering after the fact left totalCount/totalPages describing the
// unfiltered set while the rendered page could come up short or empty (a
// real bug caught in code review during this feature's original build).
const PROSPECT_UNREACHABLE_STATUSES = ["converted", "archived"];

export async function fetchProspectCandidates(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: ProspectListParams,
): Promise<AudienceCandidateResult> {
  const result = await fetchProspectList(supabase, tenantId, params, {
    excludeStatuses: PROSPECT_UNREACHABLE_STATUSES,
  });

  return {
    ...result,
    rows: result.rows.map((row) => ({
      recipientType: "prospect",
      recipientId: row.id,
      email: row.email,
      displayName: `${row.firstName} ${row.lastName}`,
      reachable: Boolean(row.email),
      secondaryLabel: row.status,
    })),
  };
}

// Live feedback (2026-08-26): a distinct audience from "Prospects" - fresh
// public-admissions applicants excluded from that category by design (see
// fetchApplicantProspectList's own comment). recipientType stays
// "prospect" (same prospects.id space, mutually exclusive from the
// Prospects category's rows by eligibility_status) - queue_broadcast's
// existing 'prospect' recipient validation already covers any prospect
// row regardless of eligibility_status, no RPC change needed.
export async function fetchApplicantCandidates(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: ProspectListParams,
): Promise<AudienceCandidateResult> {
  const result = await fetchApplicantProspectList(supabase, tenantId, params, {
    excludeStatuses: PROSPECT_UNREACHABLE_STATUSES,
  });

  return {
    ...result,
    rows: result.rows.map((row) => ({
      recipientType: "prospect",
      recipientId: row.id,
      email: row.email,
      displayName: `${row.firstName} ${row.lastName}`,
      reachable: Boolean(row.email),
      secondaryLabel: row.status,
    })),
  };
}
