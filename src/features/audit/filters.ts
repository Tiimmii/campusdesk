// Shared between the tenant-scoped (/[tenantSlug]/audit) and Platform-scoped
// (/platform/audit) audit log views - mirrors
// src/features/access-requests/platform-filters.ts's params/href/reset shape,
// widened to AC1's 7 filter dimensions (actor, action, module, entity,
// tenant, date range, outcome). No "server-only" guard - must be
// importable from "use client" code (the interactive table hook) - this is
// why AUDIT_OUTCOME_VALUES is defined locally rather than imported from
// src/lib/audit/events.ts, which has its own "server-only" guard. The
// values mirror audit_events' own outcome CHECK constraint exactly
// (000001_platform_foundation.sql) - a small, DB-enforced, stable set.
export const AUDIT_OUTCOME_VALUES = [
  "success",
  "failure",
  "denied",
  "pending",
] as const;

export type AuditOutcome = (typeof AUDIT_OUTCOME_VALUES)[number];

export type AuditLogListParams = {
  // Actor name/email search - free text rather than a dropdown, since the
  // set of actors is unbounded and a name/email is what an investigator
  // actually knows going in.
  search: string;
  // "all" or a specific action string. Populated dynamically from distinct
  // values actually present in the table (see queries.ts) - not from the
  // AUDIT_ACTIONS TS constant, which is known to be incomplete (SQL-side
  // RPCs write actions never added to that map).
  action: string;
  // "all", "platform" (module_id is null), or a modules.id uuid.
  moduleId: string;
  // "all" or a specific entity_type string.
  entityType: string;
  // Optional exact entity_id uuid, for a precise "show me everything about
  // this one record" lookup on top of the entityType dropdown.
  entityId: string;
  // Platform scope only - "all" or a specific tenants.id uuid. Always "all"
  // (and hidden) on the tenant-scoped page, which has nothing else to show.
  tenantId: string;
  outcome: AuditOutcome | "all";
  // ISO date strings (yyyy-mm-dd from <input type="date">), inclusive.
  dateFrom: string;
  dateTo: string;
  page: number;
  pageSize: number;
};

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
// Code review fix (Edge Case Hunter): page had no upper bound, letting a
// huge ?page= value force a very large Postgres OFFSET in range().
const MAX_PAGE = 10_000;
export const MAX_SEARCH_LENGTH = 120;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function parsePositiveInteger(
  value: string | undefined,
  fallback: number,
  max = Number.MAX_SAFE_INTEGER,
) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= max
    ? parsed
    : fallback;
}

function isValidOutcome(value: string | undefined): value is AuditOutcome {
  return (AUDIT_OUTCOME_VALUES as readonly string[]).includes(value ?? "");
}

// yyyy-mm-dd only - matches <input type="date">'s own value format, and
// rejects anything else rather than passing an unvalidated string into a
// Postgres timestamptz comparison.
function isValidDateString(value: string | undefined): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

// Code review fix (Edge Case Hunter, 3 findings): moduleId/entityId/
// tenantId all flow into a Supabase .eq() against a uuid column
// (audit-log-query.ts). A malformed value (e.g. a hand-edited URL) sent
// straight through as a non-uuid string makes Postgres reject the query
// with an invalid-input-syntax error, which the server-rendered initial
// load has no try/catch around - crashing the page. Validating here, at
// the one place every param value passes through, means an invalid value
// degrades to "all" (the same as if it were never supplied) instead of
// reaching the database at all.
function isValidUuid(value: string | undefined): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function parseAuditLogListParams(
  searchParams:
    | URLSearchParams
    | Record<string, string | string[] | undefined>
    | undefined,
): AuditLogListParams {
  const getValue = (key: string) => {
    if (searchParams instanceof URLSearchParams) {
      return searchParams.get(key) ?? undefined;
    }
    return firstValue(searchParams?.[key]);
  };

  const outcomeValue = getValue("outcome");
  const dateFromValue = getValue("dateFrom");
  const dateToValue = getValue("dateTo");
  const moduleIdValue = getValue("moduleId");
  const entityIdValue = (getValue("entityId") ?? "").trim().slice(0, 36);
  const tenantIdValue = getValue("tenantId");

  return {
    search: (getValue("search") ?? "").trim().slice(0, MAX_SEARCH_LENGTH),
    action: getValue("action") ?? "all",
    moduleId:
      moduleIdValue === "platform" || isValidUuid(moduleIdValue)
        ? moduleIdValue
        : "all",
    entityType: getValue("entityType") ?? "all",
    entityId: isValidUuid(entityIdValue) ? entityIdValue : "",
    tenantId: isValidUuid(tenantIdValue) ? tenantIdValue : "all",
    outcome: isValidOutcome(outcomeValue) ? outcomeValue : "all",
    dateFrom: isValidDateString(dateFromValue) ? dateFromValue : "",
    dateTo: isValidDateString(dateToValue) ? dateToValue : "",
    page: parsePositiveInteger(getValue("page"), DEFAULT_PAGE, MAX_PAGE),
    pageSize: Math.min(
      parsePositiveInteger(getValue("pageSize"), DEFAULT_PAGE_SIZE),
      MAX_PAGE_SIZE,
    ),
  };
}

export function auditLogListHref(
  basePath: string,
  params: AuditLogListParams,
  overrides: Partial<AuditLogListParams> = {},
) {
  const next = { ...params, ...overrides };
  const query = new URLSearchParams();

  if (next.search) query.set("search", next.search);
  if (next.action !== "all") query.set("action", next.action);
  if (next.moduleId !== "all") query.set("moduleId", next.moduleId);
  if (next.entityType !== "all") query.set("entityType", next.entityType);
  if (next.entityId) query.set("entityId", next.entityId);
  if (next.tenantId !== "all") query.set("tenantId", next.tenantId);
  if (next.outcome !== "all") query.set("outcome", next.outcome);
  if (next.dateFrom) query.set("dateFrom", next.dateFrom);
  if (next.dateTo) query.set("dateTo", next.dateTo);
  if (next.page > 1) query.set("page", String(next.page));
  if (next.pageSize !== DEFAULT_PAGE_SIZE) {
    query.set("pageSize", String(next.pageSize));
  }

  const queryString = query.toString();
  return queryString ? `${basePath}?${queryString}` : basePath;
}

export function resetAuditLogListParams(): AuditLogListParams {
  return {
    search: "",
    action: "all",
    moduleId: "all",
    entityType: "all",
    entityId: "",
    tenantId: "all",
    outcome: "all",
    dateFrom: "",
    dateTo: "",
    page: DEFAULT_PAGE,
    pageSize: DEFAULT_PAGE_SIZE,
  };
}
