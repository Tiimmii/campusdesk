"use client";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { AdminTableToolbar } from "@/components/admin/admin-table-toolbar";
import { AdminTablePagination } from "@/components/admin/admin-table-pagination";
import { BulkActionConfirmDialog } from "@/components/admin/bulk-action-confirm-dialog";
import { BulkSelectionToolbar } from "@/components/admin/bulk-selection-toolbar";
import { useBulkRowSelection } from "@/components/admin/use-bulk-row-selection";
import {
  AdminTableLoadingOverlay,
  AdminTableScrollArea,
  AdminTableShell,
} from "@/components/admin/admin-table";
import { AdminTableEmptyState } from "@/components/admin/admin-table-empty-state";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import type { ApplicationListParams } from "@/features/admissions/application-filters";
import type {
  ApplicationListResult,
  ApplicationRow,
} from "@/features/admissions/application-list-query";
import { bulkUpdateApplicationDecisions } from "@/features/admissions/application-review-actions";
import { useApplicationList } from "@/features/admissions/components/use-application-list";
import { ApplicationReviewDetailSheet } from "@/features/admissions/components/application-review-detail-sheet";
import type { ConversionPlacementScope } from "@/features/admissions/application-detail-query";
import type { AdmissionPeriodRow } from "@/features/admissions/period-queries";
import {
  PROSPECT_ELIGIBILITY_STATUS_VALUES,
  PROSPECT_STATUS_OPTIONS,
  prospectEligibilityStatusLabel,
  prospectStatusLabel,
} from "@/features/records/prospect-constants";
const selectClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm";
export function AdmissionsApplicationsTable({
  tenantId,
  tenantSlug,
  params: initialParams,
  list: initialList,
  canManage,
  canConvert,
  canManageStudents,
  conversionScope,
  canReadGuardians,
  periods,
  selectedPeriod,
}: {
  tenantId: string;
  tenantSlug: string;
  params: ApplicationListParams;
  list: ApplicationListResult;
  canManage: boolean;
  canConvert: boolean;
  canManageStudents: boolean;
  conversionScope: ConversionPlacementScope;
  canReadGuardians: boolean;
  periods: AdmissionPeriodRow[];
  selectedPeriod: AdmissionPeriodRow;
}) {
  const {
    params,
    list,
    searchInput,
    isLoading,
    error,
    setSearch,
    apply,
    reset,
    refetch,
  } = useApplicationList({ tenantId, tenantSlug, initialParams, initialList });
  const [selected, setSelected] = useState<ApplicationRow | null>(null);
  const [bulkDecisionOpen, setBulkDecisionOpen] = useState(false);
  const [bulkStatus, setBulkStatus] = useState("under_review");
  const [bulkEligibilityStatus, setBulkEligibilityStatus] = useState("pending");
  const [isBulkUpdating, startBulkUpdate] = useTransition();
  const [periodStatusOverride, setPeriodStatusOverride] = useState<
    string | null
  >(null);
  const currentPeriod =
    periods.find((period) => period.id === params.periodId) ?? selectedPeriod;
  useEffect(() => {
    setPeriodStatusOverride(null);
  }, [currentPeriod.id]);
  async function refreshPeriodStatus() {
    const { data } = await createBrowserSupabaseClient()
      .from("admission_periods")
      .select("status")
      .eq("tenant_id", tenantId)
      .eq("id", currentPeriod.id)
      .single();
    if (data?.status) setPeriodStatusOverride(data.status);
  }
  const effectivePeriodStatus = periodStatusOverride ?? currentPeriod.status;
  const readOnly = ["closed", "archived"].includes(effectivePeriodStatus);
  const canMutate = canManage && !readOnly;
  const periodStateCopy =
    effectivePeriodStatus === "closed"
      ? "Closed historical review"
      : effectivePeriodStatus === "archived"
        ? "Archived historical record"
        : currentPeriod.acceptingState.accepting
          ? "Open for applications"
          : currentPeriod.acceptingState.message;
  const formatPeriodDate = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
          new Date(value),
        )
      : "Not set";
  const bulkEligibleIds = canMutate
    ? list.rows.filter((row) => row.status !== "converted").map((row) => row.id)
    : [];
  const bulkSelection = useBulkRowSelection(
    bulkEligibleIds,
    [
      params.search,
      params.periodId,
      params.status,
      params.eligibility,
      params.missingFields,
      params.assessmentState,
      params.decisionState,
      params.sort,
      params.page,
      params.pageSize,
      list.rows.map((row) => row.id).join(","),
    ].join("|"),
  );
  useEffect(() => {
    if (!selected) return;
    const refreshed = list.rows.find((row) => row.id === selected.id);
    if (refreshed) {
      setSelected(refreshed);
      return;
    }
    setSelected(null);
  }, [list.rows, selected]);
  function handleBulkDecision() {
    startBulkUpdate(async () => {
      const result = await bulkUpdateApplicationDecisions({
        tenantId,
        tenantSlug,
        admissionPeriodId: currentPeriod.id,
        ids: bulkSelection.selectedIds,
        status: bulkStatus,
        eligibilityStatus: bulkEligibilityStatus,
      });
      setBulkDecisionOpen(false);
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success(result.message ?? "Applications updated.");
      bulkSelection.clear();
      refetch();
      refreshPeriodStatus();
    });
  }
  const filter = (
    label: string,
    key: keyof ApplicationListParams,
    options: { value: string; label: string }[],
  ) => (
    <label className="grid gap-1 text-sm font-medium">
      {label}
      <select
        className={selectClass}
        value={String(params[key])}
        onChange={(e) => apply({ [key]: e.target.value, page: 1 })}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="space-y-4">
      <section
        className="rounded-lg border bg-muted/20 p-4"
        aria-label="Selected admission period"
      >
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{currentPeriod.title}</h2>
              <Badge variant={readOnly ? "muted" : "outline"}>
                {currentPeriod.statusLabel}
              </Badge>
              <Badge
                variant={
                  currentPeriod.acceptingState.accepting ? "default" : "outline"
                }
              >
                {periodStateCopy}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              {formatPeriodDate(currentPeriod.opensAt)} –{" "}
              {formatPeriodDate(currentPeriod.closesAt)} ·{" "}
              {currentPeriod.applicantCount} applicant
              {currentPeriod.applicantCount === 1 ? "" : "s"}
            </p>
            {readOnly ? (
              <p className="text-sm text-muted-foreground">
                Historical admission periods are read-only. Decisions,
                assessments, and conversions are unavailable.
              </p>
            ) : null}
          </div>
          <label className="grid min-w-64 gap-1 text-sm font-medium">
            Admission period
            <select
              className={selectClass}
              value={currentPeriod.id}
              onChange={(event) => {
                setSelected(null);
                apply({ periodId: event.target.value, page: 1 });
              }}
            >
              {periods.map((period) => (
                <option key={period.id} value={period.id}>
                  {period.title} — {period.statusLabel}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>
      <AdminTableToolbar
        search={
          <label className="grid gap-1 text-sm font-medium">
            Search
            <input
              className={selectClass}
              value={searchInput}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name or email"
            />
          </label>
        }
        filters={
          <>
            {filter("Status", "status", [
              { value: "all", label: "All statuses" },
              ...PROSPECT_STATUS_OPTIONS,
            ])}
            {filter("Missing fields", "missingFields", [
              { value: "all", label: "All" },
              { value: "missing", label: "Has missing items" },
              { value: "complete", label: "Complete" },
            ])}
            {filter("Eligibility", "eligibility", [
              { value: "all", label: "All" },
              ...PROSPECT_ELIGIBILITY_STATUS_VALUES.map((value) => ({
                value,
                label: prospectEligibilityStatusLabel(value),
              })),
            ])}
            {filter("Assessment state", "assessmentState", [
              { value: "all", label: "All" },
              { value: "none", label: "No assessment" },
              { value: "scheduled", label: "Scheduled" },
              { value: "completed", label: "Completed" },
              { value: "cancelled", label: "Cancelled" },
            ])}
            {filter("Decision state", "decisionState", [
              { value: "all", label: "All" },
              { value: "undecided", label: "No decision" },
              { value: "accepted", label: "Accepted" },
              { value: "waitlisted", label: "Waitlisted" },
              { value: "rejected", label: "Rejected" },
              { value: "converted", label: "Converted" },
            ])}
          </>
        }
        actions={
          <>
            <Button variant="outline" onClick={refetch}>
              Refresh
            </Button>
            <Button variant="outline" onClick={reset}>
              Reset
            </Button>
          </>
        }
        bulkActions={
          canMutate ? (
            <BulkSelectionToolbar
              onClear={bulkSelection.clear}
              selectedCount={bulkSelection.selectedIds.length}
            >
              <label className="grid gap-1 text-xs font-medium">
                Decision
                <select
                  className={selectClass}
                  onChange={(event) => setBulkStatus(event.target.value)}
                  value={bulkStatus}
                >
                  {PROSPECT_STATUS_OPTIONS.filter(
                    (option) =>
                      option.value !== "archived" &&
                      option.value !== "converted",
                  ).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-medium">
                Eligibility
                <select
                  className={selectClass}
                  onChange={(event) =>
                    setBulkEligibilityStatus(event.target.value)
                  }
                  value={bulkEligibilityStatus}
                >
                  {PROSPECT_ELIGIBILITY_STATUS_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {prospectEligibilityStatusLabel(value)}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                onClick={() => setBulkDecisionOpen(true)}
                size="sm"
                type="button"
              >
                Apply decision
              </Button>
            </BulkSelectionToolbar>
          ) : null
        }
      />
      {error ? <FeedbackMessage tone="error">{error}</FeedbackMessage> : null}
      <AdminTableShell className="relative">
        {isLoading ? <AdminTableLoadingOverlay /> : null}
        <AdminTableScrollArea>
          <Table>
            <TableHeader>
              <TableRow>
                {canMutate ? (
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Select all eligible applications"
                      checked={
                        bulkSelection.allSelected
                          ? true
                          : bulkSelection.someSelected
                            ? "indeterminate"
                            : false
                      }
                      disabled={bulkEligibleIds.length === 0}
                      onCheckedChange={bulkSelection.toggleAll}
                    />
                  </TableHead>
                ) : null}
                <TableHead>Applicant</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Completeness</TableHead>
                <TableHead>Eligibility</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Review</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.rows.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={canMutate ? 7 : 6}
                  title={`No applications found for ${currentPeriod.title}`}
                  description="Adjust this period's filters or wait for an application to its public link."
                />
              ) : (
                list.rows.map((row) => (
                  <TableRow key={row.id}>
                    {canMutate ? (
                      <TableCell>
                        {row.status !== "converted" ? (
                          <Checkbox
                            aria-label={`Select ${row.firstName} ${row.lastName}`}
                            checked={bulkSelection.isSelected(row.id)}
                            onCheckedChange={() => bulkSelection.toggle(row.id)}
                          />
                        ) : null}
                      </TableCell>
                    ) : null}
                    <TableCell className="font-medium">
                      {row.firstName} {row.lastName}
                    </TableCell>
                    <TableCell>
                      {row.email ?? row.phone ?? "Not provided"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={row.missingRequiredCount ? "muted" : "default"}
                      >
                        {row.missingRequiredCount
                          ? `${row.missingRequiredCount} missing`
                          : "Complete"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {prospectEligibilityStatusLabel(row.eligibilityStatus)}
                    </TableCell>
                    <TableCell>{prospectStatusLabel(row.status)}</TableCell>
                    <TableCell>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setSelected(row)}
                      >
                        Review
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </AdminTableScrollArea>
      </AdminTableShell>
      <AdminTablePagination
        page={list.page}
        totalPages={list.totalPages}
        totalCount={list.totalCount}
        itemLabel="applications"
        pageSize={list.pageSize}
        pageSizeOptions={[10, 25, 50]}
        onPageChange={(page) => apply({ page })}
        onPageSizeChange={(pageSize) => apply({ pageSize, page: 1 })}
      />
      <ApplicationReviewDetailSheet
        row={selected}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
        canManage={canManage}
        canConvert={canConvert}
        canManageStudents={canManageStudents}
        conversionScope={conversionScope}
        canReadGuardians={canReadGuardians}
        admissionPeriod={currentPeriod}
        periodReadOnly={readOnly}
        onClose={() => setSelected(null)}
        onSaved={() => {
          refetch();
          refreshPeriodStatus();
        }}
      />
      <BulkActionConfirmDialog
        confirmLabel="Apply decision"
        description={`This updates ${bulkSelection.selectedIds.length} selected application(s) to ${prospectStatusLabel(bulkStatus)} / ${prospectEligibilityStatusLabel(bulkEligibilityStatus)}.`}
        isPending={isBulkUpdating}
        onConfirm={handleBulkDecision}
        onOpenChange={setBulkDecisionOpen}
        open={bulkDecisionOpen}
        pendingLabel="Updating"
        title="Confirm bulk decision update"
      />
    </div>
  );
}
