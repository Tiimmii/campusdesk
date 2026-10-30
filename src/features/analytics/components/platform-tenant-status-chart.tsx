"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from "recharts";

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

// Resolved Decision 6/Task 4: reuses getPlatformDashboardSummary's existing
// tenantCounts/subscriptionCounts verbatim (already real, s13-4) - a
// deeper chart cut of the same numbers the dashboard already shows as
// flat cards, no new query. User-requested: bar/pie toggle - a status/
// subscription breakdown is a composition, which a pie often reads better
// than a bar.
const PIE_COLORS = [
  "hsl(var(--chart-1))",
  "hsl(var(--chart-2))",
  "hsl(var(--chart-3))",
  "hsl(var(--chart-4))",
];

const statusChartConfig = {
  count: { label: "Schools", color: "hsl(var(--chart-2))" },
} satisfies ChartConfig;

type ChartKind = "bar" | "pie";

// Called as a plain function, not rendered as <BreakdownChart/> - recharts'
// ResponsiveContainer clones its immediate child to inject width/height,
// which only works if that child is the actual chart element (BarChart/
// PieChart) itself, not a custom wrapper component that would swallow
// those injected props instead of forwarding them.
function renderBreakdownChart(
  data: { label: string; count: number }[],
  kind: ChartKind,
) {
  if (kind === "bar") {
    return (
      <BarChart data={data}>
        <CartesianGrid vertical={false} />
        <XAxis axisLine={false} dataKey="label" tickLine={false} />
        <YAxis allowDecimals={false} axisLine={false} tickLine={false} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <Bar dataKey="count" fill="var(--color-count)" radius={4} />
      </BarChart>
    );
  }

  return (
    <PieChart>
      <ChartTooltip content={<ChartTooltipContent hideLabel />} />
      <Pie data={data} dataKey="count" nameKey="label">
        {data.map((entry, index) => (
          <Cell
            fill={PIE_COLORS[index % PIE_COLORS.length]}
            key={entry.label}
          />
        ))}
      </Pie>
      <ChartLegend content={<ChartLegendContent nameKey="label" />} />
    </PieChart>
  );
}

function ChartKindToggle({
  value,
  onChange,
}: {
  value: ChartKind;
  onChange: (kind: ChartKind) => void;
}) {
  return (
    <div className="inline-flex rounded-md border p-0.5">
      {(["bar", "pie"] as const).map((option) => (
        <Button
          className="h-7 px-2.5 text-xs capitalize"
          key={option}
          onClick={() => onChange(option)}
          type="button"
          variant={value === option ? "secondary" : "ghost"}
        >
          {option}
        </Button>
      ))}
    </div>
  );
}

export function PlatformTenantStatusChart({
  tenantCounts,
  subscriptionCounts,
}: {
  tenantCounts: { total: number; active: number; suspended: number };
  subscriptionCounts: Record<string, number>;
}) {
  const [statusKind, setStatusKind] = useState<ChartKind>("pie");
  const [subscriptionKind, setSubscriptionKind] = useState<ChartKind>("pie");

  const statusData = [
    { label: "Active", count: tenantCounts.active },
    { label: "Suspended", count: tenantCounts.suspended },
    {
      label: "Other",
      count: Math.max(
        0,
        tenantCounts.total - tenantCounts.active - tenantCounts.suspended,
      ),
    },
  ];
  const subscriptionData = Object.entries(subscriptionCounts).map(
    ([label, count]) => ({ label, count }),
  );

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
          <CardTitle>Schools by status</CardTitle>
          <ChartKindToggle onChange={setStatusKind} value={statusKind} />
        </CardHeader>
        <CardContent>
          <ChartContainer className="h-64 w-full" config={statusChartConfig}>
            {renderBreakdownChart(statusData, statusKind)}
          </ChartContainer>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
          <CardTitle>Schools by subscription</CardTitle>
          <ChartKindToggle
            onChange={setSubscriptionKind}
            value={subscriptionKind}
          />
        </CardHeader>
        <CardContent>
          <ChartContainer className="h-64 w-full" config={statusChartConfig}>
            {renderBreakdownChart(subscriptionData, subscriptionKind)}
          </ChartContainer>
        </CardContent>
      </Card>
    </div>
  );
}
