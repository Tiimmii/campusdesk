import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  fetchAcademicSessions,
  fetchAcademicTerms,
  fetchAcademicLevels,
  fetchDepartments,
  fetchSubjects,
  fetchLevelCategories,
} from "@/features/academic-structure/academic-structure-list-query";
import type { AcademicStructureListParams } from "@/features/academic-structure/filters";

export type {
  AcademicSessionRow,
  AcademicTermRow,
  AcademicLevelRow,
  DepartmentRow,
  SubjectRow,
  LevelCategoryRow,
  AcademicStructureListResult,
} from "@/features/academic-structure/academic-structure-list-query";

// Server-rendered initial page loads only - once mounted, each section's
// client table takes over search/filter/pagination via its
// use-academic-structure-list.ts hook, querying Supabase directly from the
// browser (see academic-structure-list-query.ts).
export async function listAcademicSessions(
  tenantId: string,
  params: AcademicStructureListParams,
) {
  const supabase = await createServerSupabaseClient();
  return fetchAcademicSessions(supabase, tenantId, params);
}

export async function listAcademicTerms(
  tenantId: string,
  params: AcademicStructureListParams,
) {
  const supabase = await createServerSupabaseClient();
  return fetchAcademicTerms(supabase, tenantId, params);
}

export async function listAcademicLevels(
  tenantId: string,
  params: AcademicStructureListParams,
) {
  const supabase = await createServerSupabaseClient();
  return fetchAcademicLevels(supabase, tenantId, params);
}

export async function listDepartments(
  tenantId: string,
  params: AcademicStructureListParams,
) {
  const supabase = await createServerSupabaseClient();
  return fetchDepartments(supabase, tenantId, params);
}

export async function listSubjects(
  tenantId: string,
  params: AcademicStructureListParams,
) {
  const supabase = await createServerSupabaseClient();
  return fetchSubjects(supabase, tenantId, params);
}

export async function listActiveAcademicSessionOptions(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("academic_sessions")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .neq("status", "archived")
    .order("start_date", { ascending: false, nullsFirst: false });

  if (error) {
    throw new Error("ACADEMIC_STRUCTURE_SESSION_OPTIONS_FAILED");
  }

  return (data ?? []) as { id: string; name: string }[];
}

export async function listActiveDepartmentOptions(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("departments")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .neq("status", "archived")
    .order("name", { ascending: true });

  if (error) {
    throw new Error("ACADEMIC_STRUCTURE_DEPARTMENT_OPTIONS_FAILED");
  }

  return (data ?? []) as { id: string; name: string }[];
}

export async function listLevelCategories(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  return fetchLevelCategories(supabase, tenantId);
}

// S17-1: simple dropdown-option lists for the attendance recording picker
// (and any future caller needing the same lightweight shape) - same
// pattern as listActiveDepartmentOptions above, just for the two other
// tables that didn't have one yet.
export async function listActiveAcademicLevelOptions(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("academic_levels")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .neq("status", "archived")
    .order("sequence", { ascending: true });

  if (error) {
    throw new Error("ACADEMIC_STRUCTURE_LEVEL_OPTIONS_FAILED");
  }

  return (data ?? []) as { id: string; name: string }[];
}

export async function listActiveSubjectOptions(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("subjects")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .neq("status", "archived")
    .order("name", { ascending: true });

  if (error) {
    throw new Error("ACADEMIC_STRUCTURE_SUBJECT_OPTIONS_FAILED");
  }

  return (data ?? []) as { id: string; name: string }[];
}
