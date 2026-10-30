// Shared between the server-rendered initial load (queries.ts) and the
// client-side refetch used for search/filter/pagination (each section's
// use-academic-structure-list.ts hook usage). No "server-only" guard - must
// be importable from a "use client" file. RLS scopes every one of these
// identically regardless of which Supabase client (server or browser)
// issues the query.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { AcademicStructureListParams } from "@/features/academic-structure/filters";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type AcademicSessionRow = {
  id: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  status: string;
};

export type AcademicTermRow = {
  id: string;
  name: string;
  sequence: number;
  startDate: string | null;
  endDate: string | null;
  status: string;
  sessionId: string;
  sessionName: string | null;
};

export type AcademicLevelRow = {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  sequence: number;
  status: string;
};

export type LevelCategoryRow = {
  id: string;
  name: string;
  status: string;
};

export type DepartmentRow = {
  id: string;
  name: string;
  status: string;
};

export type SubjectRow = {
  id: string;
  name: string;
  status: string;
  departmentId: string | null;
  departmentName: string | null;
};

export type AcademicStructureListResult<T> = {
  rows: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

function sanitizeSearchTerm(search: string) {
  return search
    .replace(/[%_,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function paginationRange(params: AcademicStructureListParams) {
  const from = (params.page - 1) * params.pageSize;
  const to = from + params.pageSize - 1;
  return { from, to };
}

function toListResult<T>(
  rows: T[],
  totalCount: number,
  params: AcademicStructureListParams,
): AcademicStructureListResult<T> {
  return {
    rows,
    totalCount,
    page: params.page,
    pageSize: params.pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / params.pageSize)),
  };
}

export async function fetchAcademicSessions(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: AcademicStructureListParams,
): Promise<AcademicStructureListResult<AcademicSessionRow>> {
  const { from, to } = paginationRange(params);
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("academic_sessions")
    .select("id, name, start_date, end_date, status", { count: "exact" })
    .eq("tenant_id", tenantId)
    .order("start_date", { ascending: false, nullsFirst: false })
    .order("name", { ascending: true })
    .range(from, to);

  if (params.status !== "all") {
    query = query.eq("status", params.status);
  }

  if (search) {
    query = query.ilike("name", `%${search}%`);
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("ACADEMIC_STRUCTURE_SESSION_LIST_FAILED");
  }

  const rows = (data ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    startDate: row.start_date as string | null,
    endDate: row.end_date as string | null,
    status: row.status as string,
  }));

  return toListResult(rows, count ?? 0, params);
}

export async function fetchAcademicTerms(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: AcademicStructureListParams,
): Promise<AcademicStructureListResult<AcademicTermRow>> {
  const { from, to } = paginationRange(params);
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("academic_terms")
    .select(
      "id, name, sequence, start_date, end_date, status, session_id, academic_sessions ( name )",
      { count: "exact" },
    )
    .eq("tenant_id", tenantId)
    .order("sequence", { ascending: true })
    .range(from, to);

  if (params.status !== "all") {
    query = query.eq("status", params.status);
  }

  if (search) {
    query = query.ilike("name", `%${search}%`);
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("ACADEMIC_STRUCTURE_TERM_LIST_FAILED");
  }

  const rows = (
    (data ?? []) as unknown as Array<{
      id: string;
      name: string;
      sequence: number;
      start_date: string | null;
      end_date: string | null;
      status: string;
      session_id: string;
      academic_sessions: { name: string | null } | null;
    }>
  ).map((row) => ({
    id: row.id,
    name: row.name,
    sequence: row.sequence,
    startDate: row.start_date,
    endDate: row.end_date,
    status: row.status,
    sessionId: row.session_id,
    sessionName: row.academic_sessions?.name ?? null,
  }));

  return toListResult(rows, count ?? 0, params);
}

export async function fetchAcademicLevels(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: AcademicStructureListParams,
): Promise<AcademicStructureListResult<AcademicLevelRow>> {
  const { from, to } = paginationRange(params);
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("academic_levels")
    .select(
      "id, name, category_id, sequence, status, level_categories ( name )",
      { count: "exact" },
    )
    .eq("tenant_id", tenantId)
    .order("sequence", { ascending: true })
    .range(from, to);

  if (params.status !== "all") {
    query = query.eq("status", params.status);
  }

  if (params.categoryId) {
    query = query.eq("category_id", params.categoryId);
  }

  if (search) {
    query = query.ilike("name", `%${search}%`);
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("ACADEMIC_STRUCTURE_LEVEL_LIST_FAILED");
  }

  const rows = (
    (data ?? []) as unknown as Array<{
      id: string;
      name: string;
      category_id: string | null;
      sequence: number;
      status: string;
      level_categories: { name: string | null } | null;
    }>
  ).map((row) => ({
    id: row.id,
    name: row.name,
    categoryId: row.category_id,
    categoryName: row.level_categories?.name ?? null,
    sequence: row.sequence,
    status: row.status,
  }));

  return toListResult(rows, count ?? 0, params);
}

export async function fetchDepartments(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: AcademicStructureListParams,
): Promise<AcademicStructureListResult<DepartmentRow>> {
  const { from, to } = paginationRange(params);
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("departments")
    .select("id, name, status", { count: "exact" })
    .eq("tenant_id", tenantId)
    .order("name", { ascending: true })
    .range(from, to);

  if (params.status !== "all") {
    query = query.eq("status", params.status);
  }

  if (search) {
    query = query.ilike("name", `%${search}%`);
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("ACADEMIC_STRUCTURE_DEPARTMENT_LIST_FAILED");
  }

  const rows = (data ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    status: row.status as string,
  }));

  return toListResult(rows, count ?? 0, params);
}

export async function fetchSubjects(
  supabase: SupabaseClientLike,
  tenantId: string,
  params: AcademicStructureListParams,
): Promise<AcademicStructureListResult<SubjectRow>> {
  const { from, to } = paginationRange(params);
  const search = sanitizeSearchTerm(params.search);

  let query = supabase
    .from("subjects")
    .select("id, name, status, department_id, departments ( name )", {
      count: "exact",
    })
    .eq("tenant_id", tenantId)
    .order("name", { ascending: true })
    .range(from, to);

  if (params.status !== "all") {
    query = query.eq("status", params.status);
  }

  if (search) {
    query = query.ilike("name", `%${search}%`);
  }

  const { data, count, error } = await query;

  if (error) {
    throw new Error("ACADEMIC_STRUCTURE_SUBJECT_LIST_FAILED");
  }

  const rows = (
    (data ?? []) as unknown as Array<{
      id: string;
      name: string;
      status: string;
      department_id: string | null;
      departments: { name: string | null } | null;
    }>
  ).map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    departmentId: row.department_id,
    departmentName: row.departments?.name ?? null,
  }));

  return toListResult(rows, count ?? 0, params);
}

// Unpaginated on purpose - this feeds the small "manage categories" panel on
// the Levels section (a handful of rows per tenant, not a browsable listing)
// and the active-category dropdown/filter options.
export async function fetchLevelCategories(
  supabase: SupabaseClientLike,
  tenantId: string,
): Promise<LevelCategoryRow[]> {
  const { data, error } = await supabase
    .from("level_categories")
    .select("id, name, status")
    .eq("tenant_id", tenantId)
    .order("name", { ascending: true });

  if (error) {
    throw new Error("ACADEMIC_STRUCTURE_LEVEL_CATEGORY_LIST_FAILED");
  }

  return (data ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    status: row.status as string,
  }));
}
