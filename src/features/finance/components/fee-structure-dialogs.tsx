"use client";

import { useActionState, useEffect, useRef, useState } from "react";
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
import { FeedbackMessage } from "@/components/ui/feedback-message";
import { PendingButton } from "@/components/ui/pending-button";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { initialFinanceActionState } from "@/features/finance/action-states";
import { fetchFeeStructureAffectedStudentCount } from "@/features/finance/fee-structure-impact-query";
import type {
  FeeStructureRow,
  FinanceAcademicOptions,
  FinanceCategoryRow,
} from "@/features/finance/finance-queries";
import {
  archiveFeeStructure,
  createFeeStructure,
  deleteFeeStructure,
  updateFeeStructure,
} from "@/features/finance/finance-actions";

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function FeeStructureFields({
  feeCategories,
  academicOptions,
  defaults,
  errorFieldErrors,
}: {
  feeCategories: FinanceCategoryRow[];
  academicOptions: FinanceAcademicOptions;
  defaults?: FeeStructureRow;
  errorFieldErrors?: Record<string, string[]>;
}) {
  const [sessionId, setSessionId] = useState(defaults?.academicSessionId ?? "");
  const availableTerms = academicOptions.terms.filter(
    (term) => !sessionId || term.sessionId === sessionId,
  );

  return (
    <>
      <label className="grid gap-1 text-sm font-medium">
        Fee category
        <select
          className={inputClass}
          defaultValue={defaults?.feeCategoryId ?? ""}
          name="feeCategoryId"
          required
        >
          <option disabled value="">
            Choose a fee category
          </option>
          {feeCategories
            .filter(
              (category) =>
                category.status === "active" ||
                category.id === defaults?.feeCategoryId,
            )
            .map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
                {category.status === "archived" ? " (archived)" : ""}
              </option>
            ))}
        </select>
        {errorFieldErrors?.feeCategoryId?.[0] ? (
          <span className="text-xs text-destructive">
            {errorFieldErrors.feeCategoryId[0]}
          </span>
        ) : null}
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Name
        <input
          className={inputClass}
          defaultValue={defaults?.name}
          name="name"
          placeholder="e.g. JSS1 Tuition — Term 1"
          required
        />
        {errorFieldErrors?.name?.[0] ? (
          <span className="text-xs text-destructive">
            {errorFieldErrors.name[0]}
          </span>
        ) : null}
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Amount
        <input
          className={inputClass}
          defaultValue={defaults?.amount}
          min="0.01"
          name="amount"
          step="0.01"
          type="number"
          required
        />
        {errorFieldErrors?.amount?.[0] ? (
          <span className="text-xs text-destructive">
            {errorFieldErrors.amount[0]}
          </span>
        ) : null}
      </label>
      <p className="text-xs text-muted-foreground">
        Academic scope is optional — leave a field blank to apply tenant-wide
        for that dimension.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium">
          Session
          <select
            className={inputClass}
            defaultValue={defaults?.academicSessionId ?? ""}
            name="academicSessionId"
            onChange={(event) => setSessionId(event.target.value)}
          >
            <option value="">Any session</option>
            {academicOptions.sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Term
          <select
            className={inputClass}
            defaultValue={defaults?.academicTermId ?? ""}
            name="academicTermId"
          >
            <option value="">Any term</option>
            {availableTerms.map((term) => (
              <option key={term.id} value={term.id}>
                {term.name}
              </option>
            ))}
          </select>
          {errorFieldErrors?.academicTermId?.[0] ? (
            <span className="text-xs text-destructive">
              {errorFieldErrors.academicTermId[0]}
            </span>
          ) : null}
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Level
          <select
            className={inputClass}
            defaultValue={defaults?.academicLevelId ?? ""}
            name="academicLevelId"
          >
            <option value="">Any level</option>
            {academicOptions.levels.map((level) => (
              <option key={level.id} value={level.id}>
                {level.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Department
          <select
            className={inputClass}
            defaultValue={defaults?.departmentId ?? ""}
            name="departmentId"
          >
            <option value="">Any department</option>
            {academicOptions.departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </select>
        </label>
      </div>
    </>
  );
}

export function FeeStructureCreateDialog({
  tenantId,
  tenantSlug,
  feeCategories,
  academicOptions,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  feeCategories: FinanceCategoryRow[];
  academicOptions: FinanceAcademicOptions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    createFeeStructure,
    initialFinanceActionState,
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
      toast.success(state.message ?? "Fee structure created.");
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
            <DialogTitle>Add fee structure</DialogTitle>
            <DialogDescription>
              Define a chargeable amount, optionally scoped to an academic
              session, term, level, or department.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <FeeStructureFields
              academicOptions={academicOptions}
              errorFieldErrors={error?.fieldErrors}
              feeCategories={feeCategories}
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
            <PendingButton pendingLabel="Creating">
              Add fee structure
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FeeStructureEditDialog({
  tenantId,
  tenantSlug,
  feeStructure,
  feeCategories,
  academicOptions,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  feeStructure: FeeStructureRow;
  feeCategories: FinanceCategoryRow[];
  academicOptions: FinanceAcademicOptions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    updateFeeStructure,
    initialFinanceActionState,
  );
  const error = state.ok === false ? state.error : null;
  const previousSuccessIdRef = useRef("");

  const [affectedCount, setAffectedCount] = useState<number | null>(null);
  const [impactFailed, setImpactFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setAffectedCount(null);
    setImpactFailed(false);
    fetchFeeStructureAffectedStudentCount(
      createBrowserSupabaseClient(),
      tenantId,
      tenantSlug,
      feeStructure.id,
    )
      .then((value) => {
        if (!cancelled) setAffectedCount(value);
      })
      .catch(() => {
        if (!cancelled) setImpactFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tenantId, tenantSlug, feeStructure.id]);

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Fee structure updated.");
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
          <input name="id" type="hidden" value={feeStructure.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={feeStructure.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Edit fee structure</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {impactFailed ? (
              <FeedbackMessage tone="error">
                The affected-student count could not be loaded. Try again before
                saving.
              </FeedbackMessage>
            ) : affectedCount === null ? (
              <FeedbackMessage tone="neutral">
                Checking how many students this affects…
              </FeedbackMessage>
            ) : affectedCount > 0 ? (
              <FeedbackMessage tone="neutral">
                Changing this fee structure affects {affectedCount}{" "}
                {affectedCount === 1 ? "student" : "students"} currently
                matching its level/department scope (session and term are not
                factored into this count). The change is audited.
              </FeedbackMessage>
            ) : (
              <FeedbackMessage tone="neutral">
                No students currently match this fee structure&apos;s
                level/department scope (session and term are not factored into
                this count).
              </FeedbackMessage>
            )}
            <FeeStructureFields
              academicOptions={academicOptions}
              defaults={feeStructure}
              errorFieldErrors={error?.fieldErrors}
              feeCategories={feeCategories}
            />
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-fee-structure-update"
              />
              I confirm this fee structure should be updated.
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
            <PendingButton
              disabled={affectedCount === null || impactFailed}
              pendingLabel="Saving"
            >
              Save fee structure
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FeeStructureArchiveDialog({
  tenantId,
  tenantSlug,
  feeStructure,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  feeStructure: FeeStructureRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    archiveFeeStructure,
    initialFinanceActionState,
  );
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Fee structure archived.");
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
          <input name="id" type="hidden" value={feeStructure.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={feeStructure.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Archive fee structure</DialogTitle>
            <DialogDescription>
              Archiving keeps this fee structure in history and stops it from
              being offered for new charges.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm font-medium">
              {feeStructure.name}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-fee-structure-archive"
              />
              I confirm this fee structure should be archived.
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
            <PendingButton pendingLabel="Archiving">
              Archive fee structure
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FeeStructureDeleteDialog({
  tenantId,
  tenantSlug,
  feeStructure,
  open,
  onOpenChange,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  feeStructure: FeeStructureRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    deleteFeeStructure,
    initialFinanceActionState,
  );
  const previousSuccessIdRef = useRef("");

  useEffect(() => {
    if (
      state.ok &&
      state.data.id &&
      state.data.id !== previousSuccessIdRef.current
    ) {
      previousSuccessIdRef.current = state.data.id;
      toast.success(state.message ?? "Fee structure deleted.");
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
          <input name="id" type="hidden" value={feeStructure.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={feeStructure.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>Delete fee structure</DialogTitle>
            <DialogDescription>
              This permanently removes the fee structure and cannot be undone.
              Archive is the safe path for almost every case.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm font-medium">
              {feeStructure.name}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value="confirm-fee-structure-delete"
              />
              I understand this permanently deletes the fee structure.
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
            <PendingButton pendingLabel="Deleting" variant="destructive">
              Delete fee structure
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
