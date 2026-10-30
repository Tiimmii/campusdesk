import "server-only";

import { createServiceRoleSupabaseClient } from "@/lib/supabase/service-role";
import type { RequestAccessInput } from "@/features/access-requests/schemas";

export type CreateAccessRequestInput = RequestAccessInput & {
  sourceMetadata: Record<string, unknown>;
};

export type CreatedAccessRequest = {
  id: string;
};

export async function createAccessRequest(
  input: CreateAccessRequestInput,
): Promise<CreatedAccessRequest> {
  const supabase = createServiceRoleSupabaseClient();
  const { data, error } = await supabase
    .from("access_requests")
    .insert({
      school_name: input.schoolName,
      contact_name: input.contactPerson,
      contact_email: input.email,
      contact_phone: input.phone || null,
      school_type: input.schoolType,
      estimated_student_count: input.estimatedStudentCount,
      modules_of_interest: input.modulesOfInterest,
      status: "pending",
      source_metadata: input.sourceMetadata,
    })
    .select("id")
    .single();

  if (error || !data?.id) {
    throw new Error("REQUEST_ACCESS_PERSISTENCE_FAILED");
  }

  return {
    id: data.id as string,
  };
}
