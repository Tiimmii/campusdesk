export type BroadcastCreditLedgerParams = {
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

export function parseBroadcastCreditLedgerParams(
  searchParams: Record<string, string | string[] | undefined> | undefined,
): BroadcastCreditLedgerParams {
  const getValue = (key: string) => firstValue(searchParams?.[key]);
  const page = parsePositiveInteger(getValue("page"), DEFAULT_PAGE);
  const requestedPageSize = parsePositiveInteger(
    getValue("pageSize"),
    DEFAULT_PAGE_SIZE,
  );

  return {
    page,
    pageSize: Math.min(requestedPageSize, MAX_PAGE_SIZE),
  };
}

export function broadcastCreditLedgerHref(
  tenantSlug: string,
  params: BroadcastCreditLedgerParams,
  overrides: Partial<BroadcastCreditLedgerParams> = {},
) {
  const nextParams = { ...params, ...overrides };
  const query = new URLSearchParams();

  if (nextParams.page > 1) {
    query.set("page", String(nextParams.page));
  }

  if (nextParams.pageSize !== DEFAULT_PAGE_SIZE) {
    query.set("pageSize", String(nextParams.pageSize));
  }

  const basePath = `/${tenantSlug}/broadcasts`;
  const queryString = query.toString();
  return queryString ? `${basePath}?${queryString}` : basePath;
}
