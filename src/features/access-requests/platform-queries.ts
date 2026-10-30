import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  fetchPlatformAccessRequestList,
  normalizeSummaryRow,
  type PlatformAccessRequestSummary,
} from "@/features/access-requests/platform-access-request-list-query";
import type { AccessRequestListParams } from "@/features/access-requests/platform-filters";
import { isInvitationRecoveryAvailable } from "@/features/access-requests/invitation-policy.mjs";

export type {
  PlatformAccessRequestSummary,
  PlatformAccessRequestListResult,
} from "@/features/access-requests/platform-access-request-list-query";

export type PlatformAccessRequestDetail = PlatformAccessRequestSummary & {
  tenantId: string | null;
  contactPhone: string | null;
  sourceMetadata: Record<string, unknown>;
  notes: string | null;
  reviewedByProfileId: string | null;
  reviewedAt: string | null;
  updatedAt: string;
  initialAdminInvitation: InitialAdminInvitationSummary | null;
};

export type InitialAdminInvitationSummary = {
  membershipId: string;
  tenantId: string;
  email: string;
  membershipStatus: string;
  invitationStatus: string;
  invitedAt: string | null;
  lastAttemptAt: string | null;
  attemptCount: number;
  lastOutcome: string | null;
  recoveryAvailable: boolean;
};

type AccessRequestRow = {
  id: string;
  tenant_id?: string | null;
  school_name: string;
  contact_name: string;
  contact_email: string;
  contact_phone?: string | null;
  school_type: string | null;
  estimated_student_count: number | null;
  modules_of_interest: string[] | null;
  status: string;
  source_metadata?: Record<string, unknown> | null;
  notes?: string | null;
  reviewed_by_profile_id?: string | null;
  reviewed_at?: string | null;
  created_at: string;
  updated_at?: string;
};

type InitialAdminInvitationRow = {
  id: string;
  tenant_id: string;
  status: string;
  invitation_email: string | null;
  invitation_status: string;
  invited_at: string | null;
  metadata: Record<string, unknown> | null;
};

const DETAIL_COLUMNS = `
  id,
  tenant_id,
  school_name,
  contact_name,
  contact_email,
  contact_phone,
  school_type,
  estimated_student_count,
  modules_of_interest,
  status,
  source_metadata,
  notes,
  reviewed_by_profile_id,
  reviewed_at,
  created_at,
  updated_at
`;

function normalizeDetailRow(row: AccessRequestRow): PlatformAccessRequestDetail {
  return {
    ...normalizeSummaryRow(row),
    tenantId: row.tenant_id ?? null,
    contactPhone: row.contact_phone ?? null,
    sourceMetadata: row.source_metadata ?? {},
    notes: row.notes ?? null,
    reviewedByProfileId: row.reviewed_by_profile_id ?? null,
    reviewedAt: row.reviewed_at ?? null,
    updatedAt: row.updated_at ?? row.created_at,
    initialAdminInvitation: null,
  };
}

function invitationDeliveryMetadata(metadata: Record<string, unknown> | null) {
  const delivery = metadata?.invitationDelivery;
  return delivery && typeof delivery === "object"
    ? (delivery as Record<string, unknown>)
    : {};
}

async function getInitialAdminInvitation(
  requestId: string,
  tenantId: string,
): Promise<InitialAdminInvitationSummary | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("memberships")
    .select(
      `
        id,
        tenant_id,
        status,
        invitation_email,
        invitation_status,
        invited_at,
        metadata,
        role_templates!inner (
          slug
        )
      `,
    )
    .eq("tenant_id", tenantId)
    .eq("role_templates.slug", "school_administrator")
    .contains("metadata", { provisionedFromAccessRequestId: requestId })
    .is("deleted_at", null)
    .limit(2);

  if (error) {
    throw new Error("PLATFORM_INITIAL_ADMIN_INVITATION_FAILED");
  }

  const rows = (data ?? []) as unknown as InitialAdminInvitationRow[];
  if (rows.length !== 1) {
    return null;
  }

  const row = rows[0];
  const delivery = invitationDeliveryMetadata(row.metadata);
  const attemptCount =
    typeof delivery.attemptCount === "number" ? delivery.attemptCount : 0;
  const lastAttemptAt =
    typeof delivery.lastAttemptAt === "string"
      ? delivery.lastAttemptAt
      : row.invited_at;
  const lastOutcome =
    typeof delivery.lastOutcome === "string" ? delivery.lastOutcome : null;
  const recoveryAvailable = isInvitationRecoveryAvailable({
    invitationStatus: row.invitation_status,
    lastOutcome,
    lastAttemptAt,
  });

  return {
    membershipId: row.id,
    tenantId: row.tenant_id,
    email: row.invitation_email ?? "Not recorded",
    membershipStatus: row.status,
    invitationStatus: row.invitation_status,
    invitedAt: row.invited_at,
    lastAttemptAt,
    attemptCount,
    lastOutcome,
    recoveryAvailable,
  };
}

// Server-rendered initial page load only - once mounted, the client table
// takes over search/filter/pagination via use-platform-access-request-list.ts,
// querying Supabase directly from the browser (see
// platform-access-request-list-query.ts).
export async function listPlatformAccessRequests(params: AccessRequestListParams) {
  const supabase = await createServerSupabaseClient();
  return fetchPlatformAccessRequestList(supabase, params);
}

export async function getPlatformAccessRequestById(
  requestId: string,
): Promise<PlatformAccessRequestDetail | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("access_requests")
    .select(DETAIL_COLUMNS)
    .eq("id", requestId)
    .maybeSingle();

  if (error) {
    throw new Error("PLATFORM_ACCESS_REQUEST_DETAIL_FAILED");
  }

  if (!data) {
    return null;
  }

  const detail = normalizeDetailRow(data as unknown as AccessRequestRow);
  if (detail.status === "provisioned" && detail.tenantId) {
    detail.initialAdminInvitation = await getInitialAdminInvitation(
      detail.id,
      detail.tenantId,
    );
  }

  return detail;
}
