"use client";

import { useState } from "react";

import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import {
  QuestionBankArchiveDialog,
  QuestionBankCreateDialog,
  QuestionBankDeleteDialog,
  QuestionBankEditDialog,
} from "@/features/examinations/components/question-bank-dialogs";
import { QuestionEditorSheet } from "@/features/examinations/components/question-editor-sheet";
import { fetchQuestionBanks } from "@/features/examinations/question-bank-list-query";
import type { QuestionBankRow } from "@/features/examinations/question-bank-list-query";
import type { ExaminationAcademicOptions } from "@/features/examinations/examination-queries";

function scopeSummary(bank: QuestionBankRow) {
  const parts = [
    bank.subjectName,
    bank.academicLevelName,
    bank.departmentName,
  ].filter(Boolean);
  return parts.join(" · ");
}

// User request: mirror creator-scoped assessment editing onto question
// banks/questions - a Teacher can view every bank/question within scope
// (unchanged, collaborative/scope-based) but can only edit/archive/delete
// the ones they created. A null creator (pre-existing rows from before
// creator tracking existed) is treated as unclaimed, permitting any
// in-scope manager, matching has_question_bank_edit_authority's exact SQL
// semantics.
function canEditQuestionBankRecord(
  createdByProfileId: string | null,
  currentProfileId: string,
  canOverrideCreatorLock: boolean,
) {
  return (
    canOverrideCreatorLock ||
    createdByProfileId === null ||
    createdByProfileId === currentProfileId
  );
}

export function QuestionBankWorkspace({
  tenantId,
  tenantSlug,
  academicOptions,
  initialQuestionBanks,
  canManage,
  canOverrideCreatorLock,
  currentProfileId,
}: {
  tenantId: string;
  tenantSlug: string;
  academicOptions: ExaminationAcademicOptions;
  initialQuestionBanks: QuestionBankRow[];
  canManage: boolean;
  canOverrideCreatorLock: boolean;
  currentProfileId: string;
}) {
  const [questionBanks, setQuestionBanks] = useState(initialQuestionBanks);
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<QuestionBankRow | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<QuestionBankRow | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<QuestionBankRow | null>(
    null,
  );
  const [questionsTarget, setQuestionsTarget] =
    useState<QuestionBankRow | null>(null);

  async function refetch() {
    const supabase = createBrowserSupabaseClient();
    setQuestionBanks(await fetchQuestionBanks(supabase, tenantId));
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border">
        <div className="flex flex-col justify-between gap-2 border-b p-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-semibold">Question banks</h2>
            <p className="text-sm text-muted-foreground">
              Reusable question sets, scoped to a subject and optionally an
              academic level or department.
            </p>
          </div>
          {canManage ? (
            <Button onClick={() => setCreateOpen(true)} type="button">
              Add question bank
            </Button>
          ) : null}
        </div>

        {questionBanks.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No question banks yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Scope</TableHead>
                  <TableHead>Created by</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {questionBanks.map((bank) => {
                  const canEditRecord = canEditQuestionBankRecord(
                    bank.createdByProfileId,
                    currentProfileId,
                    canOverrideCreatorLock,
                  );
                  return (
                    <TableRow key={bank.id}>
                      <TableCell className="font-medium">
                        <button
                          className="text-left underline-offset-4 hover:underline"
                          onClick={() => setQuestionsTarget(bank)}
                          type="button"
                        >
                          {bank.name}
                        </button>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {scopeSummary(bank)}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {bank.createdByDisplayName ?? "—"}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            bank.status === "archived" ? "muted" : "default"
                          }
                        >
                          {bank.status === "archived" ? "Archived" : "Active"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <AdminRowActions
                          actions={[
                            {
                              label: "Manage questions",
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setQuestionsTarget(bank);
                                  }}
                                >
                                  Manage questions
                                </DropdownMenuItem>
                              ),
                            },
                            {
                              label: "Edit",
                              available:
                                canManage &&
                                canEditRecord &&
                                bank.status !== "archived",
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setEditTarget(bank);
                                  }}
                                >
                                  Edit
                                </DropdownMenuItem>
                              ),
                            },
                            {
                              label: "Archive",
                              available:
                                canManage &&
                                canEditRecord &&
                                bank.status !== "archived",
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setArchiveTarget(bank);
                                  }}
                                >
                                  Archive
                                </DropdownMenuItem>
                              ),
                            },
                            {
                              label: "Delete",
                              available: canManage && canEditRecord,
                              element: (
                                <DropdownMenuItem
                                  onSelect={(event) => {
                                    event.preventDefault();
                                    setDeleteTarget(bank);
                                  }}
                                  variant="destructive"
                                >
                                  Delete
                                </DropdownMenuItem>
                              ),
                            },
                          ]}
                          label={`${bank.name} actions`}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <QuestionBankCreateDialog
        academicOptions={academicOptions}
        onMutated={refetch}
        onOpenChange={setCreateOpen}
        open={createOpen}
        tenantId={tenantId}
        tenantSlug={tenantSlug}
      />
      {editTarget ? (
        <QuestionBankEditDialog
          academicOptions={academicOptions}
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          open={Boolean(editTarget)}
          questionBank={editTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {archiveTarget ? (
        <QuestionBankArchiveDialog
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setArchiveTarget(null);
          }}
          open={Boolean(archiveTarget)}
          questionBank={archiveTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {deleteTarget ? (
        <QuestionBankDeleteDialog
          onMutated={refetch}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          open={Boolean(deleteTarget)}
          questionBank={deleteTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
      {questionsTarget ? (
        <QuestionEditorSheet
          canManage={canManage}
          canOverrideCreatorLock={canOverrideCreatorLock}
          currentProfileId={currentProfileId}
          onOpenChange={(open) => {
            if (!open) setQuestionsTarget(null);
          }}
          open={Boolean(questionsTarget)}
          questionBank={questionsTarget}
          tenantId={tenantId}
          tenantSlug={tenantSlug}
        />
      ) : null}
    </div>
  );
}
