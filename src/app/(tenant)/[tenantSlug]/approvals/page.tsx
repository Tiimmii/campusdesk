import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { AssessmentReviewWorklistControls } from "@/features/examinations/components/assessment-review-worklist-controls";
import { listPendingAssessmentReviews } from "@/features/examinations/pending-assessment-reviews-query";
import { CustomRoleResolutionControls } from "@/features/custom-roles/components/custom-role-resolution-controls";
import { listPendingRoleApprovalRequests } from "@/features/custom-roles/custom-roles-queries";

function ApprovalsFallback() {
  return <PageContentSkeleton />;
}

function TenantAccessUnavailable() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Access unavailable
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Workspace access is not ready.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Your account is authenticated, but this workspace is not available for
        your profile.
      </p>
    </section>
  );
}

function TenantSuspendedState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Workspace suspended
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        This school workspace is suspended.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Protected school operations are unavailable until Platform reactivates this
        workspace.
      </p>
    </section>
  );
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// Story 12.5 (Unified Approvals Worklist): a shared display shape both
// sources are mapped into for one combined, sorted list - the underlying
// data/decision logic stays separate per type, this is purely a display-
// layer merge. `href` still links out to each type's own native page (kept
// alongside the inline actions below, per explicit user request) - the
// inline controls are a second entry point, not a replacement for it.
type WorklistItem =
  | {
      kind: "role_proposal";
      id: string;
      title: string;
      requestedByName: string | null;
      requestedAt: string;
      href: string;
      action: string;
      isOwnProposal: boolean;
      blockedByActiveAssignees: boolean;
    }
  | {
      kind: "assessment_review";
      id: string;
      title: string;
      requestedByName: string | null;
      requestedAt: string;
      href: string;
    };

const KIND_LABELS: Record<WorklistItem["kind"], string> = {
  role_proposal: "Role proposal",
  assessment_review: "Assessment review",
};

