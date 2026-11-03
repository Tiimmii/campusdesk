"use server";

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";

export type PersonHit = {
  id: string;
  kind: "Student" | "Staff" | "Guardian";
  name: string;
  detail: string | null;
  href: string;
};

// Same sanitising as the records list queries: PostgREST's or() filter
// treats these characters as syntax.
function clean(term: string) {
  return term
    .replace(/[%_,()*:."\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

// Command palette people search. Every query runs as the viewer, so RLS
// decides who they can find; the permission checks only skip tables the
// viewer could never read anyway.
export async function searchPeople(
  tenantSlug: string,
  rawTerm: string,
): Promise<PersonHit[]> {
  const term = clean(rawTerm);
  if (term.length < 2) return [];

  const context = await resolveTenantContextBySlug(tenantSlug);
  if (!context.ok) return [];
  const { tenant, membership } = context.data;
  const can = (...codes: string[]) =>
    codes.some((code) => membership.permissionCodes.includes(code));
  const supabase = await createServerSupabaseClient();
  const base = `/${tenant.slug}/records`;
  // "ada obi" should find Ada Obi: query on the longest word, then keep rows
  // whose text contains every word.
  const words = term.toLowerCase().split(" ");
  const like = `%${[...words].sort((a, b) => b.length - a.length)[0]}%`;
  const matchesAll = (...parts: (string | null)[]) => {
    const text = parts.filter(Boolean).join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  };

  const [students, staff, guardians] = await Promise.all([
    can("records.student.read", "records.student.manage")
      ? supabase
          .from("students")
          .select("id, first_name, last_name, admission_number")
          .eq("tenant_id", tenant.id)
          .or(
            `first_name.ilike.${like},last_name.ilike.${like},admission_number.ilike.${like}`,
          )
          .limit(6)
      : null,
    can("records.staff.read", "records.staff.manage")
      ? supabase
          .from("staff")
          .select("id, display_name, email")
          .eq("tenant_id", tenant.id)
          .is("deleted_at", null)
          .or(`display_name.ilike.${like},email.ilike.${like}`)
          .limit(4)
      : null,
    can("records.guardian.read", "records.guardian.manage")
      ? supabase
          .from("guardians")
          .select("id, first_name, last_name, email")
          .eq("tenant_id", tenant.id)
          .or(
            `first_name.ilike.${like},last_name.ilike.${like},email.ilike.${like}`,
          )
          .limit(4)
      : null,
  ]);

  const hits: PersonHit[] = [];
  for (const row of students?.data ?? []) {
    const name = `${row.first_name} ${row.last_name}`;
    hits.push({
      id: `student-${row.id}`,
      kind: "Student",
      name,
      detail: row.admission_number,
      // The list search matches one column at a time, so a full name would
      // find nothing; the admission number (or surname) lands on the row.
      href: `${base}/students?search=${encodeURIComponent(row.admission_number ?? row.last_name)}`,
    });
  }
  for (const row of staff?.data ?? []) {
    const name = row.display_name ?? row.email ?? "Staff member";
    hits.push({
      id: `staff-${row.id}`,
      kind: "Staff",
      name,
      detail: row.email,
      href: `${base}/staff?search=${encodeURIComponent(row.email ?? name)}`,
    });
  }
  for (const row of guardians?.data ?? []) {
    const name = `${row.first_name} ${row.last_name}`;
    hits.push({
      id: `guardian-${row.id}`,
      kind: "Guardian",
      name,
      detail: row.email,
      href: `${base}/guardians?search=${encodeURIComponent(row.email ?? row.last_name)}`,
    });
  }
  return hits.filter((hit) => matchesAll(hit.name, hit.detail));
}
