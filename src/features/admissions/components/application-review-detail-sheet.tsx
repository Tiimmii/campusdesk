"use client";
import { useEffect, useState } from "react";
import { RecordDetailSheet } from "@/components/admin/record-detail-sheet";
import { DetailItem } from "@/components/admin/detail-item";
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchApplicationDetail,
  type ApplicationDetail,
  type ConversionPlacementScope,
} from "@/features/admissions/application-detail-query";
import type { ApplicationRow } from "@/features/admissions/application-list-query";
import { ApplicationDecisionForm } from "@/features/admissions/components/application-decision-form";
import { ApplicationDocumentLink } from "@/features/admissions/components/application-document-link";
import { prospectEligibilityStatusLabel } from "@/features/records/prospect-constants";
import { ProspectConversionDialog } from "@/features/admissions/components/prospect-conversion-dialog";
import type { AdmissionPeriodRow } from "@/features/admissions/period-queries";

function decisionSummary(previous: unknown, next: unknown) {
  const before =
    previous && typeof previous === "object"
      ? (previous as Record<string, unknown>)
      : {};
  const after =
    next && typeof next === "object" ? (next as Record<string, unknown>) : {};
  const changes: string[] = [];
  if (before.status !== after.status && after.status)
    changes.push(
      `Status: ${String(before.status ?? "not set")} → ${String(after.status)}`,
    );
  if (
    before.eligibility_status !== after.eligibility_status &&
    after.eligibility_status
  )
    changes.push(
      `Eligibility: ${String(before.eligibility_status ?? "not set")} → ${String(after.eligibility_status)}`,
    );
  return changes;
}

