"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { PendingButton } from "@/components/ui/pending-button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { initialFinanceActionState } from "@/features/finance/action-states";
import { FINANCE_CATEGORY_STATUS_LABELS } from "@/features/finance/finance-constants";
import type { FinanceActionState } from "@/features/finance/finance-actions";
import type { FinanceCategoryRow } from "@/features/finance/finance-queries";
import type { FinanceCategoryKind } from "@/features/finance/finance-schemas";

type CategoryAction = (
  previousState: FinanceActionState,
  formData: FormData,
) => Promise<FinanceActionState>;

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function useCategoryAction(action: CategoryAction, onSuccess: () => void) {
  const [state, formAction, isPending] = useActionState(
    action,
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
      toast.success(state.message ?? "Saved.");
      onSuccess();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return { state, formAction, isPending, error };
}

// A virtual row renders alongside real categories but isn't a
// payment_categories database row at all (Story 11.3, Scope Decision #5) -
// this component stays kind-agnostic and unaware of what a virtual row
// actually represents (Paystack or otherwise); it just renders whatever
// it's given, read-only, with no edit/archive/delete action.
export type VirtualCategoryRow = {
  id: string;
  name: string;
  description: string;
};

export function CategoryManager({
  kind,
  title,
  description,
  tenantId,
  tenantSlug,
  categories,
  virtualRows = [],
  canManage,
  actions,
  onMutated,
}: {
  kind: FinanceCategoryKind;
  title: string;
  description: string;
  tenantId: string;
  tenantSlug: string;
  categories: FinanceCategoryRow[];
  virtualRows?: VirtualCategoryRow[];
  canManage: boolean;
  actions: {
    create: CategoryAction;
    update: CategoryAction;
    archive: CategoryAction;
    delete: CategoryAction;
  };
  onMutated: () => void;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<FinanceCategoryRow | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<FinanceCategoryRow | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<FinanceCategoryRow | null>(
    null,
  );

  return (
    <div className="rounded-lg border">
      <div className="flex flex-col justify-between gap-2 border-b p-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {canManage ? (
          <Button onClick={() => setCreateOpen(true)} type="button">
            Add {kind === "fee" ? "fee" : "payment"} category
          </Button>
        ) : null}
      </div>

      {categories.length === 0 && virtualRows.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">
          No {kind === "fee" ? "fee" : "payment"} categories yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Status</TableHead>
                {canManage ? <TableHead>Actions</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {categories.map((category) => (
                <TableRow key={category.id}>
                  <TableCell className="font-medium">{category.name}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {category.description ?? "—"}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        category.status === "archived" ? "muted" : "default"
                      }
                    >
                      {FINANCE_CATEGORY_STATUS_LABELS[category.status]}
                    </Badge>
                  </TableCell>
                  {canManage ? (
                    <TableCell>
                      <AdminRowActions
                        actions={[
                          {
                            label: "Edit",
                            available: category.status !== "archived",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setEditTarget(category);
                                }}
                              >
                                Edit
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Archive",
                            available: category.status !== "archived",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setArchiveTarget(category);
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
                                  setDeleteTarget(category);
                                }}
                                variant="destructive"
                              >
                                Delete
                              </DropdownMenuItem>
                            ),
                          },
                        ]}
                        label={`${category.name} actions`}
                      />
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
              {virtualRows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-medium">{row.name}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {row.description}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">Automatic</Badge>
                  </TableCell>
                  {canManage ? (
                    <TableCell className="text-sm text-muted-foreground">
                      Managed automatically
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <CreateCategoryDialog
        action={actions.create}
        kind={kind}
        onMutated={onMutated}
        onOpenChange={setCreateOpen}
        open={createOpen}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
      {editTarget ? (
        <EditCategoryDialog
          action={actions.update}
          category={editTarget}
          kind={kind}
          onMutated={onMutated}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          open={Boolean(editTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {archiveTarget ? (
        <ArchiveCategoryDialog
          action={actions.archive}
          category={archiveTarget}
          kind={kind}
          onMutated={onMutated}
          onOpenChange={(open) => {
            if (!open) setArchiveTarget(null);
          }}
          open={Boolean(archiveTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {deleteTarget ? (
        <DeleteCategoryDialog
          action={actions.delete}
          category={deleteTarget}
          kind={kind}
          onMutated={onMutated}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          open={Boolean(deleteTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </div>
  );
}

function CreateCategoryDialog({
  kind,
  tenantId,
  tenantSlug,
  open,
  onOpenChange,
  onMutated,
  action,
}: {
  kind: FinanceCategoryKind;
  tenantId: string;
  tenantSlug: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
  action: CategoryAction;
}) {
  const { formAction, isPending, error } = useCategoryAction(action, () => {
    onOpenChange(false);
    onMutated();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <DialogHeader>
            <DialogTitle>
              Add {kind === "fee" ? "fee" : "payment"} category
            </DialogTitle>
            <DialogDescription>
              {kind === "fee"
                ? "Categories describe what a fee is for, e.g. Tuition or Transport."
                : "Categories describe how a payment was made, e.g. Cash or Bank Transfer."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <label className="grid gap-1 text-sm font-medium">
              Name
              <input className={inputClass} name="name" required />
              {error?.fieldErrors?.name?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.name[0]}
                </span>
              ) : null}
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Description (optional)
              <textarea className={inputClass} name="description" rows={2} />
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
            <PendingButton pendingLabel="Creating">Add category</PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditCategoryDialog({
  kind,
  category,
  tenantId,
  tenantSlug,
  open,
  onOpenChange,
  onMutated,
  action,
}: {
  kind: FinanceCategoryKind;
  category: FinanceCategoryRow;
  tenantId: string;
  tenantSlug: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
  action: CategoryAction;
}) {
  const { formAction, isPending, error } = useCategoryAction(action, () => {
    onOpenChange(false);
    onMutated();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={category.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={category.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>
              Edit {kind === "fee" ? "fee" : "payment"} category
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <label className="grid gap-1 text-sm font-medium">
              Name
              <input
                className={inputClass}
                defaultValue={category.name}
                name="name"
                required
              />
              {error?.fieldErrors?.name?.[0] ? (
                <span className="text-xs text-destructive">
                  {error.fieldErrors.name[0]}
                </span>
              ) : null}
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Description (optional)
              <textarea
                className={inputClass}
                defaultValue={category.description ?? ""}
                name="description"
                rows={2}
              />
            </label>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value={`confirm-${kind}-category-update`}
              />
              I confirm this category should be updated.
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
            <PendingButton pendingLabel="Saving">Save category</PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ArchiveCategoryDialog({
  kind,
  category,
  tenantId,
  tenantSlug,
  open,
  onOpenChange,
  onMutated,
  action,
}: {
  kind: FinanceCategoryKind;
  category: FinanceCategoryRow;
  tenantId: string;
  tenantSlug: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
  action: CategoryAction;
}) {
  const { formAction, isPending } = useCategoryAction(action, () => {
    onOpenChange(false);
    onMutated();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={category.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={category.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>
              Archive {kind === "fee" ? "fee" : "payment"} category
            </DialogTitle>
            <DialogDescription>
              Archiving keeps this category in history. It stops appearing as an
              option for new {kind === "fee" ? "fee structures" : "payments"}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm font-medium">
              {category.name}
            </p>
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value={`confirm-${kind}-category-archive`}
              />
              I confirm this category should be archived.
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
              Archive category
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteCategoryDialog({
  kind,
  category,
  tenantId,
  tenantSlug,
  open,
  onOpenChange,
  onMutated,
  action,
}: {
  kind: FinanceCategoryKind;
  category: FinanceCategoryRow;
  tenantId: string;
  tenantSlug: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMutated: () => void;
  action: CategoryAction;
}) {
  const { formAction, isPending, error } = useCategoryAction(action, () => {
    onOpenChange(false);
    onMutated();
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={!isPending}>
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={category.id} />
          <input
            name="expectedUpdatedAt"
            type="hidden"
            value={category.updatedAt}
          />
          <DialogHeader>
            <DialogTitle>
              Delete {kind === "fee" ? "fee" : "payment"} category
            </DialogTitle>
            <DialogDescription>
              This permanently removes the category and cannot be undone.
              Archive is the safe path — deletion is blocked if any{" "}
              {kind === "fee" ? "fee structures" : "payment records"} reference
              this category.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="rounded-lg border bg-muted/50 p-4 text-sm font-medium">
              {category.name}
            </p>
            {error && !error.fieldErrors ? (
              <p className="text-sm text-destructive">{error.message}</p>
            ) : null}
            <label className="flex items-start gap-2 text-sm font-medium">
              <input
                className="mt-1 h-4 w-4"
                name="confirmation"
                required
                type="checkbox"
                value={`confirm-${kind}-category-delete`}
              />
              I understand this permanently deletes the category.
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
              Delete category
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
