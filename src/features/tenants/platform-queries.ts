import "server-only";

import { requireTenantMembership } from "@/lib/tenant/context";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fetchPlatformAccessRequestList } from "@/features/access-requests/platform-access-request-list-query";

type TenantStatus = "setup" | "active" | "suspended" | "archived";
type TenantModuleStatus = "trial" | "active" | "inactive" | "suspended";

export type PlatformTenantModule = {
  id: string | null;
  slug: string;
  displayName: string;
  description: string | null;
  category: string;
  isEnabled: boolean;
  status: TenantModuleStatus;
  enabledAt: string | null;
  disabledAt: string | null;
};

export type PlatformTenantAuditSummary = {
  id: string;
  action: string;
  outcome: string;
  occurredAt: string;
};

export type PlatformTenantInvitationSummary = {
  membershipId: string;
  email: string;
  membershipStatus: string;
  invitationStatus: string;
  invitedAt: string | null;
};

export type PlatformTenantDetail = {
  id: string;
  slug: string;
  displayName: string;
  legalName: string | null;
  schoolType: string | null;
  status: TenantStatus;
  subscriptionStatus: string;
  brandingStatus: string;
  createdAt: string;
  activeModules: string[];
  modules: PlatformTenantModule[];
  activeUserCount: number | null;
  invitedUserCount: number | null;
  studentCount: number | null;
  staffCount: number | null;
  prospectCount: number | null;
  guardianCount: number | null;
  initialAdminInvitation: PlatformTenantInvitationSummary | null;
  recentAuditEvents: PlatformTenantAuditSummary[];
  broadcastCreditBalance: number | null;
  effectiveCommissionSettings: PlatformEffectiveCommissionSettings | null;
};

export type PlatformEffectiveCommissionSettings = {
  commissionPercentage: number;
  serviceFeePercentage: number;
  serviceFeeCapAmount: number;
  isPlatformDefault: boolean;
};

type TenantRow = {
  id: string;
  slug: string;
  display_name: string;
  legal_name: string | null;
  school_type: string | null;
  status: TenantStatus;
  subscription_status: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

type TenantModuleRow = {
  id: string;
  status: TenantModuleStatus;
  enabled_at: string | null;
  disabled_at: string | null;
  modules: {
    slug: string | null;
    display_name: string | null;
    description: string | null;
    category: string | null;
    is_active: boolean | null;
  } | null;
};

type ModuleCatalogRow = {
  slug: string;
  display_name: string;
  description: string | null;
  category: string;
};

type MembershipRow = {
  id: string;
  status: string;
  invitation_email: string | null;
  invitation_status: string;
  invited_at: string | null;
  role_templates: {
    slug: string | null;
  } | null;
};

type AuditRow = {
  id: string;
  action: string;
  outcome: string;
  occurred_at: string;
};

function brandingStatus(metadata: Record<string, unknown> | null) {
  const branding = metadata?.branding;
  if (!branding || typeof branding !== "object") {
    return "Not configured";
  }

  const entries = Object.values(branding as Record<string, unknown>).filter(
    Boolean,
  );
  return entries.length > 0 ? "Configured" : "Not configured";
}

function normalizeTenantModule(
  module: ModuleCatalogRow,
  row?: TenantModuleRow,
): PlatformTenantModule {
  const status = row?.status ?? "inactive";

  return {
    id: row?.id ?? null,
    slug: module.slug,
    displayName: module.display_name,
    description: module.description,
    category: module.category,
    isEnabled: status === "active" || status === "trial",
    status,
    enabledAt: row?.enabled_at ?? null,
    disabledAt: row?.disabled_at ?? null,
  };
}

async function loadModuleCatalog(): Promise<ModuleCatalogRow[]> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("modules")
    .select("slug, display_name, description, category")
    .eq("is_active", true)
    .order("display_name", { ascending: true });

  if (error) {
    throw new Error("PLATFORM_TENANT_MODULE_CATALOG_FAILED");
  }

  return (data ?? []) as ModuleCatalogRow[];
}

async function loadTenantModules(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenant_modules")
    .select(
      `
        id,
        status,
        enabled_at,
        disabled_at,
        modules (
          slug,
          display_name,
          description,
          category,
          is_active
        )
      `,
    )
    .eq("tenant_id", tenantId);

  if (error) {
    throw new Error("PLATFORM_TENANT_MODULES_FAILED");
  }

  return (data ?? []) as unknown as TenantModuleRow[];
}

