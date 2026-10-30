import { Skeleton } from "@/components/ui/skeleton";
import { AdminTableLoadingRows } from "@/components/admin/admin-table";

export default function PlatformContentLoading() {
  return (
    <div className="p-6 space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-4 w-96" />
      </div>
      <div className="rounded-lg border bg-card p-4 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Skeleton className="h-10 w-full max-w-sm" />
          <Skeleton className="h-10 w-32 shrink-0" />
        </div>
        <AdminTableLoadingRows columns={5} rows={6} />
      </div>
    </div>
  );
}
