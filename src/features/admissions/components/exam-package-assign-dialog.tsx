"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  assignAdmissionsExamPackage,
  listAdmissionsExamCandidateProspects,
  type AdmissionsExamCandidateProspect,
  type AssignedAdmissionsExamAccessCode,
} from "@/features/admissions/exam-assignment-actions";
import { fetchAdmissionsExamPackageItems } from "@/features/admissions/exam-package-list-query";
import type { AdmissionsExamPackageRow } from "@/features/admissions/exam-package-list-query";
import { prospectStatusLabel } from "@/features/records/prospect-constants";

const ALL_VALUE = "__all__";

const inputClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function candidateName(candidate: AdmissionsExamCandidateProspect) {
  return `${candidate.firstName} ${candidate.lastName}`;
}

function downloadCodesCsv(
  packageTitle: string,
  codes: AssignedAdmissionsExamAccessCode[],
  candidatesById: Map<string, AdmissionsExamCandidateProspect>,
  examTitleById: Map<string, string>,
) {
  const rows = [
    ["Prospect", "Exam", "Code", "PIN"],
    ...codes.map((code) => {
      const candidate = candidatesById.get(code.prospectId);
      return [
        candidate ? candidateName(candidate) : code.prospectId,
        examTitleById.get(code.admissionsExamId) ?? code.admissionsExamId,
        code.code,
        code.pin,
      ];
    }),
  ];
  const csv = rows
    .map((row) =>
      row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","),
    )
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${packageTitle.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-access-codes.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

// Closest analog is examinations/components/assessment-access-code-dialog.tsx
// (the existing explicit staff-driven student picker), but not forked from
// it - the candidate RPC here has a fundamentally different shape (no
// server-side search param, every non-deleted prospect returned regardless
// of status - "it dosent have to be enforced... it could be a filter", per
// 000093's own header) so client-side search/filter replaces the debounced
// server search entirely, and results are grouped per prospect across
// potentially several exams (one package can hold more than one exam),
// not one code per row.
export function ExamPackageAssignDialog({
  tenantId,
  tenantSlug,
  examPackage,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  examPackage: AdmissionsExamPackageRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [prospects, setProspects] = useState<AdmissionsExamCandidateProspect[]>(
    [],
  );
  const [examTitleById, setExamTitleById] = useState<Map<string, string>>(
    new Map(),
  );
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState(ALL_VALUE);
  const [hideIncomplete, setHideIncomplete] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assigning, setAssigning] = useState(false);
  const [codes, setCodes] = useState<AssignedAdmissionsExamAccessCode[] | null>(
    null,
  );

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    const supabase = createBrowserSupabaseClient();
    Promise.all([
      listAdmissionsExamCandidateProspects(tenantId, tenantSlug),
      fetchAdmissionsExamPackageItems(supabase, tenantId, examPackage.id),
    ])
      .then(([candidateResult, items]) => {
        if (!candidateResult.ok) {
          toast.error(candidateResult.error.message);
          setProspects([]);
        } else {
          setProspects(candidateResult.data.prospects);
        }
        setExamTitleById(
          new Map(items.map((item) => [item.admissionsExamId, item.examTitle])),
        );
      })
      .finally(() => setLoading(false));
  }, [open, tenantId, tenantSlug, examPackage.id]);

  const candidatesById = useMemo(
    () => new Map(prospects.map((p) => [p.prospectId, p])),
    [prospects],
  );

  const statusOptions = useMemo(() => {
    const seen = new Set(prospects.map((p) => p.status));
    return Array.from(seen).sort();
  }, [prospects]);

  // Both filters are OFF by default (matching the RPC's own "not enforced"
  // design) - search, status, and "hide incomplete" are optional narrowing
  // a manager can apply, never a default restriction on who is selectable.
  const filteredProspects = prospects.filter((prospect) => {
    if (statusFilter !== ALL_VALUE && prospect.status !== statusFilter)
      return false;
    if (hideIncomplete && prospect.missingRequiredCount > 0) return false;
    if (
      search.trim() &&
      !candidateName(prospect)
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    )
      return false;
    return true;
  });

  const allVisibleSelected =
    filteredProspects.length > 0 &&
    filteredProspects.every((p) => selected.has(p.prospectId));

  function toggleSelected(prospectId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(prospectId)) next.delete(prospectId);
      else next.add(prospectId);
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const p of filteredProspects) next.delete(p.prospectId);
      } else {
        for (const p of filteredProspects) next.add(p.prospectId);
      }
      return next;
    });
  }

  async function handleAssign() {
    setAssigning(true);
    const result = await assignAdmissionsExamPackage(
      tenantId,
      tenantSlug,
      examPackage.id,
      Array.from(selected),
    );
    setAssigning(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setCodes(result.data.codes);
  }

  function copyRow(code: AssignedAdmissionsExamAccessCode) {
    navigator.clipboard.writeText(`Code: ${code.code}  PIN: ${code.pin}`);
    toast.success("Copied.");
  }

  function reset() {
    setSearch("");
    setStatusFilter(ALL_VALUE);
    setHideIncomplete(false);
    setSelected(new Set());
    setCodes(null);
  }

  const groupedCodes = useMemo(() => {
    if (!codes) return [];
    const byProspect = new Map<string, AssignedAdmissionsExamAccessCode[]>();
    for (const code of codes) {
      const existing = byProspect.get(code.prospectId) ?? [];
      existing.push(code);
      byProspect.set(code.prospectId, existing);
    }
    return Array.from(byProspect.entries());
  }, [codes]);

  return (
    <Dialog
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
      open={open}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Assign to prospects — {examPackage.title}</DialogTitle>
          <DialogDescription>
            {codes === null
              ? "Select who to assign this package to. One access code and PIN are generated per exam in the package. Selecting a prospect already assigned regenerates their codes - the old codes stop working."
              : `Deliver these to prospects outside the app - PINs are shown only once. They enter them at /exam/${tenantSlug}, under the "Prospect" tab.`}
          </DialogDescription>
        </DialogHeader>

        {codes === null ? (
          <div className="space-y-3 py-2">
            <input
              className={inputClass}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name"
              value={search}
            />
            <div className="flex flex-wrap items-center gap-2">
              <select
                className={inputClass}
                onChange={(event) => setStatusFilter(event.target.value)}
                value={statusFilter}
              >
                <option value={ALL_VALUE}>All statuses</option>
                {statusOptions.map((status) => (
                  <option key={status} value={status}>
                    {prospectStatusLabel(status)}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  checked={hideIncomplete}
                  onCheckedChange={(checked) => setHideIncomplete(!!checked)}
                />
                Hide incomplete applications
              </label>
            </div>
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={allVisibleSelected}
                  disabled={filteredProspects.length === 0}
                  onCheckedChange={toggleSelectAllVisible}
                />
                Select all shown
              </label>
              <span>{selected.size} selected</span>
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-1">
              {loading ? (
                <p className="p-3 text-sm text-muted-foreground">Loading…</p>
              ) : filteredProspects.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">
                  No prospects found.
                </p>
              ) : (
                filteredProspects.map((prospect) => (
                  <label
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-md p-2 text-sm hover:bg-muted/50"
                    key={prospect.prospectId}
                  >
                    <span className="flex items-center gap-2">
                      <Checkbox
                        checked={selected.has(prospect.prospectId)}
                        onCheckedChange={() =>
                          toggleSelected(prospect.prospectId)
                        }
                      />
                      <span>
                        {candidateName(prospect)}
                        {prospect.missingRequiredCount > 0 ? (
                          <span
                            className="ml-1 text-destructive"
                            title={`${prospect.missingRequiredCount} required item${prospect.missingRequiredCount === 1 ? "" : "s"} missing`}
                          >
                            *
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <Badge variant="outline">
                      {prospectStatusLabel(prospect.status)}
                    </Badge>
                  </label>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3 py-2">
            {groupedCodes.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No codes were generated.
              </p>
            ) : (
              <ul className="max-h-72 space-y-3 overflow-y-auto text-sm">
                {groupedCodes.map(([prospectId, prospectCodes]) => {
                  const candidate = candidatesById.get(prospectId);
                  return (
                    <li className="rounded-md border p-2" key={prospectId}>
                      <p className="mb-1 font-medium">
                        {candidate ? candidateName(candidate) : prospectId}
                      </p>
                      <ul className="space-y-1">
                        {prospectCodes.map((code) => (
                          <li
                            className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2 py-1"
                            key={code.admissionsExamId}
                          >
                            <span>
                              <span className="text-xs text-muted-foreground">
                                {examTitleById.get(code.admissionsExamId) ??
                                  code.admissionsExamId}
                              </span>{" "}
                              <span className="font-mono">
                                {code.code} · {code.pin}
                              </span>
                            </span>
                            <Button
                              onClick={() => copyRow(code)}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              Copy
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <DialogFooter>
          <Button
            onClick={() => onOpenChange(false)}
            type="button"
            variant="outline"
          >
            Close
          </Button>
          {codes === null ? (
            <Button
              disabled={assigning || selected.size === 0}
              onClick={handleAssign}
              type="button"
            >
              {assigning ? "Assigning…" : `Assign (${selected.size})`}
            </Button>
          ) : codes.length > 0 ? (
            <Button
              onClick={() =>
                downloadCodesCsv(
                  examPackage.title,
                  codes,
                  candidatesById,
                  examTitleById,
                )
              }
              type="button"
            >
              Download CSV
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