async function loadInitialAdminInvitation(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("memberships")
    .select(
      `
        id,
        status,
        invitation_email,
        invitation_status,
        invited_at,
        role_templates (
          slug
        )
      `,
    )
    .eq("tenant_id", tenantId)
    .eq("role_templates.slug", "school_administrator")
    .is("deleted_at", null)
    .limit(2);

  if (error) {
    throw new Error("PLATFORM_TENANT_INVITATION_FAILED");
  }

  const rows = (data ?? []) as unknown as MembershipRow[];
  const initialAdmin = rows.find(
    (row) => row.role_templates?.slug === "school_administrator",
  );

  return initialAdmin
    ? {
        membershipId: initialAdmin.id,
        email: initialAdmin.invitation_email ?? "Not recorded",
        membershipStatus: initialAdmin.status,
        invitationStatus: initialAdmin.invitation_status,
        invitedAt: initialAdmin.invited_at,
      }
    : null;
}

async function loadRecentAuditEvents(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("audit_events")
    .select("id, action, outcome, occurred_at")
    .eq("tenant_id", tenantId)
    .order("occurred_at", { ascending: false })
    .limit(5);

  if (error) {
    throw new Error("PLATFORM_TENANT_AUDIT_FAILED");
  }

  return ((data ?? []) as AuditRow[]).map((row) => ({
    id: row.id,
    action: row.action,
    outcome: row.outcome,
    occurredAt: row.occurred_at,
  }));
}

// User-reported bug: this used to count every non-deleted membership
// regardless of status, so a tenant's accumulated "invited" memberships
// (staff/students who never accepted, or - in this dev project's case,
// months of test invites) were counted the same as genuinely active
// users, showing a number ("39 users") wildly higher than what anyone
// would recognize as the school's real headcount. Now returns both counts
// separately - active is the real headcount Platform cares about for
// governance/billing; invited is still useful (a school with a lot of
// stuck invitations is itself a signal worth seeing), just not conflated
// into the same number.
// Story 10.2: readable regardless of whether the email_broadcasting module
// is currently active for this tenant (an append-only ledger persists past
// grants even if the module is later disabled), and readable by Platform
// specifically because broadcast_credit_ledger's SELECT policy has an
// unconditional has_platform_role('platform_super_admin') branch (000137) -
// Platform has no tenant-level membership at the schools it grants credits to.
//
// Code-review fix: sums via the broadcast_credit_ledger_balance() RPC
// (server-side aggregation) rather than fetching every row and summing in
// JS - the previous version both risked PostgREST's default row cap
// silently truncating the sum for a large ledger, and returned 0 on any
// query error, indistinguishable from a genuine zero balance. Returns null
// (not 0) on failure, matching loadUserCounts' own null-on-error
// convention above, so the UI can render "unavailable" instead of a false
// zero.
async function loadBroadcastCreditBalance(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc(
    "broadcast_credit_ledger_balance",
    { p_tenant_id: tenantId },
  );

  if (error || data === null) {
    console.error("[platform-queries] broadcast_credit_ledger_balance", error);
    return null;
  }

  return Number(data);
}

// S15-2: get_effective_payment_commission_settings (000145) already allows
// an platform_super_admin caller regardless of membership at the target
// tenant - mirrors loadBroadcastCreditBalance's own null-on-error
// convention above rather than 0, since 0 is itself a legitimate
// (if inert-placeholder) configured value.
async function loadEffectivePaymentCommissionSettings(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .rpc("get_effective_payment_commission_settings", { p_tenant_id: tenantId })
    .maybeSingle();

  if (error || !data) {
    console.error(
      "[platform-queries] get_effective_payment_commission_settings",
      error,
    );
    return null;
  }

  const row = data as {
    commission_percentage: number;
    service_fee_percentage: number;
    service_fee_cap_amount: number;
    is_platform_default: boolean;
  };

  return {
    commissionPercentage: row.commission_percentage,
    serviceFeePercentage: row.service_fee_percentage,
    serviceFeeCapAmount: row.service_fee_cap_amount,
    isPlatformDefault: row.is_platform_default,
  };
}

