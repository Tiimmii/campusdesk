import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import { QuestionBankWorkspace } from "@/features/examinations/components/question-bank-workspace";
import {
  ModuleDisabledState,
  TenantAccessUnavailable,
  TenantSuspendedState,
} from "@/features/examinations/components/examinations-page-states";
import {
  listExaminationAcademicOptions,
  listQuestionBanks,
} from "@/features/examinations/examination-queries";

function QuestionBanksPageFallback() {
  // The top progress bar (NextTopLoader, root layout) is the primary loading
  // signal - this neutral skeleton only exists to avoid a blank content flash
  // between the shell rendering and real content arriving.
  return <PageContentSkeleton />;
}

async function QuestionBanksPageContent({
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

  const permissionCodes = context.data.membership.permissionCodes;
  const examinationsModuleActive =
    context.data.activeModuleSlugs.includes("examinations");
  const canRead = permissionCodes.includes("examinations.question_bank.read");
  const canManage = permissionCodes.includes(
    "examinations.question_bank.manage",
  );
  // Override authority for editing/archiving/deleting someone else's
  // question bank or question - the union the user confirmed ("HODs, ICT
  // guys, and School Admin"), matching has_question_bank_edit_authority's
  // exact permission check.
  const canApprove = permissionCodes.includes(
    "examinations.assessment.approve",
  );
  const canSupportSessions = permissionCodes.includes(
    "examinations.assessment_session.support",
  );

  if (!canRead) {
    return <TenantAccessUnavailable />;
  }

  if (!examinationsModuleActive) {
    return <ModuleDisabledState />;
  }

  const tenantId = context.data.tenant.id;
  const [academicOptions, questionBanks] = await Promise.all([
    listExaminationAcademicOptions(tenantId),
    listQuestionBanks(tenantId),
  ]);

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <Link
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          href={`/${tenantSlug}/examinations`}
        >
          ← Back to examinations
        </Link>
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Examinations
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Question banks
        </h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Create and manage reusable question banks within your assigned
          academic scope. Assessments (a later story) are built from these
          banks.
        </p>
      </div>

      <QuestionBankWorkspace
        academicOptions={academicOptions}
        canManage={canManage}
        canOverrideCreatorLock={canApprove || canSupportSessions}
        currentProfileId={context.data.actor.profileId}
        initialQuestionBanks={questionBanks}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
    </section>
  );
}

export default function QuestionBanksPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<QuestionBanksPageFallback />}>
      <QuestionBanksPageContent params={params} />
    </Suspense>
  );
}
