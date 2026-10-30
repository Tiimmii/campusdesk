"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PendingButton } from "@/components/ui/pending-button";
import { saveAssessment } from "@/features/admissions/assessment-actions";
import { initialAssessmentActionState } from "@/features/admissions/action-states";
import type {
  AcademicOption,
  ApplicationDetail,
} from "@/features/admissions/application-detail-query";

type Assessment = ApplicationDetail["assessments"][number];

function localDateTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function AssessmentForm({
  tenantId,
  tenantSlug,
  prospectId,
  assessment,
  academicOptions,
  onSuccess,
}: {
  tenantId: string;
  tenantSlug: string;
  prospectId: string;
  assessment?: Assessment;
  academicOptions: {
    sessions: AcademicOption[];
    terms: (AcademicOption & { sessionId: string })[];
    levels: AcademicOption[];
  };
  onSuccess: () => void;
}) {
  const [sessionId, setSessionId] = useState(
    assessment?.academicSessionId ?? "",
  );
  const [termId, setTermId] = useState(assessment?.academicTermId ?? "");
  const [scheduledAtLocal, setScheduledAtLocal] = useState(
    localDateTime(assessment?.scheduledAt ?? null),
  );
  const [state, action] = useActionState(
    saveAssessment,
    initialAssessmentActionState,
  );
  const previous = useRef(state);
  useEffect(() => {
    if (state === previous.current) return;
    previous.current = state;
    if (state.ok) {
      toast.success(state.message ?? "Assessment saved.");
      onSuccess();
    } else toast.error(state.error.message);
  }, [state, onSuccess]);
  const field =
    "h-10 rounded-md border border-input bg-background px-3 text-sm";
  return (
    <form action={action} className="space-y-4 rounded-lg border p-4">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="prospectId" value={prospectId} />
      {assessment ? (
        <>
          <input type="hidden" name="id" value={assessment.id} />
          <input
            type="hidden"
            name="expectedUpdatedAt"
            value={assessment.updatedAt}
          />
        </>
      ) : null}
      <input
        type="hidden"
        name="scheduledAt"
        value={scheduledAtLocal ? new Date(scheduledAtLocal).toISOString() : ""}
      />
      <h3 className="text-sm font-semibold">
        {assessment ? "Edit assessment" : "Schedule or record an assessment"}
      </h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Title
          <input
            className={field}
            name="title"
            required
            maxLength={160}
            defaultValue={assessment?.title}
          />
        </label>
        {assessment ? (
          <label className="grid gap-1 text-sm font-medium">
            Status
            <select
              className={field}
              name="status"
              defaultValue={assessment.status}
            >
              <option value="scheduled">Scheduled</option>
              <option value="completed">Completed</option>
            </select>
          </label>
        ) : (
          <input type="hidden" name="status" value="scheduled" />
        )}
        <label className="grid gap-1 text-sm font-medium">
          Scheduled at
          <input
            className={field}
            type="datetime-local"
            value={scheduledAtLocal}
            onChange={(event) => setScheduledAtLocal(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Score
          <input
            className={field}
            type="number"
            min="0"
            step="any"
            name="score"
            defaultValue={assessment?.score ?? ""}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Maximum score
          <input
            className={field}
            type="number"
            min="0.01"
            step="any"
            name="maximumScore"
            defaultValue={assessment?.maximumScore ?? ""}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Outcome reference
          <input
            className={field}
            name="outcomeReference"
            maxLength={500}
            defaultValue={assessment?.outcomeReference ?? ""}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Academic session
          <select
            className={field}
            name="academicSessionId"
            value={sessionId}
            onChange={(event) => {
              const nextSessionId = event.target.value;
              setSessionId(nextSessionId);
              if (
                !academicOptions.terms.some(
                  (term) =>
                    term.id === termId && term.sessionId === nextSessionId,
                )
              )
                setTermId("");
            }}
          >
            <option value="">Not specified</option>
            {academicOptions.sessions.map((option) => (
              <option
                key={option.id}
                value={option.id}
                disabled={
                  option.status !== "active" &&
                  option.id !== assessment?.academicSessionId
                }
              >
                {option.name}
                {option.status !== "active" ? " (Archived)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Academic term
          <select
            className={field}
            name="academicTermId"
            value={termId}
            disabled={!sessionId}
            onChange={(event) => setTermId(event.target.value)}
          >
            <option value="">Not specified</option>
            {academicOptions.terms
              .filter((option) => option.sessionId === sessionId)
              .map((option) => (
                <option
                  key={option.id}
                  value={option.id}
                  disabled={
                    option.status !== "active" &&
                    option.id !== assessment?.academicTermId
                  }
                >
                  {option.name}
                  {option.status !== "active" ? " (Archived)" : ""}
                </option>
              ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Academic level
          <select
            className={field}
            name="academicLevelId"
            defaultValue={assessment?.academicLevelId ?? ""}
          >
            <option value="">Not specified</option>
            {academicOptions.levels.map((option) => (
              <option
                key={option.id}
                value={option.id}
                disabled={
                  option.status !== "active" &&
                  option.id !== assessment?.academicLevelId
                }
              >
                {option.name}
                {option.status !== "active" ? " (Archived)" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="grid gap-1 text-sm font-medium">
        Notes
        <textarea
          className="min-h-20 rounded-md border border-input bg-background p-3 text-sm"
          name="notes"
          maxLength={2000}
          defaultValue={assessment?.notes ?? ""}
        />
      </label>
      <PendingButton pendingLabel="Saving assessment">
        {assessment ? "Save changes" : "Save assessment"}
      </PendingButton>
    </form>
  );
}
