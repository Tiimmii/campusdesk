"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AdminTableScrollArea,
  AdminTableShell,
} from "@/components/admin/admin-table";
import { AdminTableEmptyState } from "@/components/admin/admin-table-empty-state";
import { AdminTablePagination } from "@/components/admin/admin-table-pagination";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchApplicantCandidates,
  fetchParentCandidates,
  fetchProspectCandidates,
  fetchStaffCandidates,
  fetchStudentCandidates,
  type AudienceCandidateRow,
} from "@/features/broadcasts/recipient-candidates";
import {
  NON_ARCHIVED_PROSPECT_STATUS_VALUES,
  prospectStatusLabel,
} from "@/features/records/prospect-constants";
import type { AudienceFilterOptions } from "@/features/broadcasts/queries";
import {
  CATEGORY_LABELS,
  recipientKey,
  type AudienceCategory,
} from "@/features/broadcasts/audience-labels";

export type { AudienceCategory };

const PAGE_SIZE = 10;
// PostgREST's default db-max-rows caps any single response at 1000 rows
// regardless of the .range() window requested - a "select all matching"
// fetch has to walk pages at a safely-under-that chunk size rather than
// requesting pageSize = totalCount in one call, or a large filtered set
// would silently truncate.
const SELECT_ALL_CHUNK_SIZE = 500;
// Mirrors queue_broadcast's own hard cap (see schemas.ts) - "select all"
// must not silently build a selection the send step will later reject.
const MAX_BROADCAST_RECIPIENTS = 5000;

const inputClass =
  "h-10 rounded-md border border-input bg-background px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

