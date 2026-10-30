import type { ReactNode } from "react";

function DetailItem({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="space-y-1 rounded-lg border bg-card p-4">
      <dt className="text-xs font-medium uppercase tracking-normal text-muted-foreground">
        {label}
      </dt>
      <dd className="break-words text-sm font-medium">{value}</dd>
    </div>
  );
}

export { DetailItem };
