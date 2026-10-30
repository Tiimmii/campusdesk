export const ACCESS_REQUEST_STATUSES = [
  "pending",
  "reviewing",
  "approved",
  "declined",
  "provisioned",
  "archived",
] as const;

export type AccessRequestStatus = (typeof ACCESS_REQUEST_STATUSES)[number];

export const ACCESS_REQUEST_DECISION_STATUSES = [
  "reviewing",
  "approved",
  "declined",
  "archived",
] as const;

export type AccessRequestDecisionStatus =
  (typeof ACCESS_REQUEST_DECISION_STATUSES)[number];

export type AccessRequestListParams = {
  search: string;
  status: AccessRequestStatus | "all";
  page: number;
  pageSize: number;
};

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function isAccessRequestStatus(
  value: string | undefined,
): value is AccessRequestStatus {
  return ACCESS_REQUEST_STATUSES.includes(value as AccessRequestStatus);
}

function parsePositiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number.parseInt(value ?? "", 10);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function statusLabel(status: AccessRequestStatus | string) {
  return status
    .split("_")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

export function parseAccessRequestListParams(
  searchParams:
    | URLSearchParams
    | Record<string, string | string[] | undefined>
    | undefined,
): AccessRequestListParams {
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
    status: isAccessRequestStatus(statusValue) ? statusValue : "all",
    page,
    pageSize: Math.min(requestedPageSize, MAX_PAGE_SIZE),
  };
}

export function accessRequestListHref(
  params: AccessRequestListParams,
  overrides: Partial<AccessRequestListParams> = {},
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
  return queryString
    ? `/platform/access-requests?${queryString}`
    : "/platform/access-requests";
}

export function resetAccessRequestListParams(): AccessRequestListParams {
  return {
    search: "",
    status: "all",
    page: DEFAULT_PAGE,
    pageSize: DEFAULT_PAGE_SIZE,
  };
}
