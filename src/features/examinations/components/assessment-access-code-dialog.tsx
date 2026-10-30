"use client";

import { useEffect, useRef, useState } from "react";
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
import {
  generateAssessmentAccessCodes,
  listAssessmentAccessCodeCandidates,
  type AssessmentAccessCodeCandidate,
  type GeneratedAccessCode,
} from "@/features/examinations/assessment-session-actions";
import type { AssessmentRow } from "@/features/examinations/assessment-list-query";

const SEARCH_DEBOUNCE_MS = 350;

const inputClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

function candidateName(candidate: AssessmentAccessCodeCandidate) {
  return `${candidate.firstName} ${candidate.lastName}`;
}

function downloadCodesCsv(
  assessmentTitle: string,
  codes: GeneratedAccessCode[],
  candidatesById: Map<string, AssessmentAccessCodeCandidate>,
) {
  const rows = [
    ["Student", "Admission number", "Code", "PIN"],
    ...codes.map((code) => {
      const candidate = candidatesById.get(code.studentId);
      return [
        candidate ? candidateName(candidate) : code.studentId,
        candidate?.admissionNumber ?? "",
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
  link.download = `${assessmentTitle.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-access-codes.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

// Admin selects who to generate codes for (000076 - previously
// auto-selected every eligible account-less student with no visibility or
// choice), then views/copies/downloads the results for out-of-band
// delivery to students - matches this codebase's existing
// credential-delivery precedent rather than building an in-app messaging
// system (out of scope for this story).
export function AssessmentAccessCodeDialog({
  tenantId,
  tenantSlug,
  assessment,
  open,
  onOpenChange,
}: {
  tenantId: string;
  tenantSlug: string;
  assessment: AssessmentRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [search, setSearch] = useState("");
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const [candidatesById, setCandidatesById] = useState<
    Map<string, AssessmentAccessCodeCandidate>
  >(new Map());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [codes, setCodes] = useState<GeneratedAccessCode[] | null>(null);
  const [generating, setGenerating] = useState(false);
  const searchDebounceRef = useRef<number | null>(null);
  const requestIdRef = useRef(0);

  function fetchCandidates(term: string) {
    const requestId = ++requestIdRef.current;
    setLoadingCandidates(true);
    listAssessmentAccessCodeCandidates(
      tenantId,
      tenantSlug,
      assessment.id,
      term,
    )
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        if (!result.ok) {
          toast.error(result.error.message);
          setVisibleIds([]);
          return;
        }
        setVisibleIds(result.data.candidates.map((c) => c.studentId));
        setCandidatesById((prev) => {
          const next = new Map(prev);
          for (const candidate of result.data.candidates) {
            next.set(candidate.studentId, candidate);
          }
          return next;
        });
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setLoadingCandidates(false);
      });
  }

  useEffect(() => {
    if (!open) return;
    fetchCandidates("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, assessment.id]);

  function handleSearchChange(value: string) {
    setSearch(value);
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
    }
    searchDebounceRef.current = window.setTimeout(() => {
      searchDebounceRef.current = null;
      fetchCandidates(value.trim());
    }, SEARCH_DEBOUNCE_MS);
  }

  function toggleSelected(studentId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

  function toggleSelectAllVisible() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  }

  async function handleGenerate() {
    setGenerating(true);
    const result = await generateAssessmentAccessCodes(
      tenantId,
      tenantSlug,
      assessment.id,
      Array.from(selected),
    );
    setGenerating(false);
    if (!result.ok) {
      toast.error(result.error.message);
      return;
    }
    setCodes(result.data.codes);
  }

  function copyRow(code: GeneratedAccessCode) {
    navigator.clipboard.writeText(`Code: ${code.code}  PIN: ${code.pin}`);
    toast.success("Copied.");
  }

  function reset() {
    setSearch("");
    setSelected(new Set());
    setCodes(null);
  }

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
          <DialogTitle>Access codes — {assessment.title}</DialogTitle>
          <DialogDescription>
            {codes === null
              ? "Select who to generate a code and PIN for. Selecting a student who already has one replaces it - the old code stops working."
              : "Deliver these to students outside the app - PINs are shown only once."}
          </DialogDescription>
        </DialogHeader>

        {codes === null ? (
          <div className="space-y-3 py-2">
            <input
              className={inputClass}
              onChange={(event) => handleSearchChange(event.target.value)}
              placeholder="Search by name or admission number"
              value={search}
            />
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={allVisibleSelected}
                  disabled={visibleIds.length === 0}
                  onCheckedChange={toggleSelectAllVisible}
                />
                Select all shown
              </label>
              <span>{selected.size} selected</span>
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-1">
              {loadingCandidates ? (
                <p className="p-3 text-sm text-muted-foreground">Loading…</p>
              ) : visibleIds.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">
                  No students found.
                </p>
              ) : (
                visibleIds.map((studentId) => {
                  const candidate = candidatesById.get(studentId);
                  if (!candidate) return null;
                  return (
                    <label
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md p-2 text-sm hover:bg-muted/50"
                      key={studentId}
                    >
                      <span className="flex items-center gap-2">
                        <Checkbox
                          checked={selected.has(studentId)}
                          onCheckedChange={() => toggleSelected(studentId)}
                        />
                        <span>
                          {candidateName(candidate)}
                          {candidate.admissionNumber ? (
                            <span className="text-muted-foreground">
                              {" "}
                              · {candidate.admissionNumber}
                            </span>
                          ) : null}
                        </span>
                      </span>
                      <Badge
                        variant={candidate.hasAccount ? "success" : "muted"}
                      >
                        {candidate.hasAccount ? "Has account" : "No account"}
                      </Badge>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3 py-2">
            {codes.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No codes were generated.
              </p>
            ) : (
              <ul className="max-h-64 space-y-1 overflow-y-auto text-sm">
                {codes.map((code) => (
                  <li
                    className="flex items-center justify-between gap-2 rounded-md border p-2"
                    key={code.studentId}
                  >
                    <span>
                      <span className="font-mono">
                        {code.code} · {code.pin}
                      </span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {candidatesById.get(code.studentId)
                          ? candidateName(candidatesById.get(code.studentId)!)
                          : null}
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
              disabled={generating || selected.size === 0}
              onClick={handleGenerate}
              type="button"
            >
              {generating ? "Generating…" : `Generate codes (${selected.size})`}
            </Button>
          ) : codes.length > 0 ? (
            <Button
              onClick={() =>
                downloadCodesCsv(assessment.title, codes, candidatesById)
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
