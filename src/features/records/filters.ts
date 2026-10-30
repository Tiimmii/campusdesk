export type SortOrder = "recent" | "alphabetical";

export type StudentListParams = {
  search: string;
  status: string;
  departmentId: string;
  academicLevelId: string;
  sort: SortOrder;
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

export function parseStudentListParams(
  searchParams: Record<string, string | string[] | undefined> | undefined,
): StudentListParams {
  const getValue = (key: string) => firstValue(searchParams?.[key]);

  const search = (getValue("search") ?? "").trim().slice(0, 80);
  const status = (getValue("status") ?? "all").trim().slice(0, 40);
  const departmentId = (getValue("departmentId") ?? "all").trim().slice(0, 60);
  const academicLevelId = (getValue("academicLevelId") ?? "all")
    .trim()
    .slice(0, 60);
  const sort: SortOrder =
    getValue("sort") === "alphabetical" ? "alphabetical" : "recent";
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
    sort,
    page,
    pageSize: Math.min(requestedPageSize, MAX_PAGE_SIZE),
  };
}

export function studentListHref(
  tenantSlug: string,
  params: StudentListParams,
  overrides: Partial<StudentListParams> = {},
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

  if (nextParams.sort !== "recent") {
    query.set("sort", nextParams.sort);
  }

  if (nextParams.page > 1) {
    query.set("page", String(nextParams.page));
  }

  if (nextParams.pageSize !== DEFAULT_PAGE_SIZE) {
    query.set("pageSize", String(nextParams.pageSize));
  }

  const basePath = `/${tenantSlug}/records/students`;
  const queryString = query.toString();
  return queryString ? `${basePath}?${queryString}` : basePath;
}

export function withEditParam(href: string, id: string | null) {
  if (!id) {
    return href;
  }

  return href.includes("?") ? `${href}&edit=${id}` : `${href}?edit=${id}`;
}