async function loadUserCounts(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("memberships")
    .select("status")
    .eq("tenant_id", tenantId)
    .is("deleted_at", null);

  if (error || !data) {
    return { activeUserCount: null, invitedUserCount: null };
  }

  return {
    activeUserCount: data.filter((row) => row.status === "active").length,
    invitedUserCount: data.filter((row) => row.status === "invited").length,
  };
}

// User-reported gap: students/staff/prospects/guardians all have their own
// tenant-membership-scoped RLS (has_tenant_permission against the TARGET
// tenant) - unlike memberships above, none of them has an Platform-unrestricted
// branch, so a direct client query from an Platform actor always returns zero
// rows here. get_platform_tenant_record_counts (000106) is the security
// definer carve-out for exactly this case.
async function loadRecordCounts(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .rpc("get_platform_tenant_record_counts", { p_tenant_id: tenantId })
    .maybeSingle();

  if (error || !data) {
    return {
      studentCount: null,
      staffCount: null,
      prospectCount: null,
      guardianCount: null,
    };
  }

  const row = data as {
    student_count: number;
    staff_count: number;
    prospect_count: number;
    guardian_count: number;
  };

  return {
    studentCount: row.student_count,
    staffCount: row.staff_count,
    prospectCount: row.prospect_count,
    guardianCount: row.guardian_count,
  };
}

export async function getPlatformTenantDetailBySlug(
  tenantSlug: string,
): Promise<PlatformTenantDetail | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenants")
    .select(
      "id, slug, display_name, legal_name, school_type, status, subscription_status, metadata, created_at",
    )
    .eq("slug", tenantSlug)
    .eq("tenant_type", "school")
    .is("deleted_at", null)
    .maybeSingle();

  if (error) {
    throw new Error("PLATFORM_TENANT_DETAIL_FAILED");
  }

  if (!data) {
    return null;
  }

  const tenant = data as TenantRow;
  const context = await requireTenantMembership({
    tenantId: tenant.id,
    allowSetupTenant: true,
    allowPlatformAuthority: true,
  });

  if (!context.ok) {
    return null;
  }

  const [
    catalog,
    tenantModules,
    initialAdminInvitation,
    recentAuditEvents,
    userCounts,
    recordCounts,
    broadcastCreditBalance,
    effectiveCommissionSettings,
  ] = await Promise.all([
    loadModuleCatalog(),
    loadTenantModules(tenant.id),
    loadInitialAdminInvitation(tenant.id),
    loadRecentAuditEvents(tenant.id),
    loadUserCounts(tenant.id),
    loadRecordCounts(tenant.id),
    loadBroadcastCreditBalance(tenant.id),
    loadEffectivePaymentCommissionSettings(tenant.id),
  ]);
  const moduleRowsBySlug = new Map(
    tenantModules
      .filter((row) => row.modules?.slug)
      .map((row) => [row.modules?.slug as string, row]),
  );
  const modules = catalog.map((module) =>
    normalizeTenantModule(module, moduleRowsBySlug.get(module.slug)),
  );

  return {
    id: tenant.id,
    slug: tenant.slug,
    displayName: tenant.display_name,
    legalName: tenant.legal_name,
    schoolType: tenant.school_type,
    status: tenant.status,
    subscriptionStatus: tenant.subscription_status,
    brandingStatus: brandingStatus(tenant.metadata),
    createdAt: tenant.created_at,
    activeModules: modules
      .filter((module) => module.isEnabled)
      .map((module) => module.slug),
    modules,
    activeUserCount: userCounts.activeUserCount,
    invitedUserCount: userCounts.invitedUserCount,
    studentCount: recordCounts.studentCount,
    staffCount: recordCounts.staffCount,
    prospectCount: recordCounts.prospectCount,
    guardianCount: recordCounts.guardianCount,
    initialAdminInvitation,
    recentAuditEvents,
    broadcastCreditBalance,
    effectiveCommissionSettings,
  };
}

// Story 9.4: backs the Platform dashboard's 5 cards. AC1's "support" and
// "platform health" summaries are deliberately NOT included here - zero
// support/ticketing or health/uptime concept exists anywhere in this
// codebase (confirmed via research; Story 9.2's own Resolved Decision 8
// already established the same "no support concept" finding for the top
// bar's support affordance). Fabricating a placeholder number for either
// would be more misleading than an honestly-absent card.
export type PlatformDashboardSummary = {
  tenantCounts: { total: number; active: number; suspended: number };
  subscriptionCounts: Record<string, number>;
  moduleAdoption: { slug: string; displayName: string; tenantCount: number }[];
  pendingAccessRequestCount: number;
  recentAuditTotalCount: number;
};

