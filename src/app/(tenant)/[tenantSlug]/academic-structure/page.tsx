import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { Button } from "@/components/ui/button";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";
import {
  AcademicLevelsSection,
  AcademicSessionsSection,
  AcademicTermsSection,
  DepartmentsSection,
  SubjectsSection,
} from "@/features/academic-structure/components/academic-structure-sections";
import { AcademicStructureNav } from "@/features/academic-structure/components/academic-structure-nav";
import { ACADEMIC_STRUCTURE_SECTIONS } from "@/features/academic-structure/constants";
import { parseAcademicStructureListParams } from "@/features/academic-structure/filters";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function AcademicStructureFallback() {
  // The top progress bar (NextTopLoader, root layout) is the primary
  // loading signal now - this neutral skeleton only exists to avoid a
  // blank content flash between the shell rendering and real content
  // arriving, not to explain what's happening (no "Verifying access"
  // text - see the s7-support hardening doc's access-check theme).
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
        school.
      </p>
    </section>
  );
}

function firstValue(value: string | string[] | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

async function AcademicStructurePageContent({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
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

  const canReadStructure = context.data.membership.permissionCodes.some(
    (code) =>
      ["academic_structure.read", "academic_structure.manage"].includes(code),
  );
  // Story 3.6 - an actor holding ONLY the new enrollment permission pair
  // (e.g. a Teacher, who by default gets enrollment.read but never
  // academic_structure.read/.manage) must still be able to reach this
  // page, since Scope Decision 8 puts "Manage enrollment" on this exact
  // Subjects surface - otherwise the feature would be unreachable for its
  // own intended audience. Such an actor is restricted to the Subjects
  // section only, below.
  const canReadEnrollmentOnly = context.data.membership.permissionCodes.some(
    (code) =>
      [
        "academic_structure.enrollment.read",
        "academic_structure.enrollment.manage",
      ].includes(code),
  );

  if (!canReadStructure && !canReadEnrollmentOnly) {
    return <TenantAccessUnavailable />;
  }

  const resolvedSearchParams = await searchParams;
  const listParams = parseAcademicStructureListParams(resolvedSearchParams);
  // An enrollment-only actor never sees any section but Subjects,
  // regardless of what ?section= asks for - the other sections' own RLS
  // would just return empty/forbidden for them anyway, but forcing this
  // here keeps the nav and the rendered section honest about what's
  // actually reachable.
  if (!canReadStructure && canReadEnrollmentOnly) {
    listParams.section = "subjects";
  }
  const editId = firstValue(resolvedSearchParams.edit);
  const tenantId = context.data.tenant.id;

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-normal text-primary">
            School configuration
          </p>
          <h1 className="text-3xl font-semibold tracking-normal">
            Academic structure
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Configure sessions, terms, levels, departments, and subjects so
            future records, admissions, finance, and examination workflows can
            reference consistent school context.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href={`/${tenantSlug}`}>Back to settings</Link>
        </Button>
      </div>

      <AcademicStructureNav
        activeSection={listParams.section}
        sections={
          !canReadStructure && canReadEnrollmentOnly
            ? ACADEMIC_STRUCTURE_SECTIONS.filter(
                (section) => section.key === "subjects",
              )
            : undefined
        }
        tenantSlug={tenantSlug}
      />

      {listParams.section === "sessions" ? (
        <AcademicSessionsSection
          editId={editId}
          params={listParams}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {listParams.section === "terms" ? (
        <AcademicTermsSection
          editId={editId}
          params={listParams}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {listParams.section === "levels" ? (
        <AcademicLevelsSection
          editId={editId}
          params={listParams}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {listParams.section === "departments" ? (
        <DepartmentsSection
          editId={editId}
          params={listParams}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {listParams.section === "subjects" ? (
        <SubjectsSection
          editId={editId}
          params={listParams}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </section>
  );
}

export default function AcademicStructurePage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: SearchParams;
}) {
  return (
    <Suspense fallback={<AcademicStructureFallback />}>
      <AcademicStructurePageContent
        params={params}
        searchParams={searchParams}
      />
    </Suspense>
  );
}
