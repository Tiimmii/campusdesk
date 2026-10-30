import {
  isAcademicStructureSection,
  type AcademicStructureSection,
} from "@/features/academic-structure/constants";

export type AcademicStructureListParams = {
  section: AcademicStructureSection;
  search: string;
  status: string;
  // Only meaningful for the "levels" section (filter by level_categories.id);
  // other sections ignore it. "" means no filter, matching status's "all".
  categoryId: string;
  page: number;
  pageSize: number;
};

const DEFAULT_SECTION: AcademicStructureSection = "sessions";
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

export function parseAcademicStructureListParams(
  searchParams: Record<string, string | string[] | undefined> | undefined,
): AcademicStructureListParams {
  const getValue = (key: string) => firstValue(searchParams?.[key]);

  const sectionValue = getValue("section");
  const search = (getValue("search") ?? "").trim().slice(0, 80);
  const status = (getValue("status") ?? "all").trim().slice(0, 40);
  const categoryId = (getValue("categoryId") ?? "").trim().slice(0, 40);
  const page = parsePositiveInteger(getValue("page"), DEFAULT_PAGE);
  const requestedPageSize = parsePositiveInteger(
    getValue("pageSize"),
    DEFAULT_PAGE_SIZE,
  );

  return {
    section: isAcademicStructureSection(sectionValue)
      ? sectionValue
      : DEFAULT_SECTION,
    search,
    status: status || "all",
    categoryId,
    page,
    pageSize: Math.min(requestedPageSize, MAX_PAGE_SIZE),
  };
}

export function academicStructureListHref(
  tenantSlug: string,
  params: AcademicStructureListParams,
  overrides: Partial<AcademicStructureListParams> = {},
) {
  const nextParams = { ...params, ...overrides };
  const query = new URLSearchParams();

  if (nextParams.section !== DEFAULT_SECTION) {
    query.set("section", nextParams.section);
  }

  if (nextParams.search) {
    query.set("search", nextParams.search);
  }

  if (nextParams.status !== "all") {
    query.set("status", nextParams.status);
  }

  if (nextParams.categoryId) {
    query.set("categoryId", nextParams.categoryId);
  }

  if (nextParams.page > 1) {
    query.set("page", String(nextParams.page));
  }

  if (nextParams.pageSize !== DEFAULT_PAGE_SIZE) {
    query.set("pageSize", String(nextParams.pageSize));
  }

  const basePath = `/${tenantSlug}/academic-structure`;
  const queryString = query.toString();
  return queryString ? `${basePath}?${queryString}` : basePath;
}

export function withEditParam(href: string, id: string | null) {
  if (!id) {
    return href;
  }

  return href.includes("?") ? `${href}&edit=${id}` : `${href}?edit=${id}`;
}

export function academicStructureSectionHref(
  tenantSlug: string,
  section: AcademicStructureSection,
) {
  const query = section === DEFAULT_SECTION ? "" : `?section=${section}`;
  return `/${tenantSlug}/academic-structure${query}`;
}
