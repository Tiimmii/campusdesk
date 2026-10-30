import Link from "next/link";

import { DetailItem } from "@/components/admin/detail-item";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AccountExpectationsForm } from "@/features/tenants/account-expectations-form";
import { InstitutionProfileForm } from "@/features/tenants/institution-profile-form";
import { formatInstitutionTypeLabel } from "@/features/tenants/institution-profile-options";
import type {
  SchoolTenantSettingsModule,
  SchoolTenantSettingsSummary,
} from "@/features/tenants/school-settings-queries";

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
  }).format(new Date(value));
}

function formatLabel(value: string | null) {
  return value
    ? value
        .split(/[_-]/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ")
    : "Not provided";
}

function ModuleStatusBadge({ module }: { module: SchoolTenantSettingsModule }) {
  return (
    <Badge variant={module.isAvailable ? "success" : "muted"}>
      {module.isAvailable ? "Available" : formatLabel(module.status)}
    </Badge>
  );
}

function formatInstitutionTypes(values: string[]) {
  return values.length > 0
    ? values.map(formatInstitutionTypeLabel).join(", ")
    : "Not configured";
}

function ModuleList({
  modules,
  emptyLabel,
}: {
  modules: SchoolTenantSettingsModule[];
  emptyLabel: string;
}) {
  if (modules.length === 0) {
    return (
      <p className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
        {emptyLabel}
      </p>
    );
  }

  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {modules.map((module) => (
        <li
          className="space-y-2 rounded-lg border bg-card p-4"
          key={module.slug}
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">{module.displayName}</h3>
              <p className="text-xs uppercase tracking-normal text-muted-foreground">
                {module.category}
              </p>
            </div>
            <ModuleStatusBadge module={module} />
          </div>
          <p className="text-sm leading-6 text-muted-foreground">
            {module.description ?? "No module description is available."}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function SchoolTenantSettings({
  settings,
}: {
  settings: SchoolTenantSettingsSummary;
}) {
  return (
    <article className="space-y-8">
      <header className="flex flex-col gap-4 border-b pb-6 md:flex-row md:items-start md:justify-between">
        <div className="space-y-3">
          <div className="space-y-2">
            <p className="text-sm font-semibold uppercase tracking-normal text-primary">
              School settings
            </p>
            <h1 className="text-3xl font-semibold tracking-normal">
              {settings.displayName}
            </h1>
            <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
              School Administrator view for institution profile, branding
              status, subscription status, and module visibility.
            </p>
          </div>
        </div>
        <Badge className="w-fit px-3 py-2 text-sm" variant="outline">
          School status: {formatLabel(settings.status)}
        </Badge>
      </header>

      <section className="space-y-3" aria-labelledby="school-profile-heading">
        <h2 id="school-profile-heading" className="text-xl font-semibold">
          School profile
        </h2>
        <dl className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <DetailItem label="School name" value={settings.displayName} />
          <DetailItem
            label="Legal name"
            value={settings.legalName ?? "Not provided"}
          />
          <DetailItem
            label="School type"
            value={formatLabel(settings.schoolType)}
          />
          <DetailItem
            label="Institution types"
            value={formatInstitutionTypes(settings.institutionTypes)}
          />
          <DetailItem
            label="Primary institution type"
            value={
              settings.primaryInstitutionType
                ? formatInstitutionTypeLabel(settings.primaryInstitutionType)
                : "Not configured"
            }
          />
          <DetailItem
            label="Country"
            value={settings.countryCode ?? "Not provided"}
          />
          <DetailItem label="Time zone" value={settings.timeZone} />
          <DetailItem
            label="School status"
            value={formatLabel(settings.status)}
          />
          <DetailItem
            label="Subscription direction"
            value={formatLabel(settings.subscriptionDirection)}
          />
          <DetailItem label="Branding status" value={settings.brandingStatus} />
          <DetailItem label="Created" value={formatDate(settings.createdAt)} />
          <DetailItem
            label="Role"
            value={formatLabel(settings.roleTemplateSlug)}
          />
        </dl>
      </section>

      <InstitutionProfileForm settings={settings} />

      <AccountExpectationsForm settings={settings} />

      <section
        className="flex flex-col gap-3 rounded-lg border bg-card p-5 md:flex-row md:items-center md:justify-between"
        aria-labelledby="academic-structure-heading"
      >
        <div className="space-y-1">
          <h2 id="academic-structure-heading" className="text-lg font-semibold">
            Academic structure
          </h2>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Configure sessions, terms, levels, departments, and subjects for
            this school.
          </p>
        </div>
        <Button asChild className="w-full md:w-auto" variant="outline">
          <Link href={`/${settings.slug}/academic-structure`}>
            Open academic structure
          </Link>
        </Button>
      </section>

      <section
        className="flex flex-col gap-3 rounded-lg border bg-card p-5 md:flex-row md:items-center md:justify-between"
        aria-labelledby="role-permissions-heading"
      >
        <div className="space-y-1">
          <h2 id="role-permissions-heading" className="text-lg font-semibold">
            Role-template permissions
          </h2>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Review standard role templates and restrict the permissions that
            aren&apos;t locked.
          </p>
        </div>
        <Button asChild className="w-full md:w-auto" variant="outline">
          <Link href={`/${settings.slug}/permissions`}>
            Open role-template permissions
          </Link>
        </Button>
      </section>

      <section
        className="flex flex-col gap-3 rounded-lg border bg-card p-5 md:flex-row md:items-center md:justify-between"
        aria-labelledby="branding-heading"
      >
        <div className="space-y-1">
          <h2 id="branding-heading" className="text-lg font-semibold">
            Branding
          </h2>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Configure your school&apos;s logo and accent color.
          </p>
        </div>
        <Button asChild className="w-full md:w-auto" variant="outline">
          <Link href={`/${settings.slug}/branding`}>Open branding</Link>
        </Button>
      </section>

      <section
        className="space-y-4"
        aria-labelledby="available-modules-heading"
      >
        <div className="space-y-2">
          <h2 id="available-modules-heading" className="text-xl font-semibold">
            Available modules
          </h2>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            These modules are available for your school. Ordinary workflow
            navigation still follows module and permission checks.
          </p>
        </div>
        <ModuleList
          modules={settings.enabledModules}
          emptyLabel="No enabled modules are available yet."
        />
      </section>

      <section
        className="space-y-4"
        aria-labelledby="configuration-visibility-heading"
      >
        <div className="space-y-2">
          <h2
            id="configuration-visibility-heading"
            className="text-xl font-semibold"
          >
            Configuration visibility
          </h2>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Read-only module configuration context for School Administrator
            review. Module changes are handled by Platform.
          </p>
        </div>
        <ModuleList
          modules={settings.configurationModules}
          emptyLabel="No module configuration is visible yet."
        />
      </section>
    </article>
  );
}