export async function getPlatformDashboardSummary(): Promise<PlatformDashboardSummary> {
  const supabase = await createServerSupabaseClient();

  const [
    tenantStatusResult,
    moduleAdoptionResult,
    accessRequestResult,
    auditResult,
  ] = await Promise.all([
    supabase
      .from("tenants")
      .select("status, subscription_status")
      .eq("tenant_type", "school")
      .is("deleted_at", null),
    // Code-review fix: tenant_modules has no cascade cleanup on a soft
    // delete (deleted_at update, not a row delete) and can in principle
    // carry a row for the platform tenant itself - filter through the
    // owning tenant the same way tenantStatusResult does above, or module
    // adoption silently drifts from the Tenants/Subscriptions counts.
    supabase
      .from("tenant_modules")
      .select(
        "status, modules(slug, display_name), tenants!inner(tenant_type, deleted_at)",
      )
      .in("status", ["trial", "active"])
      .eq("tenants.tenant_type", "school")
      .is("tenants.deleted_at", null),
    fetchPlatformAccessRequestList(supabase, {
      search: "",
      status: "pending",
      page: 1,
      pageSize: 1,
    }),
    supabase.rpc("list_audit_events", {
      p_tenant_id: null,
      p_page: 1,
      p_page_size: 1,
    }),
  ]);

  const tenantRows = (tenantStatusResult.data ?? []) as {
    status: string;
    subscription_status: string;
  }[];
  const tenantCounts = tenantRows.reduce(
    (acc, row) => {
      acc.total += 1;
      if (row.status === "active") acc.active += 1;
      if (row.status === "suspended") acc.suspended += 1;
      return acc;
    },
    { total: 0, active: 0, suspended: 0 },
  );
  const subscriptionCounts = tenantRows.reduce<Record<string, number>>(
    (acc, row) => {
      acc[row.subscription_status] = (acc[row.subscription_status] ?? 0) + 1;
      return acc;
    },
    {},
  );

  const moduleRows = (moduleAdoptionResult.data ?? []) as unknown as {
    modules: { slug: string; display_name: string } | null;
  }[];
  const moduleAdoptionMap = new Map<
    string,
    { slug: string; displayName: string; tenantCount: number }
  >();
  for (const row of moduleRows) {
    if (!row.modules) continue;
    const existing = moduleAdoptionMap.get(row.modules.slug);
    if (existing) {
      existing.tenantCount += 1;
    } else {
      moduleAdoptionMap.set(row.modules.slug, {
        slug: row.modules.slug,
        displayName: row.modules.display_name,
        tenantCount: 1,
      });
    }
  }

  const auditRows = (auditResult.data ?? []) as { total_count: number }[];

  return {
    tenantCounts,
    subscriptionCounts,
    moduleAdoption: Array.from(moduleAdoptionMap.values()).sort(
      (a, b) => b.tenantCount - a.tenantCount,
    ),
    pendingAccessRequestCount: accessRequestResult.totalCount,
    recentAuditTotalCount: auditRows[0]?.total_count ?? 0,
  };
}

// User-requested: Platform should be able to see one specific school's own
// finance/examinations data when viewing that school's detail page, not
// just record counts. Shaped to match TenantAnalyticsSummary exactly
// (records/admissions/activeModuleSlugs left null/empty - the tenant
// detail page already shows record counts and module list separately, no
// need to duplicate them here) so the existing TenantAnalyticsView chart
// component can be reused verbatim for Platform's own view of this data.
const AUDIT_WINDOW_DAYS = 30;

