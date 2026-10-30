import "server-only";

import { createServerSupabaseClient } from "@/lib/supabase/server";

// Story 12.5 (Unified Approvals Worklist): a small, purpose-built shape for
// the worklist page - not the full AssessmentRow from assessment-list-
// query.ts, which carries far more than this page ever needs, and is built
// for CLIENT-side calls (a browser Supabase client, for the assessment
// workspace's own refetch-after-mutation needs) - this is a Server
// Component page's initial fetch instead, matching custom-roles-queries.ts's
// own established server-query pattern.
//
// RLS (assessments_select_permitted) already scopes this to what the
// viewer can see; the worklist page's own gate on
// examinations.assessment.approve AND .read (not just successful read
// access) is what actually restricts this to reviewers - see that story's
// Dev Notes.
export type PendingAssessmentReview = {
  id: string;
  title: string;
  submittedByName: string | null;
  submittedAt: string;
};

type PendingAssessmentReviewRawRow = {
  id: string;
  title: string;
  updated_at: string;
  user_profiles: { display_name: string } | null;
};

// Code review fix: previously fell back to [] on a query error, which is
// indistinguishable from "nothing pending" - for a page whose entire
// purpose is guaranteeing nothing is missed, that's a materially worse
// failure mode than a catalog silently rendering empty. `null` means
// "couldn't load" - the page renders a distinct notice instead.
export async function listPendingAssessmentReviews(
  tenantId: string,
): Promise<PendingAssessmentReview[] | null> {
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase
    .from("assessments")
    .select("id, title, updated_at, user_profiles(display_name)")
    .eq("tenant_id", tenantId)
    .eq("review_status", "pending_review")
    .order("updated_at", { ascending: false });

  if (error) {
    console.error(
      "[pending-assessment-reviews-query] listPendingAssessmentReviews failed:",
      error,
    );
    return null;
  }

  return ((data ?? []) as unknown as PendingAssessmentReviewRawRow[]).map(
    (row) => ({
      id: row.id,
      title: row.title,
      submittedByName: row.user_profiles?.display_name ?? null,
      submittedAt: row.updated_at,
    }),
  );
}
