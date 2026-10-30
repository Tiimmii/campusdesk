"use client";

import { useActionState, useEffect, useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PendingButton } from "@/components/ui/pending-button";
import { initialAdmissionsExamActionState } from "@/features/admissions/action-states";
import {
  archiveAdmissionsExamPackage,
  createAdmissionsExamPackage,
  updateAdmissionsExamPackage,
} from "@/features/admissions/exam-package-actions";
import type {
  AdmissionPeriodOption,
  AdmissionsExamPackageRow,
} from "@/features/admissions/exam-package-list-query";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function AdmissionsExamPackageFields({
  admissionPeriodOptions,
  defaults,
  errorFieldErrors,
}: {
  admissionPeriodOptions: AdmissionPeriodOption[];
  defaults?: AdmissionsExamPackageRow;
  errorFieldErrors?: Record<string, string[]>;
}) {
  return (
    <>
      <label className="grid gap-1 text-sm font-medium">
        Title
        <input
          className={inputClass}
          defaultValue={defaults?.title}
          name="title"
          placeholder="e.g. 2026/2027 Junior Secondary Package"
          required
        />
        {errorFieldErrors?.title?.[0] ? (
          <span className="text-xs text-destructive">
            {errorFieldErrors.title[0]}
          </span>
        ) : null}
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Admission period (optional)
        <select
          className={inputClass}
          defaultValue={defaults?.admissionPeriodId ?? ""}
          name="admissionPeriodId"
        >
          <option value="">No admission period</option>
          {admissionPeriodOptions.map((period) => (
            <option key={period.id} value={period.id}>
              {period.title}
            </option>
          ))}
        </select>
        {errorFieldErrors?.admissionPeriodId?.[0] ? (
          <span className="text-xs text-destructive">
            {errorFieldErrors.admissionPeriodId[0]}
          </span>
        ) : null}
      </label>
    </>
  );
}

export function AdmissionsExamPackageCreateDialog({
  tenantId,
  tenantSlug,
  admissionPeriodOptions,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  admissionPeriodOptions: AdmissionPeriodOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    createAdmissionsExamPackage,
    initialAdmissionsExamActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Exam package created.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <DialogHeader>
            <DialogTitle>Add exam package</DialogTitle>
            <DialogDescription>
              Group several entrance exams together for one admission cycle.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <AdmissionsExamPackageFields
              admissionPeriodOptions={admissionPeriodOptions}
              errorFieldErrors={error?.fieldErrors}
            />
          </div>
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton pendingLabel="Creating">Add package</PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AdmissionsExamPackageEditDialog({
  tenantId,
  tenantSlug,
  admissionPeriodOptions,
  examPackage,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  admissionPeriodOptions: AdmissionPeriodOption[];
  examPackage: AdmissionsExamPackageRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    updateAdmissionsExamPackage,
    initialAdmissionsExamActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Exam package updated.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={examPackage.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={examPackage.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Edit exam package</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <AdmissionsExamPackageFields
              admissionPeriodOptions={admissionPeriodOptions}
              defaults={examPackage}
              errorFieldErrors={error?.fieldErrors}
            />
          </div>
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton pendingLabel="Saving">Save changes</PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AdmissionsExamPackageArchiveDialog({
  tenantId,
  tenantSlug,
  examPackage,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  examPackage: AdmissionsExamPackageRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    archiveAdmissionsExamPackage,
    initialAdmissionsExamActionState,
  );
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Exam package archived.");
      onOpenChange(false);
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onOpenChange, state]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={examPackage.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={examPackage.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Archive exam package</DialogTitle>
            <DialogDescription>
              Archiving keeps this package in history but hides it from active
              use.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm font-medium">
              {examPackage.title}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-admissions-exam-package-archive"
              />
              I confirm this exam package should be archived.
            </label>
          </div>
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="outline"
            >
              Cancel
            </Button>
            <PendingButton pendingLabel="Archiving" variant="destructive">
              Archive
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
