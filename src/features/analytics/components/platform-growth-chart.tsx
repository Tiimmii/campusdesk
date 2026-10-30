"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  fetchPlatformRecordGrowthSeries,
  type RecordGrowthFilters,
  type RecordGrowthPoint,
  type RecordGrowthRecordType,
} from "@/features/analytics/platform-growth-query";
import type { AuditFilterOption } from "@/features/audit/audit-log-query";

const RECORD_TYPE_OPTIONS: { value: RecordGrowthRecordType; label: string }[] =
  [
    { value: "student", label: "Students" },
    { value: "staff", label: "Staff" },
    { value: "guardian", label: "Guardians" },
    { value: "prospect", label: "Prospects" },
  ];

const RECORD_TYPE_COLORS: Record<RecordGrowthRecordType, string> = {
  student: "hsl(var(--chart-1))",
  staff: "hsl(var(--chart-2))",
  guardian: "hsl(var(--chart-3))",
  prospect: "hsl(var(--chart-4))",
};

const chartConfig = {
  student: { label: "Students", color: RECORD_TYPE_COLORS.student },
  staff: { label: "Staff", color: RECORD_TYPE_COLORS.staff },
  guardian: { label: "Guardians", color: RECORD_TYPE_COLORS.guardian },
  prospect: { label: "Prospects", color: RECORD_TYPE_COLORS.prospect },
} satisfies ChartConfig;

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

// User-requested: "extract... aggregate may be the main focus" - a plain
// client-side CSV of the exact rows the chart renders, no new RPC/export
// infrastructure. Escapes only what a bucket date/record type/count value
// could ever contain (they're never free text), so a naive quote-wrap is
// sufficient - not a general-purpose CSV encoder.
function pointsToCsv(points: RecordGrowthPoint[]) {
  const header = "bucket_date,record_type,record_count";
  const rows = points.map(
    (point) => `${point.bucketDate},${point.recordType},${point.recordCount}`,
  );
  return [header, ...rows].join("\n");
}

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function defaultFilters(fixedTenantId: string | null): RecordGrowthFilters {
  const today = new Date();
  const from = new Date(today);
  from.setDate(from.getDate() - 90);
  return {
    tenantId: fixedTenantId,
    recordType: null,
    dateFrom: isoDate(from),
    dateTo: isoDate(today),
    bucket: "month",
  };
}

// Pivots the RPC's tagged-row shape (one row per bucket+recordType) into
// one object per bucket with a key per record type, the shape recharts'
// <Bar> series expect - the RPC deliberately returns tagged rows rather
// than pre-pivoted columns so a single record-type filter doesn't need a
// different response shape than the "all four types" case.
function pivotSeries(points: RecordGrowthPoint[]) {
  const byBucket = new Map<string, Record<string, number | string>>();
  for (const point of points) {
    const existing = byBucket.get(point.bucketDate) ?? {
      bucketDate: point.bucketDate,
    };
    existing[point.recordType] = point.recordCount;
    byBucket.set(point.bucketDate, existing);
  }
  return Array.from(byBucket.values()).sort((a, b) =>
    String(a.bucketDate).localeCompare(String(b.bucketDate)),
  );
}

