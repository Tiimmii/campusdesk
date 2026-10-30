import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";

import { PageContentSkeleton } from "@/components/app/loading-states";
import { resolveTenantContextBySlug } from "@/lib/tenant/context";

function RecordsHubFallback() {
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

function ModuleDisabledState() {
  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
        Module disabled
      </p>
      <h1 className="text-3xl font-semibold tracking-normal">
        Records is not enabled for this school.
      </h1>
      <p className="text-sm leading-6 text-muted-foreground">
        Ask Platform or a School Administrator to activate the Records module.
      </p>
    </section>
  );
}

type RecordsHubCard = {
  href: string;
  title: string;
  description: string;
};

function RecordsHubCard({ card }: { card: RecordsHubCard }) {
  return (
    <Link
      className="block space-y-2 rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      href={card.href}
    >
      <h2 className="text-base font-semibold">{card.title}</h2>
      <p className="text-sm text-muted-foreground">{card.description}</p>
    </Link>
  );
}

async function RecordsHubPageContent({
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
  const recordsModuleActive =
    context.data.activeModuleSlugs.includes("records");

  const canReadStudents = permissionCodes.some((code) =>
    ["records.student.read", "records.student.manage"].includes(code),
  );
  const canReadGuardians = permissionCodes.some((code) =>
    ["records.guardian.read", "records.guardian.manage"].includes(code),
  );
  const canReadStaff = permissionCodes.some((code) =>
    ["records.staff.read", "records.staff.manage"].includes(code),
  );
  const canReadMembership = permissionCodes.some((code) =>
    ["membership.read", "membership.manage"].includes(code),
  );
  const canReadProspects = permissionCodes.some((code) =>
    ["records.prospect.read", "records.prospect.manage"].includes(code),
  );

  const canReadAnyRecords =
    canReadStudents ||
    canReadGuardians ||
    canReadStaff ||
    canReadMembership ||
    canReadProspects;

  if (!canReadAnyRecords) {
    return <TenantAccessUnavailable />;
  }

  if (!recordsModuleActive && !canReadMembership) {
    return <ModuleDisabledState />;
  }

  const cards: RecordsHubCard[] = [];

  if (recordsModuleActive && canReadStudents) {
    cards.push({
      href: `/${tenantSlug}/records/students`,
      title: "Students",
      description:
        "Manage enrolled student records, academic level, and department placement.",
    });
  }

  if (recordsModuleActive && canReadGuardians) {
    cards.push({
      href: `/${tenantSlug}/records/guardians`,
      title: "Parents & guardians",
      description:
        "Manage parent and guardian records and their links to students.",
    });
  }

  if ((recordsModuleActive && canReadStaff) || canReadMembership) {
    cards.push({
      href: `/${tenantSlug}/records/staff`,
      title: "Staff",
      description:
        "Manage staff employment records, and assign role templates and scopes.",
    });
  }

  if (recordsModuleActive && canReadProspects) {
    cards.push({
      href: `/${tenantSlug}/records/prospects`,
      title: "Prospects",
      description:
        "Manage prospect records and their links to parents and guardians, distinct from enrolled students.",
    });
  }

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8">
      <div className="space-y-2">
        <p className="text-sm font-semibold uppercase tracking-normal text-primary">
          Records
        </p>
        <h1 className="text-3xl font-semibold tracking-normal">
          Records workspace
        </h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          Choose a record type to manage.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {cards.map((card) => (
          <RecordsHubCard card={card} key={card.href} />
        ))}
      </div>
    </section>
  );
}

export default function RecordsHubPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  return (
    <Suspense fallback={<RecordsHubFallback />}>
      <RecordsHubPageContent params={params} />
    </Suspense>
  );
}
