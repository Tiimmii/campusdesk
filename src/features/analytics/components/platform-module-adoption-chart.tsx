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

// Resolved Decision 6: reuses getPlatformDashboardSummary's existing
// moduleAdoption array verbatim (already real per-module tenant counts,
// s13-4) - no new query, just a deeper chart view than the dashboard's
// own flat "N modules" card. User-requested: bar/pie toggle rather than
// only ever a bar chart.
const PIE_COLORS = [
  "hsl(var(--chart-1))",
  "hsl(var(--chart-2))",
  "hsl(var(--chart-3))",
  "hsl(var(--chart-4))",
  "hsl(var(--chart-5))",
];

const chartConfig = {
  tenantCount: { label: "Schools", color: "hsl(var(--chart-1))" },
} satisfies ChartConfig;

type ChartKind = "bar" | "pie";

export function PlatformModuleAdoptionChart({
  moduleAdoption,
}: {
  moduleAdoption: { slug: string; displayName: string; tenantCount: number }[];
}) {
  const [kind, setKind] = useState<ChartKind>("bar");

  if (moduleAdoption.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle>Module adoption</CardTitle>
        <div className="inline-flex rounded-md border p-0.5">
          {(["bar", "pie"] as const).map((option) => (
            <Button
              className="h-7 px-2.5 text-xs capitalize"
              key={option}
              onClick={() => setKind(option)}
              type="button"
              variant={kind === option ? "secondary" : "ghost"}
            >
              {option}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        <ChartContainer className="h-72 w-full" config={chartConfig}>
          {kind === "bar" ? (
            <BarChart data={moduleAdoption}>
              <CartesianGrid vertical={false} />
              <XAxis axisLine={false} dataKey="displayName" tickLine={false} />
              <YAxis allowDecimals={false} axisLine={false} tickLine={false} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Bar
                dataKey="tenantCount"
                fill="var(--color-tenantCount)"
                radius={4}
              />
            </BarChart>
          ) : (
            <PieChart>
              <ChartTooltip content={<ChartTooltipContent hideLabel />} />
              <Pie
                data={moduleAdoption}
                dataKey="tenantCount"
                nameKey="displayName"
              >
                {moduleAdoption.map((entry, index) => (
                  <Cell
                    fill={PIE_COLORS[index % PIE_COLORS.length]}
                    key={entry.slug}
                  />
                ))}
              </Pie>
              <ChartLegend
                content={<ChartLegendContent nameKey="displayName" />}
              />
            </PieChart>
          )}
        </ChartContainer>
      </CardContent>
    </Card>
  );
}