async function ApprovalsPageContent({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  await connection();
  const { tenantSlug } = await params;

  const context = await resolveTenantContextBySlug(tenantSlug, {
    allowSetupTenant: true,
    allowSuspendedTenant: true,
  });

  if (!context.ok) {
    return <TenantAccessUnavailable />;
  }

  if (context.data.tenant.status === "suspended") {
    return <TenantSuspendedState />;
  }

  const tenantId = context.data.tenant.id;

  // Story 12.1/12.4: reuses /permissions' own exact gate - do not invent a
  // new one.
  const canSeeRoleProposals =
    context.data.activeModuleSlugs.includes("custom_role_templates") &&
    context.data.membership.permissionCodes.includes("custom_role.manage");

  // Code review fix: requires BOTH .approve and .read, not .approve alone.
  // The underlying assessments_select_permitted RLS policy (000060) already
  // requires .read regardless of .approve - built-in school_administrator/
  // hod always hold both together, but Epic 12's own custom-role feature
  // now lets a tenant grant .approve without .read, which would otherwise
  // pass this gate and then silently get zero rows back from RLS.
  const canSeeAssessmentReviews =
    context.data.activeModuleSlugs.includes("examinations") &&
    context.data.membership.permissionCodes.includes(
      "examinations.assessment.approve",
    ) &&
    context.data.membership.permissionCodes.includes(
      "examinations.assessment.read",
    );

  // Code review fix (AC4): a viewer eligible for NEITHER source doesn't get
  // an empty state - the page isn't shown at all, matching /permissions'
  // own TenantAccessUnavailable treatment for !canRead.
  if (!canSeeRoleProposals && !canSeeAssessmentReviews) {
    return <TenantAccessUnavailable />;
  }

  const [pendingRoleProposals, pendingAssessmentReviewsResult] =
    await Promise.all([
      canSeeRoleProposals
        ? listPendingRoleApprovalRequests(tenantId, tenantSlug)
        : Promise.resolve([]),
      canSeeAssessmentReviews
        ? listPendingAssessmentReviews(tenantId)
        : Promise.resolve([]),
    ]);

  // Code review fix: listPendingAssessmentReviews returns null on a genuine
  // query failure (not []), so a real outage doesn't silently render as
  // "nothing pending" - surfaced as a distinct inline notice below rather
  // than conflated with the merged list.
  const assessmentReviewsFailed =
    canSeeAssessmentReviews && pendingAssessmentReviewsResult === null;
  const pendingAssessmentReviews = pendingAssessmentReviewsResult ?? [];

  const items: WorklistItem[] = [
    ...pendingRoleProposals.map((request): WorklistItem => {
      // 'edit'/'delete' proposals carry no name in proposedState (Story
      // 12.3's own Scope Decision #4) - /permissions resolves those against
      // the tenant's own custom roles list; this page doesn't fetch that
      // list too just to duplicate a title already shown correctly there,
      // so it falls back to an action-specific generic label instead.
      const fallbackTitle =
        request.action === "edit"
          ? "A custom role edit proposal"
          : request.action === "delete"
            ? "A custom role deletion proposal"
            : "A custom role proposal";

      return {
        kind: "role_proposal",
        id: request.id,
        title: request.proposedState.name ?? fallbackTitle,
        requestedByName: request.proposedByName,
        requestedAt: request.createdAt,
        href: `/${tenantSlug}/permissions`,
        action: request.action,
        isOwnProposal: request.proposedBy === context.data.actor.profileId,
        blockedByActiveAssignees:
          request.action === "delete" && request.activeAssigneeCount > 0,
      };
    }),
    ...pendingAssessmentReviews.map(
      (review): WorklistItem => ({
        kind: "assessment_review",
        id: review.id,
        title: review.title,
        requestedByName: review.submittedByName,
        requestedAt: review.submittedAt,
        href: `/${tenantSlug}/examinations/assessments`,
      }),
    ),
  ].sort(
    (a, b) =>
      new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime(),
  );

  return (
    <section className="mx-auto w-full max-w-4xl space-y-8 px-6 py-10 lg:px-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-normal text-primary">
            School configuration
          </p>
          <h1 className="text-3xl font-semibold tracking-normal">Approvals</h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Everything currently awaiting your sign-off, in one place.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href={`/${tenantSlug}`}>Back to settings</Link>
        </Button>
      </div>

      {assessmentReviewsFailed ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          Couldn&apos;t load pending assessment reviews - refresh to try again.
          Anything below is still accurate.
        </p>
      ) : null}

      {items.length === 0 ? (
        <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
          Nothing is waiting on your approval right now.
        </p>
      ) : (
        <ul className="grid gap-3">
          {items.map((item) => (
            <li
              className="flex flex-col gap-3 rounded-lg border bg-card p-4"
              key={`${item.kind}-${item.id}`}
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <p className="text-sm font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground">
                    Requested by {item.requestedByName ?? "someone"} on{" "}
                    {formatDate(item.requestedAt)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <Badge
                    className="uppercase tracking-normal"
                    variant="outline"
                  >
                    {KIND_LABELS[item.kind]}
                  </Badge>
                  <Button asChild size="sm" variant="outline">
                    <Link href={item.href}>View</Link>
                  </Button>
                </div>
              </div>

              <div className="flex items-center gap-2 border-t pt-3">
                {item.kind === "role_proposal" ? (
                  item.isOwnProposal ? (
                    <span className="text-xs text-muted-foreground">
                      Awaiting another admin&apos;s review
                    </span>
                  ) : (
                    <CustomRoleResolutionControls
                      action={item.action}
                      approvalRequestId={item.id}
                      blockedByActiveAssignees={item.blockedByActiveAssignees}
                      roleName={item.title}
                      tenantId={tenantId}
                      tenantSlug={tenantSlug}
                    />
                  )
                ) : (
                  <AssessmentReviewWorklistControls
                    assessmentId={item.id}
                    assessmentTitle={item.title}
                    expectedUpdatedAt={item.requestedAt}
                    tenantId={tenantId}
                    tenantSlug={tenantSlug}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function ApprovalsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<ApprovalsFallback />}>
      <ApprovalsPageContent params={params} />
    </Suspense>
  );
}