export function ApplicationReviewDetailSheet({
  row,
  tenantId,
  tenantSlug,
  canManage,
  canConvert,
  canManageStudents,
  conversionScope,
  canReadGuardians,
  admissionPeriod,
  periodReadOnly,
  onClose,
  onSaved,
}: {
  row: ApplicationRow | null;
  tenantId: string;
  tenantSlug: string;
  canManage: boolean;
  canConvert: boolean;
  canManageStudents: boolean;
  conversionScope: ConversionPlacementScope;
  canReadGuardians: boolean;
  admissionPeriod: AdmissionPeriodRow;
  periodReadOnly: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [detail, setDetail] = useState<ApplicationDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setDetail(null);
    setFailed(false);
    if (!row) return;
    fetchApplicationDetail(
      createBrowserSupabaseClient(),
      tenantId,
      row.id,
      admissionPeriod.id,
      canManage,
      canConvert,
      conversionScope,
      canManageStudents,
    )
      .then((value) => {
        if (!cancelled) setDetail(value);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [
    row,
    tenantId,
    admissionPeriod.id,
    canManage,
    canConvert,
    conversionScope,
    canManageStudents,
    reloadKey,
  ]);
  const handleConversionSuccess = () => {
    setReloadKey((value) => value + 1);
    onSaved();
  };
  if (!row) return null;
  const missingItems =
    detail?.missingItems.filter((item) => {
      if (item.kind !== "field") return true;
      if (item.fieldKey === "email") return !row.email;
      if (item.fieldKey === "phone") return !row.phone;
      if (item.fieldKey === "date_of_birth") return !row.dateOfBirth;
      return false;
    }) ?? [];
  return (
    <RecordDetailSheet
      open
      onClose={onClose}
      title={`${row.firstName} ${row.lastName}`}
      description="Application review, completeness, eligibility, and decision history."
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <DetailItem label="Status" value={row.status} />
          <DetailItem
            label="Eligibility"
            value={prospectEligibilityStatusLabel(row.eligibilityStatus)}
          />
          <DetailItem label="Email" value={row.email ?? "Not provided"} />
          <DetailItem label="Phone" value={row.phone ?? "Not provided"} />
          <DetailItem label="Admission period" value={admissionPeriod.title} />
          <DetailItem
            label="Period status"
            value={admissionPeriod.statusLabel}
          />
        </div>
        {periodReadOnly ? (
          <FeedbackMessage tone="neutral">
            Historical admission periods are read-only. Decisions and
            assessments are unavailable; conversion remains available only to
            complete an already-accepted applicant.
          </FeedbackMessage>
        ) : null}
        {failed ? (
          <FeedbackMessage tone="error">
            Application details could not be loaded.
          </FeedbackMessage>
        ) : !detail ? (
          <FeedbackMessage tone="neutral">
            Loading application details…
          </FeedbackMessage>
        ) : (
          <>
            <section className="space-y-2">
              <h3 className="font-semibold">Application data</h3>
              {detail.answers.length ? (
                <dl className="grid gap-2">
                  {detail.answers.map((a) => (
                    <DetailItem
                      key={a.id}
                      label={a.label}
                      value={
                        a.kind === "document" ? (
                          <ApplicationDocumentLink
                            tenantId={tenantId}
                            prospectId={row.id}
                            admissionPeriodId={admissionPeriod.id}
                            answerId={a.id}
                          />
                        ) : (
                          a.value
                        )
                      }
                    />
                  ))}
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No configurable responses were submitted.
                </p>
              )}
            </section>
            <section className="space-y-3">
              <h3 className="font-semibold">Student conversion</h3>
              {detail.conversion ? (
                <FeedbackMessage tone="success">
                  Converted to student {detail.conversion.studentId} on{" "}
                  {new Date(detail.conversion.createdAt).toLocaleString()}.
                </FeedbackMessage>
              ) : row.status !== "accepted" ? (
                <p className="text-sm text-muted-foreground">
                  Mark this application accepted before conversion.
                </p>
              ) : (
                <div className="space-y-2">
                  {periodReadOnly ? (
                    <FeedbackMessage tone="neutral">
                      This admission period is closed or archived, but
                      completing the conversion of an already-accepted applicant
                      is still allowed — closing a period blocks new
                      submissions, not administrative completion.
                    </FeedbackMessage>
                  ) : null}
                  {canConvert ? (
                    <ProspectConversionDialog
                      tenantId={tenantId}
                      tenantSlug={tenantSlug}
                      prospect={{
                        id: row.id,
                        firstName: row.firstName,
                        lastName: row.lastName,
                        email: row.email,
                        dateOfBirth: row.dateOfBirth,
                      }}
                      expectedUpdatedAt={detail.prospectUpdatedAt}
                      missingLabels={[
                        ...missingItems.map((item) => item.label),
                        ...(detail.conversionConfigurationError
                          ? [detail.conversionConfigurationError]
                          : []),
                      ]}
                      guardians={detail.guardians}
                      levels={detail.conversionOptions.levels}
                      departments={detail.conversionOptions.departments}
                      requireDepartment={
                        detail.conversionOptions.requiresDepartment
                      }
                      accountRequirement={detail.studentAccountRequirement}
                      onSuccess={handleConversionSuccess}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Your role cannot convert applications into student
                      records.
                    </p>
                  )}
                </div>
              )}
            </section>
            <section className="space-y-2">
              <h3 className="font-semibold">Missing items</h3>
              {missingItems.length ? (
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {missingItems.map((item) => (
                    <li key={item.id}>{item.label}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  All current required items are complete.
                </p>
              )}
            </section>
            <section className="space-y-2">
              <h3 className="font-semibold">Guardian information</h3>
              {!canReadGuardians ? (
                <p className="text-sm text-muted-foreground">
                  Guardian information is unavailable for your role.
                </p>
              ) : detail.guardians.length ? (
                <ul className="space-y-1 text-sm">
                  {detail.guardians.map((g) => (
                    <li key={g.id}>
                      {g.name} — {g.relationship}
                      {g.primary ? " (primary contact)" : ""}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No guardian is visible within your permissions and assigned
                  scope.
                </p>
              )}
            </section>
            <section className="space-y-2">
              <h3 className="font-semibold">Decision history</h3>
              <p className="text-sm text-muted-foreground">
                Shown for this applicant across their full history and not yet
                filtered to the selected admission period.
              </p>
              {detail.auditEvents.length ? (
                <ol className="space-y-2">
                  {detail.auditEvents.map((e) => {
                    const changes = decisionSummary(
                      e.previousValues,
                      e.newValues,
                    );
                    return (
                      <li className="rounded-md border p-3 text-sm" key={e.id}>
                        <div className="font-medium">
                          {e.action} · {e.outcome}
                        </div>
                        <time className="text-muted-foreground">
                          {new Date(e.occurredAt).toLocaleString()}
                        </time>
                        {changes.length ? (
                          <ul className="mt-2 list-disc pl-5">
                            {changes.map((change) => (
                              <li key={change}>{change}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="mt-2 text-muted-foreground">
                            No decision fields changed in this event.
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No decision events are visible.
                </p>
              )}
            </section>
          </>
        )}
        {canManage && !periodReadOnly ? (
          <ApplicationDecisionForm
            key={`${row.id}-${row.status}-${row.eligibilityStatus}`}
            tenantId={tenantId}
            tenantSlug={tenantSlug}
            admissionPeriodId={admissionPeriod.id}
            id={row.id}
            onSuccess={onSaved}
            status={row.status}
            eligibilityStatus={row.eligibilityStatus}
          />
        ) : null}
      </div>
    </RecordDetailSheet>
  );
}
