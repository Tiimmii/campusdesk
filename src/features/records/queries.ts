import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { fetchStudentList } from "@/features/records/student-list-query";
import type { StudentListParams } from "@/features/records/filters";

export type {
  StudentRow,
  StudentListResult,
} from "@/features/records/student-list-query";

// Server-rendered initial page load only - once mounted, the client table
// takes over search/filter/pagination via use-student-list.ts, querying
// Supabase directly from the browser (see student-list-query.ts).
export async function listStudents(
  tenantId: string,
  params: StudentListParams,
) {
  const supabase = await createServerSupabaseClient();
  return fetchStudentList(supabase, tenantId, params);
}

export async function listActiveAcademicLevelOptions(tenantId: string) {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("academic_levels")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .neq("status", "archived")
    .order("sequence", { ascending: true });

  if (error) {
    throw new Error("STUDENT_RECORD_LEVEL_OPTIONS_FAILED");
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
    throw new Error("STUDENT_RECORD_DEPARTMENT_OPTIONS_FAILED");
  }

  return (data ?? []) as { id: string; name: string }[];
}

export async function getStudentAccountRequirement(
  tenantId: string,
): Promise<"required" | "optional" | "disabled"> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("tenants")
    .select("student_account_requirement")
    .eq("id", tenantId)
    .single();

  if (error) {
    throw new Error("STUDENT_ACCOUNT_REQUIREMENT_FAILED");
  }

  const requirement = data.student_account_requirement;
  return requirement === "required" ||
    requirement === "optional" ||
    requirement === "disabled"
    ? requirement
    : "optional";
}
