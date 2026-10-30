"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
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
import { convertProspect } from "@/features/admissions/conversion-action";
import { initialConversionActionState } from "@/features/admissions/action-states";
import type { AcademicOption } from "@/features/admissions/application-detail-query";

export function ProspectConversionDialog({
  tenantId,
  tenantSlug,
  prospect,
  expectedUpdatedAt,
  missingLabels,
  guardians,
  levels,
  departments,
  requireDepartment,
  accountRequirement,
  onSuccess,
  hideTrigger,
  open: controlledOpen,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  prospect: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    dateOfBirth: string | null;
  };
  expectedUpdatedAt: string;
  missingLabels: string[];
  guardians: {
    id: string;
    name: string;
    relationship: string;
    primary: boolean;
  }[];
  levels: AcademicOption[];
  departments: AcademicOption[];
  requireDepartment: boolean;
  accountRequirement: "required" | "optional" | "disabled";
  onSuccess: () => void;
  // Controlled mode (mirrors ArchiveProspectButton's own hideTrigger/open/
  // onOpenChange pattern) - lets a caller (e.g. a dropdown row action) drive
  // this dialog instead of it owning its own trigger button.
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = onOpenChange ?? setUncontrolledOpen;
  const [requestAccount, setRequestAccount] = useState(
    accountRequirement === "required",
  );
  const [state, action, pending] = useActionState(
    convertProspect,
    initialConversionActionState,
  );
  const previous = useRef(state);
  useEffect(() => {
    setRequestAccount(accountRequirement === "required");
  }, [accountRequirement]);
  useEffect(() => {
    if (previous.current === state) return;
    previous.current = state;
    if (state.ok && state.data.studentId) {
      toast.success(state.message ?? "Prospect converted.");
      onSuccess();
    } else if (!state.ok) toast.error(state.error.message);
  }, [state, onSuccess]);
  const field =
    "h-10 rounded-md border border-input bg-background px-3 text-sm";
  const blocked = missingLabels.length > 0 || levels.length === 0;
  return (
    <>
      {hideTrigger ? null : (
        <Button type="button" onClick={() => setOpen(true)}>
          Convert to student
        </Button>
      )}
      <Dialog open={open} onOpenChange={(value) => !pending && setOpen(value)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <form action={action} className="space-y-5">
            <input type="hidden" name="tenantId" value={tenantId} />
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="prospectId" value={prospect.id} />
            <input
              type="hidden"
              name="expectedUpdatedAt"
              value={expectedUpdatedAt}
            />
            <input
              type="hidden"
              name="requestAccount"
              value={String(requestAccount)}
            />
            <DialogHeader>
              <DialogTitle>Convert accepted prospect</DialogTitle>
              <DialogDescription>
                Review inherited data, placement, guardian links, and permanent
                side effects before confirming.
              </DialogDescription>
            </DialogHeader>

            {missingLabels.length ? (
              <section className="rounded-lg border border-destructive/40 p-4">
                <h3 className="font-semibold text-destructive">
                  Conversion blockers
                </h3>
                <ul className="mt-2 list-disc pl-5 text-sm">
                  {missingLabels.map((label) => (
                    <li key={label}>{label}</li>
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="space-y-2 rounded-lg border p-4">
              <h3 className="font-semibold">Resulting student record</h3>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Name</dt>
                  <dd>
                    {prospect.firstName} {prospect.lastName}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Date of birth</dt>
                  <dd>{prospect.dateOfBirth ?? "Not provided"}</dd>
                </div>
              </dl>
              <div className="grid gap-3 pt-2 sm:grid-cols-2">
                <label className="grid gap-1 text-sm font-medium">
                  Admission number
                  <input
                    className={field}
                    name="admissionNumber"
                    maxLength={60}
                  />
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  Gender
                  <input className={field} name="gender" maxLength={30} />
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  Class / academic level
                  <select
                    className={field}
                    name="academicLevelId"
                    required
                    defaultValue=""
                  >
                    <option value="" disabled>
                      Choose placement
                    </option>
                    {levels.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  Department
                  <select
                    className={field}
                    name="departmentId"
                    defaultValue=""
                    required={requireDepartment}
                  >
                    <option value="">Not specified</option>
                    {departments.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </section>

            <section className="space-y-2 rounded-lg border p-4">
              <h3 className="font-semibold">Guardian links preserved</h3>
              {guardians.length ? (
                <ul className="list-disc pl-5 text-sm">
                  {guardians.map((guardian) => (
                    <li key={guardian.id}>
                      {guardian.name} — {guardian.relationship}
                      {guardian.primary ? " (primary)" : ""}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No guardian links will be copied.
                </p>
              )}
            </section>

            <section className="space-y-3 rounded-lg border p-4">
              <h3 className="font-semibold">Student account</h3>
              <p className="text-sm text-muted-foreground">
                {accountRequirement === "required"
                  ? "This school requires a student login account."
                  : accountRequirement === "optional"
                    ? "A student login account is optional."
                    : "Student login accounts are disabled for this school."}
              </p>
              {accountRequirement === "optional" ? (
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={requestAccount}
                    onChange={(event) =>
                      setRequestAccount(event.target.checked)
                    }
                  />
                  Create a student login account
                </label>
              ) : null}
              {requestAccount ? (
                <label className="grid gap-1 text-sm font-medium">
                  Account email
                  <input
                    className={field}
                    name="accountEmail"
                    type="email"
                    required
                    defaultValue={prospect.email ?? ""}
                  />
                </label>
              ) : (
                <input type="hidden" name="accountEmail" value="" />
              )}
            </section>

            <section className="rounded-lg border p-4 text-sm">
              <h3 className="font-semibold">Audit consequence</h3>
              <p className="text-muted-foreground">
                Confirmation creates the student, preserves guardian links,
                marks this prospect converted, and records linked prospect and
                student audit events. This cannot be reversed here.
              </p>
            </section>

            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                type="checkbox"
                name="confirmation"
                value="confirm-prospect-conversion"
                required
                disabled={blocked}
              />
              I confirm this accepted prospect should become a student record.
            </label>
            {!state.ok && state.error.fieldErrors ? (
              <p className="text-sm text-destructive">
                {Object.values(state.error.fieldErrors).flat()[0]}
              </p>
            ) : null}
            {state.ok && state.data.studentId ? (
              <p className="text-sm text-emerald-700">
                Student created.{" "}
                <Link
                  className="underline"
                  href={`/${tenantSlug}/records/students`}
                >
                  Open Student records
                </Link>
                .
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setOpen(false)}
              >
                Close
              </Button>
              <PendingButton pendingLabel="Converting" disabled={blocked}>
                Confirm conversion
              </PendingButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