export function RecipientPicker({
  tenantId,
  category,
  onCategoryChange,
  filterOptions,
  selected,
  onToggle,
  onToggleMany,
  totalSelectedCount,
}: {
  tenantId: string;
  category: AudienceCategory;
  onCategoryChange: (category: AudienceCategory) => void;
  filterOptions: AudienceFilterOptions;
  selected: Map<string, AudienceCandidateRow>;
  onToggle: (row: AudienceCandidateRow) => void;
  onToggleMany: (rows: AudienceCandidateRow[], select: boolean) => void;
  totalSelectedCount: number;
}) {
  const [search, setSearch] = useState("");
  const [departmentId, setDepartmentId] = useState("all");
  const [academicLevelId, setAcademicLevelId] = useState("all");
  // Live feedback: "include filters for applicants based on status and
  // decision so a user could automatically filter all accepted/declined
  // ... applicants" - applies to both Prospects and Applicants, since
  // status (inquiry/applied/under_review/accepted/waitlisted/rejected)
  // means the same thing in both categories.
  const [prospectStatus, setProspectStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AudienceCandidateRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [isSelectingAll, setIsSelectingAll] = useState(false);
  const requestIdRef = useRef(0);
  const searchDebounceRef = useRef<number | null>(null);
  // Tracks the exact key set the last "select all" fetch produced, so a
  // second click can deselect that same set without a refetch, and so the
  // header checkbox can show its true state even for rows past page 1 that
  // were never individually rendered/toggled.
  const [selectAllKeys, setSelectAllKeys] = useState<Set<string> | null>(null);
  // Full row objects for the same set - onToggleMany needs the actual rows
  // (not just keys) to remove them from the parent's selection Map, and
  // most of them were never rendered on the current page.
  const selectAllFetchedRowsRef = useRef<AudienceCandidateRow[]>([]);

  // Category switch resets every filter/page - a Department filter chosen
  // for Staff has no meaning once switched to Prospects.
  function selectCategory(next: AudienceCategory) {
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    onCategoryChange(next);
    setSearch("");
    setDepartmentId("all");
    setAcademicLevelId("all");
    setProspectStatus("all");
    setPage(1);
    setSelectAllKeys(null);
  }

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) {
        window.clearTimeout(searchDebounceRef.current);
      }
    };
  }, []);

  // Shared by the normal page-view fetch and the "select all matching"
  // bulk loop below, so both walk the exact same filter/search criteria
  // through the exact same category-specific candidate function.
  function fetchCandidatesPage(fetchPage: number, fetchPageSize: number) {
    const supabase = createBrowserSupabaseClient();
    const base = {
      search,
      status: "all",
      sort: "recent" as const,
      page: fetchPage,
      pageSize: fetchPageSize,
    };

    return category === "staff"
      ? fetchStaffCandidates(supabase, tenantId, { ...base, departmentId })
      : category === "student"
        ? fetchStudentCandidates(supabase, tenantId, {
            ...base,
            departmentId: "all",
            academicLevelId,
          })
        : category === "parent"
          ? fetchParentCandidates(supabase, tenantId, base)
          : category === "applicant"
            ? fetchApplicantCandidates(supabase, tenantId, {
                ...base,
                status: prospectStatus,
              })
            : fetchProspectCandidates(supabase, tenantId, {
                ...base,
                status: prospectStatus,
              });
  }

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);

    fetchCandidatesPage(page, PAGE_SIZE)
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        setRows(result.rows);
        setTotalCount(result.totalCount);
        setTotalPages(result.totalPages);
      })
      .catch(() => {
        if (requestId !== requestIdRef.current) return;
        setRows([]);
        setTotalCount(0);
        setTotalPages(1);
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setIsLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    category,
    search,
    departmentId,
    academicLevelId,
    prospectStatus,
    page,
    tenantId,
  ]);

  function handleSearchChange(value: string) {
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
    }
    searchDebounceRef.current = window.setTimeout(() => {
      setSearch(value);
      setPage(1);
      setSelectAllKeys(null);
    }, 350);
  }

  // Selects (or, on a second click, deselects) every row matching the
  // current search/filter - not just the visible page - per live feedback:
  // "select all at the column header ... after doing some filters before
  // going to another category". Walks pages at SELECT_ALL_CHUNK_SIZE
  // (safely under PostgREST's 1000-row response cap) rather than
  // requesting pageSize = totalCount in one call.
  async function handleSelectAllToggle() {
    if (selectAllKeys) {
      onToggleMany(selectAllFetchedRowsRef.current, false);
      setSelectAllKeys(null);
      selectAllFetchedRowsRef.current = [];
      return;
    }

    const roomLeft = MAX_BROADCAST_RECIPIENTS - totalSelectedCount;
    if (roomLeft <= 0) {
      toast.error(
        `You've already reached the ${MAX_BROADCAST_RECIPIENTS.toLocaleString()}-recipient limit for one broadcast.`,
      );
      return;
    }

    setIsSelectingAll(true);
    try {
      const target = Math.min(totalCount, roomLeft);
      // Chunk size stays fixed across every call so `page` maps to a
      // consistent offset (from = (page - 1) * pageSize) - only the final
      // collected array gets trimmed down to `target`, never an individual
      // request's pageSize.
      const collected: AudienceCandidateRow[] = [];
      let fetchPage = 1;
      while (collected.length < target) {
        const result = await fetchCandidatesPage(
          fetchPage,
          SELECT_ALL_CHUNK_SIZE,
        );
        if (result.rows.length === 0) break;
        collected.push(...result.rows);
        fetchPage += 1;
      }
      if (collected.length > target) {
        collected.length = target;
      }

      const reachable = collected.filter((row) => row.reachable);
      const skippedUnreachable = collected.length - reachable.length;
      const truncated = totalCount > roomLeft;

      onToggleMany(reachable, true);
      selectAllFetchedRowsRef.current = reachable;
      setSelectAllKeys(new Set(reachable.map((row) => recipientKey(row))));

      const parts = [`${reachable.length.toLocaleString()} added`];
      if (skippedUnreachable > 0) {
        parts.push(`${skippedUnreachable.toLocaleString()} not reachable`);
      }
      if (truncated) {
        parts.push(
          `stopped at the ${MAX_BROADCAST_RECIPIENTS.toLocaleString()}-recipient limit - refine filters to reach the rest`,
        );
      }
      toast.success(parts.join(", "));
    } catch {
      toast.error("Couldn't select all matching recipients. Try again.");
    } finally {
      setIsSelectingAll(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(Object.keys(CATEGORY_LABELS) as AudienceCategory[]).map((key) => (
          <button
            key={key}
            className={`rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
              category === key
                ? "border-primary bg-primary text-primary-foreground"
                : "border-input bg-background hover:bg-muted"
            }`}
            onClick={() => selectCategory(key)}
            type="button"
          >
            {CATEGORY_LABELS[key]}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Search
          <input
            className={inputClass}
            defaultValue=""
            // Remounts on category switch so the uncontrolled DOM value
            // clears in sync with `search` state resetting in
            // selectCategory - otherwise stale search text stays visible
            // while the underlying filter has already reset.
            key={category}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Search by name or email"
            type="text"
          />
        </label>
        {category === "staff" ? (
          <label className="flex flex-col gap-1 text-sm font-medium">
            Department
            <select
              className={inputClass}
              onChange={(e) => {
                setDepartmentId(e.target.value);
                setPage(1);
              }}
              value={departmentId}
            >
              <option value="all">All departments</option>
              {filterOptions.departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {category === "student" ? (
          <label className="flex flex-col gap-1 text-sm font-medium">
            Academic level
            <select
              className={inputClass}
              onChange={(e) => {
                setAcademicLevelId(e.target.value);
                setPage(1);
              }}
              value={academicLevelId}
            >
              <option value="all">All levels</option>
              {filterOptions.academicLevels.map((level) => (
                <option key={level.id} value={level.id}>
                  {level.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {category === "prospect" || category === "applicant" ? (
          <label className="flex flex-col gap-1 text-sm font-medium">
            Status
            <select
              className={inputClass}
              onChange={(e) => {
                setProspectStatus(e.target.value);
                setPage(1);
                setSelectAllKeys(null);
              }}
              value={prospectStatus}
            >
              <option value="all">All statuses</option>
              {NON_ARCHIVED_PROSPECT_STATUS_VALUES.map((status) => (
                <option key={status} value={status}>
                  {prospectStatusLabel(status)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {totalCount > 0 ? (
        <p className="text-xs text-muted-foreground">
          {isSelectingAll
            ? "Selecting all matching recipients…"
            : selectAllKeys
              ? `All ${selectAllKeys.size.toLocaleString()} matching recipients selected.`
              : `Use the checkbox in the table header to select all ${totalCount.toLocaleString()} recipients matching the current search and filters, not just this page.`}
        </p>
      ) : null}

      <AdminTableShell aria-busy={isLoading} className="relative">
        <AdminTableScrollArea minWidthClassName="min-w-[640px]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  {totalCount > 0 ? (
                    <Checkbox
                      aria-label={
                        selectAllKeys
                          ? "Deselect all matching recipients"
                          : "Select all matching recipients"
                      }
                      checked={selectAllKeys !== null}
                      disabled={isSelectingAll || isLoading}
                      onCheckedChange={() => {
                        void handleSelectAllToggle();
                      }}
                    />
                  ) : null}
                </TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Detail</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <AdminTableEmptyState
                  colSpan={4}
                  description="Try a different search or filter."
                  title="No candidates found"
                />
              ) : (
                rows.map((row) => {
                  const key = recipientKey(row);
                  return (
                    <TableRow key={key}>
                      <TableCell>
                        <Checkbox
                          checked={selected.has(key)}
                          disabled={!row.reachable}
                          onCheckedChange={() => {
                            // A manual change after a "select all" leaves
                            // the cached set no longer accurate - drop it
                            // rather than let the header checkbox keep
                            // claiming everything matching is selected.
                            if (selectAllKeys) {
                              setSelectAllKeys(null);
                              selectAllFetchedRowsRef.current = [];
                            }
                            onToggle(row);
                          }}
                        />
                      </TableCell>
                      <TableCell className="font-medium">
                        {row.displayName}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {row.email ?? "—"}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {row.reachable
                          ? (row.secondaryLabel ?? "—")
                          : (row.unreachableReason ??
                            "Not reachable by email.")}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </AdminTableScrollArea>
      </AdminTableShell>

      <AdminTablePagination
        itemLabel="candidates"
        onPageChange={setPage}
        page={page}
        pageSize={PAGE_SIZE}
        totalCount={totalCount}
        totalPages={totalPages}
      />
    </div>
  );
}
