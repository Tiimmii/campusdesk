"use client";

import Link from "next/link";
import { Fragment } from "react";
import { useState } from "react";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  ADMISSION_PERIOD_STATUS_DESCRIPTIONS,
  ADMISSION_PERIOD_STATUS_LABELS,
  type AdmissionPeriodStatus,
} from "@/features/admissions/period-constants";
import {
  selectAdmissionPeriod,
  type AdmissionPeriodRow,
} from "@/features/admissions/period-selection";
import { AdmissionPeriodArchiveDialog } from "@/features/admissions/components/admission-period-archive-dialog";
import { AdmissionPeriodCreateDialog } from "@/features/admissions/components/admission-period-create-dialog";
import { AdmissionPeriodDeleteDialog } from "@/features/admissions/components/admission-period-delete-dialog";
import { AdmissionPeriodEditDialog } from "@/features/admissions/components/admission-period-edit-dialog";

function formatDate(value: string | null) {
  if (!value) return "Not set";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function badgeVariant(status: AdmissionPeriodStatus) {
  if (status === "open") return "default";
  if (status === "archived" || status === "closed") return "muted";
  return "outline";
}

const PERIOD_GROUPS: {
  key: string;
  title: string;
  description: string;
  statuses: AdmissionPeriodStatus[];
}[] = [
  {
    key: "current",
    title: "Open / current",
    description: "Periods that can currently accept applications by lifecycle.",
    statuses: ["open"],
  },
  {
    key: "preparation",
    title: "Preparation",
    description: "Draft intake setup before applications are opened.",
    statuses: ["draft"],
  },
  {
    key: "scheduled",
    title: "Scheduled",
    description: "Future periods with planned application windows.",
    statuses: ["scheduled"],
  },
  {
    key: "closed",
    title: "Closed",
    description: "Historical periods available for review and administration.",
    statuses: ["closed"],
  },
  {
    key: "archived",
    title: "Archived history",
    description: "Archived periods retained for historical reference.",
    statuses: ["archived"],
  },
];

function groupPeriods(periods: AdmissionPeriodRow[]) {
  return PERIOD_GROUPS.map((group) => ({
    ...group,
    periods: periods.filter((period) => group.statuses.includes(period.status)),
  })).filter((group) => group.periods.length > 0);
}

export function AdmissionPeriodsWorkspace({
  tenantId,
  tenantSlug,
  periods,
  canManagePeriods,
  canReadRequirements,
  canReadApplications,
  canManageExams,
}: {
  tenantId: string;
  tenantSlug: string;
  periods: AdmissionPeriodRow[];
  canManagePeriods: boolean;
  canReadRequirements: boolean;
  canReadApplications: boolean;
  canManageExams: boolean;
}) {
  const [editTarget, setEditTarget] = useState<AdmissionPeriodRow | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<AdmissionPeriodRow | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<AdmissionPeriodRow | null>(
    null,
  );
  const groupedPeriods = groupPeriods(periods);
  const selectedPeriod = selectAdmissionPeriod(periods);

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 px-6 py-10 lg:px-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div className="space-y-2">
          <p className="text-sm font-semibold uppercase tracking-normal text-primary">
            Admissions
          </p>
          <h1 className="text-3xl font-semibold tracking-normal">
            Admission periods
          </h1>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Manage each intake as its own timeline and historical record. This
            foundation keeps period setup separate from the later
            period-specific requirements, public links, review, assessment, and
            conversion work.
          </p>
        </div>
        {canManagePeriods ? (
          <div className="space-y-2">
            <p className="sr-only">Create admission period</p>
            <AdmissionPeriodCreateDialog
              tenantId={tenantId}
              tenantSlug={tenantSlug}
            />
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {canReadRequirements ? (
          <Link
            className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href={`/${tenantSlug}/admissions/requirements`}
          >
            <h2 className="font-semibold">Application requirements</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Configure period-specific requirement snapshots for fields,
              documents, and applicant questions.
            </p>
          </Link>
        ) : null}
        {canReadApplications ? (
          <Link
            className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href={
              selectedPeriod
                ? `/${tenantSlug}/admissions/applications?period=${selectedPeriod.id}`
                : `/${tenantSlug}/admissions/applications`
            }
          >
            <h2 className="font-semibold">Applications review</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Review public applications inside the selected intake.
            </p>
          </Link>
        ) : null}
        {canManageExams ? (
          <Link
            className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href={`/${tenantSlug}/admissions/exams`}
          >
            <h2 className="font-semibold">Entrance exams</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Build real online entrance exams for prospects from your
              Examinations question banks.
            </p>
          </Link>
        ) : null}
        {canManageExams ? (
          <Link
            className="block rounded-lg border p-4 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href={`/${tenantSlug}/admissions/exam-packages`}
          >
            <h2 className="font-semibold">Exam packages</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Group entrance exams together for one admission cycle.
            </p>
          </Link>
        ) : null}
      </div>

      <div className="rounded-lg border">
        <div className="flex flex-col justify-between gap-2 border-b p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-semibold">Admission periods</h2>
            <p className="text-sm text-muted-foreground">
              Public link preview, Application window, lifecycle, and safe
              archive path for each intake.
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            Close/archive is the safe path and the default action. Permanent
            deletion is available but guarded and de-emphasized.
          </p>
        </div>

        {periods.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No admission periods yet. Create one to begin preparing an intake.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Period</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Application window</TableHead>
                  <TableHead>Public link preview</TableHead>
                  <TableHead>Applicants</TableHead>
                  {canManagePeriods ? <TableHead>Actions</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {groupedPeriods.map((group) => (
                  <Fragment key={group.key}>
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableCell
                        className="py-3"
                        colSpan={canManagePeriods ? 6 : 5}
                      >
                        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <p className="text-sm font-semibold">
                              {group.title}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {group.description}
                            </p>
                          </div>
                          <Badge variant="outline">
                            {group.periods.length}{" "}
                            {group.periods.length === 1 ? "period" : "periods"}
                          </Badge>
                        </div>
                      </TableCell>
                    </TableRow>
                    {group.periods.map((period) => (
                      <TableRow key={period.id}>
                        <TableCell>
                          <div className="space-y-1">
                            <p className="font-medium">{period.title}</p>
                            <p className="text-xs text-muted-foreground">
                              {
                                ADMISSION_PERIOD_STATUS_DESCRIPTIONS[
                                  period.status
                                ]
                              }
                            </p>
                            {canReadRequirements ? (
                              <Link
                                className="inline-flex text-xs font-medium text-primary underline-offset-4 hover:underline"
                                href={`/${tenantSlug}/admissions/requirements?period=${period.id}`}
                              >
                                Configure requirements
                              </Link>
                            ) : null}
                            {canReadApplications ? (
                              <Link
                                className="ml-3 inline-flex text-xs font-medium text-primary underline-offset-4 hover:underline"
                                href={`/${tenantSlug}/admissions/applications?period=${period.id}`}
                              >
                                Review applications
                              </Link>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-2">
                            <Badge variant={badgeVariant(period.status)}>
                              {ADMISSION_PERIOD_STATUS_LABELS[period.status]}
                            </Badge>
                            <p className="text-xs text-muted-foreground">
                              {period.acceptingState.message}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell>
                          <p className="text-sm">
                            Opens: {formatDate(period.opensAt)}
                          </p>
                          <p className="text-sm">
                            Closes: {formatDate(period.closesAt)}
                          </p>
                        </TableCell>
                        <TableCell>
                          <code className="rounded bg-muted px-2 py-1 text-xs">
                            {period.publicLinkPreview}
                          </code>
                        </TableCell>
                        <TableCell>{period.applicantCount}</TableCell>
                        {canManagePeriods ? (
                          <TableCell>
                            <AdminRowActions
                              actions={[
                                {
                                  label: "Edit",
                                  available: period.status !== "archived",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        setEditTarget(period);
                                      }}
                                    >
                                      Edit
                                    </DropdownMenuItem>
                                  ),
                                },
                                {
                                  label: "Archive",
                                  available: period.status !== "archived",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        setArchiveTarget(period);
                                      }}
                                    >
                                      Archive
                                    </DropdownMenuItem>
                                  ),
                                },
                                {
                                  label: "Delete",
                                  element: (
                                    <DropdownMenuItem
                                      onSelect={(event) => {
                                        event.preventDefault();
                                        setDeleteTarget(period);
                                      }}
                                      variant="destructive"
                                    >
                                      Delete
                                    </DropdownMenuItem>
                                  ),
                                },
                              ]}
                              label={`${period.title} actions`}
                            />
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {editTarget ? (
        <AdmissionPeriodEditDialog
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          open={Boolean(editTarget)}
          period={editTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}

      {archiveTarget ? (
        <AdmissionPeriodArchiveDialog
          onOpenChange={(open) => {
            if (!open) setArchiveTarget(null);
          }}
          open={Boolean(archiveTarget)}
          period={archiveTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}

      {deleteTarget ? (
        <AdmissionPeriodDeleteDialog
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          open={Boolean(deleteTarget)}
          period={deleteTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </section>
  );
}
