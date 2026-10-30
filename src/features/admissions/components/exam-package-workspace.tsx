"use client";

import { startTransition, useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { PendingButton } from "@/components/ui/pending-button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { initialAdmissionsExamActionState } from "@/features/admissions/action-states";
import {
  AdmissionsExamPackageArchiveDialog,
  AdmissionsExamPackageCreateDialog,
  AdmissionsExamPackageEditDialog,
} from "@/features/admissions/components/exam-package-dialogs";
import { ExamPackageAssignDialog } from "@/features/admissions/components/exam-package-assign-dialog";
import {
  addAdmissionsExamsToPackage,
  removeAdmissionsExamFromPackage,
} from "@/features/admissions/exam-package-actions";
import {
  fetchAdmissionPeriodOptions,
  fetchAdmissionsExamPackageItems,
  fetchAdmissionsExamPackages,
  type AdmissionPeriodOption,
  type AdmissionsExamPackageItemRow,
  type AdmissionsExamPackageRow,
} from "@/features/admissions/exam-package-list-query";
import {
  ADMISSIONS_EXAM_STATUS_LABELS,
  fetchAdmissionsExams,
  type AdmissionsExamRow,
} from "@/features/admissions/exam-list-query";

// Much simpler than ExamQuestionPicker - packages pick from a short list of
// existing admissions_exams (not hundreds of questions across banks), so no
// browse filters, auto-pick, or points distribution are needed here.
function ExamPackageItemsSheet({
  tenantId,
  tenantSlug,
  examPackage,
  canManage,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  examPackage: AdmissionsExamPackageRow;
  canManage: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [items, setItems] = useState<AdmissionsExamPackageItemRow[]>([]);
  const [availableExams, setAvailableExams] = useState<AdmissionsExamRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  const [addState, addFormAction, isAdding] = useActionState(
    addAdmissionsExamsToPackage,
    initialAdmissionsExamActionState,
  );

  async function refetch() {
    setLoading(true);
    const supabase = createBrowserSupabaseClient();
    const [itemRows, examRows] = await Promise.all([
      fetchAdmissionsExamPackageItems(supabase, tenantId, examPackage.id),
      fetchAdmissionsExams(supabase, tenantId),
    ]);
    setItems(itemRows);
    setAvailableExams(examRows.filter((exam) => exam.status !== "archived"));
    setLoading(false);
  }

  useEffect(() => {
    refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examPackage.id]);

  useEffect(() => {
    if (addState.ok && addState.data.id) {
      toast.success(addState.message ?? "Exams added.");
      setCheckedIds(new Set());
      refetch();
    }
    if (!addState.ok && addState.error.code !== "IDLE") {
      toast.error(addState.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addState]);

  const attachedExamIds = new Set(items.map((item) => item.admissionsExamId));
  const selectableExams = availableExams.filter(
    (exam) => !attachedExamIds.has(exam.id),
  );

  function toggleExam(examId: string) {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(examId)) {
        next.delete(examId);
      } else {
        next.add(examId);
      }
      return next;
    });
  }

  function handleAdd() {
    const formData = new FormData();
    formData.set("tenantId", tenantId);
    formData.set("tenantSlug", tenantSlug);
    formData.set("packageId", examPackage.id);
    formData.set(
      "admissionsExamIdsJson",
      JSON.stringify(Array.from(checkedIds)),
    );
    startTransition(() => {
      addFormAction(formData);
    });
  }

  return (
    <Sheet onOpenChange={onOpenChange} open>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{examPackage.title}</SheetTitle>
          <SheetDescription>
            Group exams into this package for one admission cycle.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 px-4 pb-6">
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <>
              {canManage ? (
                <div className="space-y-2 rounded-lg border p-3">
                  <p className="text-sm font-semibold">Add exams</p>
                  {selectableExams.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Every available exam is already in this package.
                    </p>
                  ) : (
                    <ul className="max-h-64 space-y-2 overflow-y-auto">
                      {selectableExams.map((exam) => (
                        <label
                          className="flex items-center gap-2 rounded-md border p-2 text-sm has-[:checked]:border-primary"
                          key={exam.id}
                        >
                          <Checkbox
                            checked={checkedIds.has(exam.id)}
                            onCheckedChange={() => toggleExam(exam.id)}
                          />
                          <span className="flex-1">{exam.title}</span>
                          <Badge variant="outline">
                            {ADMISSIONS_EXAM_STATUS_LABELS[exam.status]}
                          </Badge>
                        </label>
                      ))}
                    </ul>
                  )}
                  <Button
                    disabled={checkedIds.size === 0 || isAdding}
                    onClick={handleAdd}
                    type="button"
                  >
                    {isAdding
                      ? "Adding…"
                      : `Add ${checkedIds.size} selected exam${checkedIds.size === 1 ? "" : "s"}`}
                  </Button>
                </div>
              ) : null}

              <div className="space-y-2 rounded-lg border p-3">
                <p className="text-sm font-semibold">
                  In this package ({items.length})
                </p>
                {items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No exams attached yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {items.map((item) => (
                      <ExamPackageItemRowView
                        canManage={canManage}
                        item={item}
                        key={item.id}
                        onMutated={refetch}
                        tenantId={tenantId}
                        tenantSlug={tenantSlug}
                      />
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// Remove has no confirmation ceremony, mirroring the exam question picker's
// own remove-row precedent - each row owns its own remove Server Action
// state directly.
function ExamPackageItemRowView({
  tenantId,
  tenantSlug,
  item,
  canManage,
  onMutated,
}: {
  tenantId: string;
  tenantSlug: string;
  item: AdmissionsExamPackageItemRow;
  canManage: boolean;
  onMutated: () => void;
}) {
  const [state, formAction, isPending] = useActionState(
    removeAdmissionsExamFromPackage,
    initialAdmissionsExamActionState,
  );

  useEffect(() => {
    if (state.ok && state.data.id) {
      toast.success(state.message ?? "Exam removed from package.");
      onMutated();
    }
    if (!state.ok && !state.error.fieldErrors) {
      toast.error(state.error.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <li className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm">
      <span className="flex-1">
        <Badge className="mr-2" variant="outline">
          #{item.sequence}
        </Badge>
        {item.examTitle}
      </span>
      {canManage ? (
        <form action={formAction}>
          <input name="tenantId" type="hidden" value={tenantId} />
          <input name="tenantSlug" type="hidden" value={tenantSlug} />
          <input name="id" type="hidden" value={item.id} />
          <PendingButton
            disabled={isPending}
            pendingLabel="Removing"
            size="sm"
            type="submit"
            variant="ghost"
          >
            Remove
          </PendingButton>
        </form>
      ) : null}
    </li>
  );
}

export function ExamPackageWorkspace({
  tenantId,
  tenantSlug,
  initialExamPackages,
  admissionPeriodOptions,
  canManage,
}: {
  tenantId: string;
  tenantSlug: string;
  initialExamPackages: AdmissionsExamPackageRow[];
  admissionPeriodOptions: AdmissionPeriodOption[];
  canManage: boolean;
}) {
  const [examPackages, setExamPackages] = useState(initialExamPackages);
  const [periodOptions, setPeriodOptions] = useState(admissionPeriodOptions);
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<AdmissionsExamPackageRow | null>(
    null,
  );
  const [archiveTarget, setArchiveTarget] =
    useState<AdmissionsExamPackageRow | null>(null);
  const [itemsTarget, setItemsTarget] =
    useState<AdmissionsExamPackageRow | null>(null);
  const [assignTarget, setAssignTarget] =
    useState<AdmissionsExamPackageRow | null>(null);

  async function refetch() {
    const supabase = createBrowserSupabaseClient();
    const [packages, periods] = await Promise.all([
      fetchAdmissionsExamPackages(supabase, tenantId),
      fetchAdmissionPeriodOptions(supabase, tenantId),
    ]);
    setExamPackages(packages);
    setPeriodOptions(periods);
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border">
        <div className="flex flex-col justify-between gap-2 border-b p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-semibold">Exam packages</h2>
            <p className="text-sm text-muted-foreground">
              Group entrance exams together for one admission cycle so they can
              be assigned and reviewed as a set.
            </p>
          </div>
          {canManage ? (
            <Button onClick={() => setCreateOpen(true)} type="button">
              Add package
            </Button>
          ) : null}
        </div>

        {examPackages.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No exam packages yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title</TableHead>
                  <TableHead>Admission period</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {examPackages.map((examPackage) => (
                  <TableRow key={examPackage.id}>
                    <TableCell className="font-medium">
                      <button
                        className="text-left underline-offset-4 hover:underline"
                        onClick={() => setItemsTarget(examPackage)}
                        type="button"
                      >
                        {examPackage.title}
                      </button>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {examPackage.admissionPeriodTitle ?? "—"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          examPackage.status === "archived"
                            ? "muted"
                            : "default"
                        }
                      >
                        {examPackage.status === "archived"
                          ? "Archived"
                          : "Active"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <AdminRowActions
                        actions={[
                          {
                            label: "Manage exams",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setItemsTarget(examPackage);
                                }}
                              >
                                Manage exams
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Assign to prospects",
                            available:
                              canManage && examPackage.status !== "archived",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setAssignTarget(examPackage);
                                }}
                              >
                                Assign to prospects
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "View results",
                            href: `/${tenantSlug}/admissions/exam-packages/${examPackage.id}/results`,
                          },
                          {
                            label: "Edit",
                            available:
                              canManage && examPackage.status !== "archived",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setEditTarget(examPackage);
                                }}
                              >
                                Edit
                              </DropdownMenuItem>
                            ),
                          },
                          {
                            label: "Archive",
                            available:
                              canManage && examPackage.status !== "archived",
                            element: (
                              <DropdownMenuItem
                                onSelect={(event) => {
                                  event.preventDefault();
                                  setArchiveTarget(examPackage);
                                }}
                              >
                                Archive
                              </DropdownMenuItem>
                            ),
                          },
                        ]}
                        label={`${examPackage.title} actions`}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <AdmissionsExamPackageCreateDialog
        admissionPeriodOptions={periodOptions}
        onMutated={refetch}
        onOpenChange={setCreateOpen}
        open={createOpen}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
      {editTarget ? (
        <AdmissionsExamPackageEditDialog
          admissionPeriodOptions={periodOptions}
          examPackage={editTarget}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          open={Boolean(editTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {archiveTarget ? (
        <AdmissionsExamPackageArchiveDialog
          examPackage={archiveTarget}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setArchiveTarget(null);
          }}
          open={Boolean(archiveTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {itemsTarget ? (
        <ExamPackageItemsSheet
          canManage={canManage}
          examPackage={itemsTarget}
          onOpenChange={(open) => {
            if (!open) setItemsTarget(null);
          }}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {assignTarget ? (
        <ExamPackageAssignDialog
          examPackage={assignTarget}
          onOpenChange={(open) => {
            if (!open) setAssignTarget(null);
          }}
          open={Boolean(assignTarget)}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </div>
  );
}
