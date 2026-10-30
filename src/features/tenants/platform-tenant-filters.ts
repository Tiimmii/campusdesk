// Story 9.4: mirrors src/features/access-requests/platform-filters.ts's exact
// shape - the established convention for an Platform platform-level list page.

export const TENANT_STATUSES = [
  "setup",
  "active",
  "suspended",
  "archived",
] as const;

export type TenantStatusFilter = (typeof TENANT_STATUSES)[number];

export type PlatformTenantListParams = {
  search: string;
  status: TenantStatusFilter | "all";
  page: number;
  pageSize: number;
};

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function isTenantStatus(
  value: string | undefined,
): value is TenantStatusFilter {
  return TENANT_STATUSES.includes(value as TenantStatusFilter);
}

function parsePositiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number.parseInt(value ?? "", 10);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function tenantStatusLabel(status: string) {
  return `${status.charAt(0).toUpperCase()}${status.slice(1)}`;
}

export function parsePlatformTenantListParams(
  searchParams:
    | URLSearchParams
    | Record<string, string | string[] | undefined>
    | undefined,
): PlatformTenantListParams {
  const getValue = (key: string) => {
    if (searchParams instanceof URLSearchParams) {
      return searchParams.get(key) ?? undefined;
    }

    return firstValue(searchParams?.[key]);
  };

  const search = (getValue("search") ?? "").trim().slice(0, 80);
  const statusValue = getValue("status");
  const page = parsePositiveInteger(getValue("page"), DEFAULT_PAGE);
  const requestedPageSize = parsePositiveInteger(
    getValue("pageSize"),
    DEFAULT_PAGE_SIZE,
  );

  return {
    search,
    status: isTenantStatus(statusValue) ? statusValue : "all",
    page,
    pageSize: Math.min(requestedPageSize, MAX_PAGE_SIZE),
  };
}

export function platformTenantListHref(
  params: PlatformTenantListParams,
  overrides: Partial<PlatformTenantListParams> = {},
) {
  const nextParams = { ...params, ...overrides };
  const query = new URLSearchParams();

  if (nextParams.search) {
    query.set("search", nextParams.search);
  }

  if (nextParams.status !== "all") {
    query.set("status", nextParams.status);
  }

  if (nextParams.page > 1) {
    query.set("page", String(nextParams.page));
  }

  if (nextParams.pageSize !== DEFAULT_PAGE_SIZE) {
    query.set("pageSize", String(nextParams.pageSize));
  }

  const queryString = query.toString();
  return queryString ? `/platform/tenants?${queryString}` : "/platform/tenants";
}

export function resetPlatformTenantListParams(): PlatformTenantListParams {
  return {
    search: "",
    status: "all",
    page: DEFAULT_PAGE,
    pageSize: DEFAULT_PAGE_SIZE,
  };
}
