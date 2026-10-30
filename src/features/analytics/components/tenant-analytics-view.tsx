"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from "recharts";
import { useTheme } from "next-themes";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatAmount } from "@/features/finance/format-amount";
import type { TenantAnalyticsSummary } from "@/features/analytics/analytics-queries";
import type { CurrentTenantBranding } from "@/features/branding/queries";
import { resolveChartColor } from "@/lib/theme/hex-to-hsl.ts";

// User-requested: this view is embedded directly in the School
// Administrator dashboard (not a standalone page) - it therefore only
// shows what the dashboard's own plain-number cards don't already cover
// (students/staff/admissions/examinations/finance counts). Its whole job
// is the deeper, chart-driven cut: category/status breakdowns and trend
// visuals, in a mix of chart types (not just bar), per direct feedback.

// User-reported: an earlier version of this component deliberately did
// NOT thread tenant branding through its charts, reasoning this page
// composes several domains so no single domain's color should win.
// Corrected - mirrors finance-dashboard.tsx's own resolveChartColor usage
// (tenant-branded colors take priority, dark-mode-adjusted for legibility),
// falling back to the theme's default --chart-N custom properties
// otherwise. This component is reused verbatim on the Platform tenant detail
// page too (Story 9.6 follow-up) - fed THAT specific school's own branding
// there, unlike Platform's own platform-wide charts (growth/module-adoption/
// tenant-status), which intentionally stay unbranded since no single
// tenant's color applies to cross-tenant data.

function amountFormatter(value: unknown) {
  return formatAmount(Number(value));
}

type SeriesChartKind = "bar" | "line";

function ChartKindToggle({
  value,
  onChange,
}: {
  value: SeriesChartKind;
  onChange: (kind: SeriesChartKind) => void;
}) {
  return (
    <div className="inline-flex rounded-md border p-0.5">
      {(["bar", "line"] as const).map((kind) => (
        <Button
          className="h-7 px-2.5 text-xs capitalize"
          key={kind}
          onClick={() => onChange(kind)}
          type="button"
          variant={value === kind ? "secondary" : "ghost"}
        >
          {kind}
        </Button>
      ))}
    </div>
  );
}

export function TenantAnalyticsView({
  summary,
  branding,
}: {
  summary: TenantAnalyticsSummary;
  branding: CurrentTenantBranding;
}) {
  const [paymentChartKind, setPaymentChartKind] =
    useState<SeriesChartKind>("bar");
  const { resolvedTheme } = useTheme();

  const categoryColor = resolveChartColor(
    branding.primaryColor,
    "--chart-1",
    resolvedTheme,
  );
  const passedColor = resolveChartColor(
    branding.accentColor,
    "--chart-1",
    resolvedTheme,
  );
  const remainingColor = "hsl(var(--chart-3))";

  const paymentChartConfig = {
    totalAmount: { label: "Total collected", color: categoryColor },
  } satisfies ChartConfig;

  const passRateChartConfig = {
    passed: { label: "Passed", color: passedColor },
    remaining: { label: "Not passed / pending", color: remainingColor },
  } satisfies ChartConfig;

  const hasPaymentData =
    summary.finance !== null && summary.finance.categorySummary.length > 0;
  const hasExaminationsData =
    summary.examinations !== null &&
    summary.examinations.averagePassRate !== null;

  if (!hasPaymentData && !hasExaminationsData) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          No analytics to show yet - charts appear here once payments are
          recorded or assessments are graded.
        </CardContent>
      </Card>
    );
  }

  const passRateData = hasExaminationsData
    ? [
        {
          name: "passed",
          value: summary.examinations!.averagePassRate as number,
        },
        {
          name: "remaining",
          value: 100 - (summary.examinations!.averagePassRate as number),
        },
      ]
    : [];

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {hasPaymentData ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
            <CardTitle>Payments by category</CardTitle>
            <ChartKindToggle
              onChange={setPaymentChartKind}
              value={paymentChartKind}
            />
          </CardHeader>
          <CardContent>
            <ChartContainer className="h-64 w-full" config={paymentChartConfig}>
              {paymentChartKind === "bar" ? (
                <BarChart data={summary.finance!.categorySummary}>
                  <CartesianGrid vertical={false} />
                  <XAxis
                    axisLine={false}
                    dataKey="paymentCategoryName"
                    tickLine={false}
                  />
                  <YAxis
                    axisLine={false}
                    tickFormatter={amountFormatter}
                    tickLine={false}
                    width={90}
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent formatter={amountFormatter} />
                    }
                  />
                  <Bar
                    dataKey="totalAmount"
                    fill="var(--color-totalAmount)"
                    radius={4}
                  />
                </BarChart>
              ) : (
                <LineChart data={summary.finance!.categorySummary}>
                  <CartesianGrid vertical={false} />
                  <XAxis
                    axisLine={false}
                    dataKey="paymentCategoryName"
                    tickLine={false}
                  />
                  <YAxis
                    axisLine={false}
                    tickFormatter={amountFormatter}
                    tickLine={false}
                    width={90}
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent formatter={amountFormatter} />
                    }
                  />
                  <Line
                    dataKey="totalAmount"
                    dot={{ r: 4 }}
                    stroke="var(--color-totalAmount)"
                    strokeWidth={2}
                  />
                </LineChart>
              )}
            </ChartContainer>
          </CardContent>
        </Card>
      ) : null}

      {hasExaminationsData ? (
        <Card>
          <CardHeader>
            <CardTitle>Average pass rate</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-4">
            <div className="relative h-48 w-48">
              <ChartContainer
                className="h-full w-full"
                config={passRateChartConfig}
              >
                <PieChart>
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        formatter={(value) => `${Math.round(Number(value))}%`}
                        hideLabel
                      />
                    }
                  />
                  <Pie
                    data={passRateData}
                    dataKey="value"
                    innerRadius="62%"
                    nameKey="name"
                  >
                    {passRateData.map((entry) => (
                      <Cell
                        fill={
                          entry.name === "passed" ? passedColor : remainingColor
                        }
                        key={entry.name}
                      />
                    ))}
                  </Pie>
                </PieChart>
              </ChartContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <p className="text-2xl font-semibold">
                  {Math.round(summary.examinations!.averagePassRate as number)}%
                </p>
                <p className="text-xs text-muted-foreground">pass rate</p>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              {summary.examinations!.totalGradedCount} of{" "}
              {summary.examinations!.totalSubmittedCount} submissions graded
              across {summary.examinations!.completedAssessmentCount} completed
              assessment
              {summary.examinations!.completedAssessmentCount === 1 ? "" : "s"}.
            </p>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Audit activity</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          <p className="text-2xl font-semibold">
            {summary.auditEventCountLast30Days}
          </p>
          <p className="text-xs text-muted-foreground">
            Events recorded in the last 30 days
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
