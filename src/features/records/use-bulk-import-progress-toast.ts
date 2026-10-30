"use client";

import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";

// User asked for a live-updating toast while a staff/student bulk import
// runs, instead of a static "Processing..." sentence until the job
// finishes. Polls the job row directly via the browser Supabase client -
// matches this app's established client-side-fetch convention (no new
// Server Action, no Realtime infra, neither of which exist for anything
// else in this codebase) - reading the rows_processed column the Inngest
// function now writes per row (000103_bulk_import_row_progress.sql).
const POLL_INTERVAL_MS = 1500;
// Safety net only, not an expected duration: the staff/student importers
// cap at 500 rows with a ~1s per-row throttle (deliverability, not this
// feature's choice), so a genuinely huge import can legitimately take
// several minutes. This stops a runaway interval if a job somehow never
// reaches a terminal status, not a "this is how long it should take" bound.
const MAX_POLL_DURATION_MS = 20 * 60 * 1000;

type BulkImportStatus =
  | "queued"
  | "processing"
  | "completed"
  | "failed"
  | "cancelled";

type BulkImportProgressRow = {
  status: BulkImportStatus;
  rows_processed: number;
  total_rows: number;
};

export function useBulkImportProgressToast<
  TRow extends BulkImportProgressRow,
>(options: {
  table: "staff_bulk_imports" | "student_bulk_imports";
  label: string;
  buildSuccessMessage: (row: TRow) => string;
}) {
  const { table, label, buildSuccessMessage } = options;
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, []);

  const start = useCallback(
    (importId: string) => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }

      const toastId = `bulk-import-${importId}`;
      const supabase = createBrowserSupabaseClient();
      const startedAt = Date.now();
      toast.loading(`${label} import queued — waiting to start…`, {
        id: toastId,
      });

      intervalRef.current = setInterval(async () => {
        if (Date.now() - startedAt > MAX_POLL_DURATION_MS) {
          if (intervalRef.current) {
            clearInterval(intervalRef.current);
            intervalRef.current = null;
          }
          toast.message(
            `${label} import is taking longer than expected. Check the job list below for its current status.`,
            { id: toastId },
          );
          return;
        }

        const { data, error } = await supabase
          .from(table)
          .select("*")
          .eq("id", importId)
          .maybeSingle();

        // A transient fetch error shouldn't flicker/clear the toast - just
        // try again next tick.
        if (error || !data) {
          return;
        }

        const row = data as TRow;

        if (row.status === "queued") {
          toast.loading(`${label} import queued — waiting to start…`, {
            id: toastId,
          });
          return;
        }

        if (row.status === "processing") {
          toast.loading(
            `Importing ${label} — ${row.rows_processed} of ${row.total_rows} processed…`,
            { id: toastId },
          );
          return;
        }

        if (intervalRef.current) {
          clearInterval(intervalRef.current);
          intervalRef.current = null;
        }

        if (row.status === "completed") {
          toast.success(buildSuccessMessage(row), { id: toastId });
        } else if (row.status === "cancelled") {
          toast.message(`${label} import cancelled.`, { id: toastId });
        } else {
          toast.error("Import failed. Check the row details below.", {
            id: toastId,
          });
        }
      }, POLL_INTERVAL_MS);
    },
    [table, label, buildSuccessMessage],
  );

  return start;
}
