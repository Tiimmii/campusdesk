// Mirrors src/features/records/filters.ts's StudentListParams shape,
// adapted for the balances list. No "sort" field - order is fixed
// alphabetical by last_name/first_name (see the story's Resolved Decision 8).
export type BalanceListParams = {
  search: string;
  status: string;
  departmentId: string;
  academicLevelId: string;
  balanceStatus: string;
  page: number;
  pageSize: number;
};

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function parsePositiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number.parseInt(value ?? "", 10);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function parseBalanceListParams(
  searchParams: Record<string, string | string[] | undefined> | undefined,
): BalanceListParams {
  const getValue = (key: string) => firstValue(searchParams?.[key]);

  const search = (getValue("search") ?? "").trim().slice(0, 80);
  const status = (getValue("status") ?? "all").trim().slice(0, 40);
  const departmentId = (getValue("departmentId") ?? "all").trim().slice(0, 60);
  const academicLevelId = (getValue("academicLevelId") ?? "all")
    .trim()
    .slice(0, 60);
  const balanceStatus = (getValue("balanceStatus") ?? "all")
    .trim()
    .slice(0, 40);
  const page = parsePositiveInteger(getValue("page"), DEFAULT_PAGE);
  const requestedPageSize = parsePositiveInteger(
    getValue("pageSize"),
    DEFAULT_PAGE_SIZE,
  );

  return {
    search,
    status: status || "all",
    departmentId: departmentId || "all",
    academicLevelId: academicLevelId || "all",
    balanceStatus: balanceStatus || "all",
    page,
    pageSize: Math.min(requestedPageSize, MAX_PAGE_SIZE),
  };
}

export function balanceListHref(
  tenantSlug: string,
  params: BalanceListParams,
  overrides: Partial<BalanceListParams> = {},
) {
  const nextParams = { ...params, ...overrides };
  const query = new URLSearchParams();

  if (nextParams.search) {
    query.set("search", nextParams.search);
  }

  if (nextParams.status !== "all") {
    query.set("status", nextParams.status);
  }

  if (nextParams.departmentId !== "all") {
    query.set("departmentId", nextParams.departmentId);
  }

  if (nextParams.academicLevelId !== "all") {
    query.set("academicLevelId", nextParams.academicLevelId);
  }

  if (nextParams.balanceStatus !== "all") {
    query.set("balanceStatus", nextParams.balanceStatus);
  }

  if (nextParams.page > 1) {
    query.set("page", String(nextParams.page));
  }

  if (nextParams.pageSize !== DEFAULT_PAGE_SIZE) {
    query.set("pageSize", String(nextParams.pageSize));
  }

  const basePath = `/${tenantSlug}/finance/balances`;
  const queryString = query.toString();
  return queryString ? `${basePath}?${queryString}` : basePath;
}
