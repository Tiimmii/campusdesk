import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Building2Icon } from "lucide-react";

import { requireResolvedProfile } from "@/lib/auth/guards";
import {
  getSwitchableTenants,
  type SwitchableTenant,
} from "@/lib/auth/switchable-tenants";
import { AuthShell } from "@/features/auth/components/auth-shell";

function workspaceHref(tenant: SwitchableTenant) {
  return tenant.tenantType === "platform" ? "/platform" : `/${tenant.slug}`;
}

// User feedback: resolveDefaultLandingPath (features/auth/actions.ts) sends
// anyone with 2+ active tenant memberships here instead of guessing one -
// this page is only ever reached that way (via the sign-in fallback, never
// linked to directly). Someone with exactly 0 or 1 destination is redirected
// straight through - this page only ever renders when there's a real choice
// to make, matching the "if it's only 1 the UI can remain as is" ask that
// drove the account-menu switcher (ShellTopBar) this mirrors.
async function ChooseWorkspaceContent() {
  await connection();

  const actor = await requireResolvedProfile("/choose-workspace");
  if (actor.status !== "resolved") {
    redirect("/sign-in");
  }

  const tenants = getSwitchableTenants(actor.memberships);

  if (tenants.length === 0) {
    redirect("/platform");
  }
  if (tenants.length === 1) {
    redirect(workspaceHref(tenants[0]));
  }

  return (
    <AuthShell
      description="You have access to more than one workspace. Choose one to continue - you can switch anytime from the account menu."
      eyebrow="CampusDesk access"
      title="Choose a workspace"
    >
      <ul className="space-y-2">
        {tenants.map((tenant) => (
          <li key={tenant.tenantId}>
            <Link
              className="flex items-center gap-3 rounded-md border p-4 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href={workspaceHref(tenant)}
            >
              <Building2Icon aria-hidden="true" className="size-4 shrink-0" />
              {tenant.displayName}
            </Link>
          </li>
        ))}
      </ul>
    </AuthShell>
  );
}

export default function ChooseWorkspacePage() {
  return (
    <Suspense>
      <ChooseWorkspaceContent />
    </Suspense>
  );
}