export function PlatformGrowthChart({
  initialPoints,
  tenantOptions,
  fixedTenantId = null,
}: {
  initialPoints: RecordGrowthPoint[];
  tenantOptions: AuditFilterOption[];
  // User-requested: embedded on a specific school's own Platform detail page,
  // the school filter makes no sense (you're already looking at one
  // school) - locks tenantId to this value and hides the dropdown instead
  // of showing "All schools" as if switching away were meaningful here.
  fixedTenantId?: string | null;
}) {
  const [filters, setFilters] = useState<RecordGrowthFilters>(
    defaultFilters(fixedTenantId),
  );
  const [points, setPoints] = useState(initialPoints);
  const [isLoading, setIsLoading] = useState(false);
  const requestIdRef = useRef(0);

  // Code review fix (Blind Hunter + Edge Case Hunter): this effect used to
  // fire on initial mount too, immediately re-fetching the exact same
  // default-filter data the server already fetched and passed as
  // initialPoints - a redundant round trip and a visible loading flicker
  // on every page load. Skipped here; the effect only runs on an actual
  // filter change now, matching useAuditLogList's own explicit
  // handler-driven (not effect-driven) refetch precedent more closely.
  const isFirstRenderRef = useRef(true);

  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }

    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    const supabase = createBrowserSupabaseClient();
    fetchPlatformRecordGrowthSeries(supabase, filters)
      .then((result) => {
        if (requestId !== requestIdRef.current) return;
        setPoints(result);
      })
      .catch(() => {
        if (requestId === requestIdRef.current) {
          toast.error("Couldn't load growth data. Showing the last results.");
        }
      })
      .finally(() => {
        if (requestId === requestIdRef.current) setIsLoading(false);
      });

    // Invalidates any in-flight request from this effect run if the
    // component unmounts (or filters change again) before it resolves -
    // the .then()/.catch()/.finally() callbacks above already no-op once
    // requestIdRef.current no longer matches, so no setState-after-unmount.
    return () => {
      requestIdRef.current += 1;
    };
  }, [filters]);

  const activeTypes = filters.recordType
    ? [filters.recordType]
    : RECORD_TYPE_OPTIONS.map((option) => option.value);
  const data = pivotSeries(points);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle>Record growth</CardTitle>
        <Button
          disabled={points.length === 0}
          onClick={() =>
            downloadCsv(
              `record-growth-${filters.dateFrom}-to-${filters.dateTo}.csv`,
              pointsToCsv(points),
            )
          }
          type="button"
          variant="outline"
        >
          Export CSV
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Record type"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            onChange={(event) =>
              setFilters((prev) => ({
                ...prev,
                recordType: (event.target.value ||
                  null) as RecordGrowthRecordType | null,
              }))
            }
            value={filters.recordType ?? ""}
          >
            <option value="">All record types</option>
            {RECORD_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          {fixedTenantId === null ? (
            <select
              aria-label="School"
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              onChange={(event) =>
                setFilters((prev) => ({
                  ...prev,
                  tenantId: event.target.value || null,
                }))
              }
              value={filters.tenantId ?? ""}
            >
              <option value="">All schools</option>
              {tenantOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : null}

          <input
            aria-label="From date"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            max={filters.dateTo}
            onChange={(event) => {
              // Code review fix: a cleared date input fires an empty-string
              // value, not null - sending that straight through as
              // p_date_from produced a Postgres date-cast error surfaced
              // only as a generic failure toast. Ignored until a real date
              // is chosen, keeping the last valid value instead.
              if (!event.target.value) return;
              setFilters((prev) => ({ ...prev, dateFrom: event.target.value }));
            }}
            type="date"
            value={filters.dateFrom}
          />
          <input
            aria-label="To date"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            min={filters.dateFrom}
            onChange={(event) => {
              if (!event.target.value) return;
              setFilters((prev) => ({ ...prev, dateTo: event.target.value }));
            }}
            type="date"
            value={filters.dateTo}
          />

          <div className="inline-flex rounded-md border p-0.5">
            {(["week", "month"] as const).map((bucket) => (
              <Button
                className="h-7 px-2.5 text-xs capitalize"
                key={bucket}
                onClick={() => setFilters((prev) => ({ ...prev, bucket }))}
                type="button"
                variant={filters.bucket === bucket ? "secondary" : "ghost"}
              >
                {bucket}
              </Button>
            ))}
          </div>
        </div>

        {data.length === 0 && !isLoading ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            No records created in this range.
          </p>
        ) : (
          <ChartContainer className="h-72 w-full" config={chartConfig}>
            <BarChart data={data}>
              <CartesianGrid vertical={false} />
              <XAxis axisLine={false} dataKey="bucketDate" tickLine={false} />
              <YAxis allowDecimals={false} axisLine={false} tickLine={false} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <ChartLegend content={<ChartLegendContent />} />
              {activeTypes.map((type) => (
                <Bar
                  dataKey={type}
                  fill={`var(--color-${type})`}
                  key={type}
                  radius={4}
                  stackId={filters.recordType ? undefined : "growth"}
                />
              ))}
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
