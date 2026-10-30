// No "server-only" guard - must be importable from the "use client" growth
// chart component (filter changes refetch client-side), mirroring
// audit-log-query.ts's identical split for the exact same reason.
import type { createBrowserSupabaseClient } from "@/lib/supabase/client";

type SupabaseClientLike = ReturnType<typeof createBrowserSupabaseClient>;

export type RecordGrowthRecordType =
  | "student"
  | "staff"
  | "guardian"
  | "prospect";

export type RecordGrowthBucket = "week" | "month";

export type RecordGrowthFilters = {
  tenantId: string | null;
  recordType: RecordGrowthRecordType | null;
  dateFrom: string;
  dateTo: string;
  bucket: RecordGrowthBucket;
};

export type RecordGrowthPoint = {
  bucketDate: string;
  recordType: RecordGrowthRecordType;
  recordCount: number;
};

type RecordGrowthRpcRow = {
  bucket_date: string;
  record_type: RecordGrowthRecordType;
  record_count: number;
};

export async function fetchPlatformRecordGrowthSeries(
  supabase: SupabaseClientLike,
  filters: RecordGrowthFilters,
): Promise<RecordGrowthPoint[]> {
  const { data, error } = await supabase.rpc("get_platform_record_growth_series", {
    p_tenant_id: filters.tenantId,
    p_record_type: filters.recordType,
    p_date_from: filters.dateFrom,
    p_date_to: filters.dateTo,
    p_bucket: filters.bucket,
  });

  if (error) {
    throw new Error("PLATFORM_RECORD_GROWTH_FETCH_FAILED");
  }

  return ((data ?? []) as RecordGrowthRpcRow[]).map((row) => ({
    bucketDate: row.bucket_date,
    recordType: row.record_type,
    recordCount: row.record_count,
  }));
}
