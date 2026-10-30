"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { initialStaffRecordActionState } from "@/features/records/staff-action-states";
import { updateMembershipAssignment } from "@/features/records/staff-actions";

type PendingSelection = {
  roleTemplateId: string;
  roleLabel: string;
  academicLevelIds: string[];
  departmentIds: string[];
  scopeLabel: string;
};

export function MembershipAssignmentForm({
  tenantId,
  tenantSlug,
  membershipId,
  staffName,
  currentRoleTemplateId,
  currentAcademicLevelIds,
  currentDepartmentIds,
  roleTemplateOptions,
  academicLevelOptions,
  departmentOptions,
  onSuccess,
}: {
  tenantId: string;
  tenantSlug: string;
  membershipId: string;
  staffName: string;
  currentRoleTemplateId: string;
  currentAcademicLevelIds: string[];
  currentDepartmentIds: string[];
  roleTemplateOptions: { value: string; label: string }[];
  academicLevelOptions: { value: string; label: string }[];
  departmentOptions: { value: string; label: string }[];
  onSuccess?: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    updateMembershipAssignment,
    initialStaffRecordActionState,
  );
  const selectClassName =
    "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

  const [pendingSelection, setPendingSelection] =
    useState<PendingSelection | null>(null);

  // Close the confirmation dialog on a fresh success transition only, so
  // reopening it later - when isSuccess is still stale-true from a prior
  // submission - does not immediately snap it shut again.
  const previousStateRef = useRef(state);
  useEffect(() => {
    if (state === previousStateRef.current) return;
    previousStateRef.current = state;
    if (state.ok && state.data.id) {
      toast.success(state.message ?? "Role and scope updated.");
      setPendingSelection(null);
      onSuccess?.();
    } else if (!state.ok) {
      toast.error(state.error.message);
    }
  }, [state, onSuccess]);

  function handlePreviewSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const roleTemplateId = String(formData.get("roleTemplateId") ?? "");
    const roleLabel =
      roleTemplateOptions.find((option) => option.value === roleTemplateId)
        ?.label ?? "Unknown role";
    const academicLevelIds = formData.getAll("academicLevelIds").map(String);
    const departmentIds = formData.getAll("departmentIds").map(String);
    const levelLabels = academicLevelOptions
      .filter((option) => academicLevelIds.includes(option.value))
      .map((option) => option.label);
    const departmentLabels = departmentOptions
      .filter((option) => departmentIds.includes(option.value))
      .map((option) => option.label);
    const scopeLabel =
      levelLabels.length === 0 && departmentLabels.length === 0
        ? "Unrestricted"
        : [...levelLabels, ...departmentLabels].join(", ");

    setPendingSelection({
      roleTemplateId,
      roleLabel,
      academicLevelIds,
      departmentIds,
      scopeLabel,
    });
  }

  return (
    <>
      <form onSubmit={handlePreviewSubmit}>
        <fieldset className="grid gap-5 rounded-lg border p-4">
          <legend className="px-1 text-sm font-semibold">Role and scope</legend>

          <label className="grid gap-1 text-sm font-medium">
            Role
            <select
              className={selectClassName}
              defaultValue={currentRoleTemplateId}
              name="roleTemplateId"
            >
              {roleTemplateOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-2">
            <p className="text-sm font-medium">
              Academic levels
              <span className="ml-1 font-normal text-muted-foreground">
                (leave all unchecked for unrestricted)
              </span>
            </p>
            {academicLevelOptions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No academic levels are set up yet.
              </p>
            ) : (
              <div className="grid max-h-40 gap-2 overflow-y-auto rounded-md border p-3">
                {academicLevelOptions.map((option) => (
                  <label
                    className="flex items-center gap-2 text-sm"
                    key={option.value}
                  >
                    <input
                      className="size-4 rounded border-input"
                      defaultChecked={currentAcademicLevelIds.includes(
                        option.value,
                      )}
                      name="academicLevelIds"
                      type="checkbox"
                      value={option.value}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="grid gap-2">
            <p className="text-sm font-medium">
              Departments
              <span className="ml-1 font-normal text-muted-foreground">
                (leave all unchecked for unrestricted)
              </span>
            </p>
            {departmentOptions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No departments are set up yet.
              </p>
            ) : (
              <div className="grid max-h-40 gap-2 overflow-y-auto rounded-md border p-3">
                {departmentOptions.map((option) => (
                  <label
                    className="flex items-center gap-2 text-sm"
                    key={option.value}
                  >
                    <input
                      className="size-4 rounded border-input"
                      defaultChecked={currentDepartmentIds.includes(
                        option.value,
                      )}
                      name="departmentIds"
                      type="checkbox"
                      value={option.value}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            )}
          </div>

          <div>
            <Button size="sm" type="submit" variant="outline">
              Review role and scope change
            </Button>
          </div>
        </fieldset>
      </form>

      <Dialog
        onOpenChange={(open) => {
          if (!open) setPendingSelection(null);
        }}
        open={Boolean(pendingSelection)}
      >
        <DialogContent
          onEscapeKeyDown={(event) => {
            if (isPending) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (isPending) event.preventDefault();
          }}
          showCloseButton={!isPending}
        >
          <form action={formAction}>
            <input name="tenantId" type="hidden" value={tenantId} />
            <input name="tenantSlug" type="hidden" value={tenantSlug} />
            <input name="membershipId" type="hidden" value={membershipId} />
            <input
              name="roleTemplateId"
              type="hidden"
              value={pendingSelection?.roleTemplateId ?? ""}
            />
            {pendingSelection?.academicLevelIds.map((id) => (
              <input
                key={id}
                name="academicLevelIds"
                type="hidden"
                value={id}
              />
            ))}
            {pendingSelection?.departmentIds.map((id) => (
              <input key={id} name="departmentIds" type="hidden" value={id} />
            ))}

            <DialogHeader>
              <DialogTitle>Confirm role and scope change</DialogTitle>
            </DialogHeader>

            <div className="space-y-2 rounded-lg border bg-muted/50 p-4 text-sm">
              <p className="font-medium">Object: {staffName}</p>
              <p className="text-muted-foreground">
                Scope: new role &quot;{pendingSelection?.roleLabel}&quot;,
                scope: {pendingSelection?.scopeLabel}
              </p>
              <p className="text-muted-foreground">
                Side effect: Immediately changes what this person can access -
                no separate propagation step.
              </p>
              <p className="text-muted-foreground">
                Audit consequence: Recorded as membership.updated with the
                previous and new role and scope.
              </p>
            </div>

            <DialogFooter>
              <Button
                disabled={isPending}
                onClick={() => setPendingSelection(null)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <PendingButton pendingLabel="Saving">
                Confirm role and scope change
              </PendingButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