export async function getPlatformTenantAnalyticsSummary(tenantId: string) {
  const supabase = await createServerSupabaseClient();

  const dateFrom = new Date(
    Date.now() - AUDIT_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const [domainResult, auditResult] = await Promise.all([
    supabase.rpc("get_platform_tenant_domain_summary", {
      p_tenant_id: tenantId,
    }),
    // Same "platform scope + filter_tenant_id" mechanism /platform/audits
    // already uses to view any single tenant's audit trail - not a new
    // access path.
    supabase.rpc("list_audit_events", {
      p_tenant_id: null,
      p_filter_tenant_id: tenantId,
      p_date_from: dateFrom,
      p_page: 1,
      p_page_size: 1,
    }),
  ]);

  const domain = (domainResult.data ?? null) as {
    finance: {
      categorySummary: {
        paymentCategoryId: string;
        paymentCategoryName: string;
        totalAmount: number;
        paymentCount: number;
      }[];
      totalOutstandingBalance: number;
    };
    examinations: {
      completedAssessmentCount: number;
      totalSubmittedCount: number;
      totalGradedCount: number;
      averagePassRate: number | null;
    };
  } | null;

  const auditRows = (auditResult.data ?? []) as { total_count: number }[];

  return {
    activeModuleSlugs: [] as string[],
    records: null,
    admissions: null,
    finance: domain?.finance ?? null,
    examinations: domain?.examinations ?? null,
    auditEventCountLast30Days: auditRows[0]?.total_count ?? 0,
  };
}

// Platform platform revenue visibility (s15-support, 2026-09-03) - net
// commission/service-fee revenue CampusDesk has earned, platform-wide and
// per-school. Both RPCs are gated on has_platform_role('platform_super_admin')
// themselves (AC4), so this is a defense-in-depth double-check on top of
// the page's own requireResolvedProfile/isPlatformMembership gate, not
// the only boundary - same "RPC is the real authority" posture this
// codebase already uses everywhere else.
export type PlatformRevenueSummary = {
  grossBaseAmount: number;
  netBaseAmount: number;
  netCommissionAmount: number;
  netServiceFeeAmount: number;
  paymentCount: number;
};

export type PlatformRevenueByTenant = {
  tenantId: string;
  tenantDisplayName: string;
  tenantSlug: string;
  netBaseAmount: number;
  netCommissionAmount: number;
  netServiceFeeAmount: number;
  paymentCount: number;
};

export async function getPlatformRevenueSummary(
  dateFrom: string | null,
  dateTo: string | null,
): Promise<PlatformRevenueSummary | null> {
  const supabase = await createServerSupabaseClient();

  const { data, error } = await supabase
    .rpc("get_platform_revenue_summary", {
      p_date_from: dateFrom,
      p_date_to: dateTo,
    })
    .single();

  // Code review fix: a real RPC failure (bad date param, DB outage) must
  // not read identically to "no data yet" - the page's own empty-state
  // copy is deliberately benign, so a silent failure here would hide an
  // actual bug behind it.
  if (error) {
    console.error(
      "[platform-queries] get_platform_revenue_summary failed:",
      error,
    );
    return null;
  }

  const row = data as {
    gross_base_amount: number;
    net_base_amount: number;
    net_commission_amount: number;
    net_service_fee_amount: number;
    payment_count: number;
  } | null;

  if (!row) return null;

  return {
    grossBaseAmount: row.gross_base_amount,
    netBaseAmount: row.net_base_amount,
    netCommissionAmount: row.net_commission_amount,
    netServiceFeeAmount: row.net_service_fee_amount,
    paymentCount: row.payment_count,
  };
}

export async function listPlatformRevenueByTenant(
  dateFrom: string | null,
  dateTo: string | null,
): Promise<PlatformRevenueByTenant[]> {
  const supabase = await createServerSupabaseClient();

  const { data, error } = await supabase.rpc(
    "list_platform_revenue_by_tenant",
    {
      p_date_from: dateFrom,
      p_date_to: dateTo,
    },
  );

  if (error) {
    console.error(
      "[platform-queries] list_platform_revenue_by_tenant failed:",
      error,
    );
    return [];
  }

  const rows = (data ?? []) as {
    tenant_id: string;
    tenant_display_name: string;
    tenant_slug: string;
    net_base_amount: number;
    net_commission_amount: number;
    net_service_fee_amount: number;
    payment_count: number;
  }[];

  return rows.map((row) => ({
    tenantId: row.tenant_id,
    tenantDisplayName: row.tenant_display_name,
    tenantSlug: row.tenant_slug,
    netBaseAmount: row.net_base_amount,
    netCommissionAmount: row.net_commission_amount,
    netServiceFeeAmount: row.net_service_fee_amount,
    paymentCount: row.payment_count,
  }));
}
