"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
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

import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { formatAmount } from "@/features/finance/format-amount";
import { BALANCE_STATUS_LABELS } from "@/features/finance/finance-constants";
import type { FinanceDashboardSummary } from "@/features/finance/finance-queries";
import type { CurrentTenantBranding } from "@/features/branding/queries";
import { resolveChartColor } from "@/lib/theme/hex-to-hsl.ts";

function amountFormatter(value: unknown) {
  return formatAmount(Number(value));
}

type SeriesChartKind = "bar" | "line";

// A small segmented control so per-card chart type is a user choice, not a
// fixed decision - trend-shaped data (amounts across categories/classes)
// reads differently as a line than as bars, and different users prefer
// different defaults.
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

export function FinanceDashboard({
  summary,
  branding,
}: {
  summary: FinanceDashboardSummary;
  branding: CurrentTenantBranding;
}) {
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  const [categoryChartKind, setCategoryChartKind] =
    useState<SeriesChartKind>("bar");
  const [academicLevelChartKind, setAcademicLevelChartKind] =
    useState<SeriesChartKind>("bar");

  // "Paid" is the one balance-status slice branded with the tenant's own
  // accent color (a natural "your school's success" highlight); the other
  // three stay on the theme's default palette - a 4-way categorical
  // breakdown needs genuinely distinct hues for legibility, which two
  // configured brand colors can't derive on their own without risking a
  // low-contrast result. Numeric/text labels are always shown regardless
  // (never color-only), so this is a visual nicety, not a legibility
  // dependency.
  const balanceStatusColors: Record<string, string> = {
    paid: resolveChartColor(branding.accentColor, "--chart-1", resolvedTheme),
    partial: resolveChartColor(null, "--chart-2", resolvedTheme),
    unpaid: resolveChartColor(null, "--chart-3", resolvedTheme),
    no_fees: resolveChartColor(null, "--chart-4", resolvedTheme),
  };
  const categoryColor = resolveChartColor(
    branding.primaryColor,
    "--chart-1",
    resolvedTheme,
  );
  // "Paid" always binds to accentColor (matching the donut's "paid" slice
  // above) and "due" to primaryColor - one consistent color-to-meaning
  // mapping across every chart on this page, not a per-chart coincidence.
  const amountDueColor = resolveChartColor(
    branding.primaryColor,
    "--chart-2",
    resolvedTheme,
  );
  const amountPaidColor = resolveChartColor(
    branding.accentColor,
    "--chart-1",
    resolvedTheme,
  );

  const balanceChartConfig = {
    studentCount: { label: "Students" },
    paid: {
      label: BALANCE_STATUS_LABELS.paid,
      color: balanceStatusColors.paid,
    },
    partial: {
      label: BALANCE_STATUS_LABELS.partial,
      color: balanceStatusColors.partial,
    },
    unpaid: {
      label: BALANCE_STATUS_LABELS.unpaid,
      color: balanceStatusColors.unpaid,
    },
    no_fees: {
      label: BALANCE_STATUS_LABELS.no_fees,
      color: balanceStatusColors.no_fees,
    },
  } satisfies ChartConfig;

  const categoryChartConfig = {
    totalAmount: { label: "Total collected", color: categoryColor },
  } satisfies ChartConfig;

  const academicLevelChartConfig = {
    totalAmountDue: { label: "Amount due", color: amountDueColor },
    totalAmountPaid: { label: "Amount paid", color: amountPaidColor },
  } satisfies ChartConfig;

  const totalOutstanding = summary.balanceSummary.reduce(
    (sum, row) => sum + row.totalBalanceDue,
    0,
  );
  const totalCollected = summary.balanceSummary.reduce(
    (sum, row) => sum + row.totalAmountPaid,
    0,
  );
  const totalStudents = summary.balanceSummary.reduce(
    (sum, row) => sum + row.studentCount,
    0,
  );
  const hasData = totalStudents > 0;

  // "No class assigned" (not the DB's raw null) - this is the bucket for
  // students whose fee-balance row has no academic_level_id set at all,
  // distinct from a class that's simply named something unexpected.
  const academicLevelData = summary.academicLevelSummary.map((row) => ({
    ...row,
    academicLevelName: row.academicLevelName ?? "No class assigned",
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold tracking-normal">Overview</h2>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Outstanding balances, payment activity, and category/class
            breakdowns at a glance.
          </p>
        </div>
        <Button
          onClick={() => router.refresh()}
          type="button"
          variant="outline"
        >
          Refresh
        </Button>
      </div>

      {!hasData ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No students or fee structures configured yet. Once fee structures
            and students exist, balance and activity summaries will appear here.
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card
              style={
                branding.primaryColor
                  ? { borderColor: branding.primaryColor }
                  : undefined
              }
            >
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Total outstanding
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {formatAmount(totalOutstanding)}
                </p>
              </CardContent>
            </Card>
            <Card
              style={
                branding.primaryColor
                  ? { borderColor: branding.primaryColor }
                  : undefined
              }
            >
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Total collected
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {formatAmount(totalCollected)}
                </p>
              </CardContent>
            </Card>
            <Card
              style={
                branding.primaryColor
                  ? { borderColor: branding.primaryColor }
                  : undefined
              }
            >
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Students with balances
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">{totalStudents}</p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Balance status distribution</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col items-center gap-6 sm:flex-row sm:justify-center">
                <div className="relative h-64 w-64 shrink-0">
                  <ChartContainer
                    className="h-full w-full"
                    config={balanceChartConfig}
                  >
                    <PieChart>
                      <ChartTooltip
                        content={
                          <ChartTooltipContent
                            formatter={(value, _name, item) => {
                              const row = item.payload as {
                                balanceStatus: keyof typeof BALANCE_STATUS_LABELS;
                                studentCount: number;
                                totalBalanceDue: number;
                              };
                              return `${BALANCE_STATUS_LABELS[row.balanceStatus]}: ${value} students (${formatAmount(row.totalBalanceDue)} outstanding)`;
                            }}
                            hideLabel
                            nameKey="balanceStatus"
                          />
                        }
                      />
                      <Pie
                        data={summary.balanceSummary}
                        dataKey="studentCount"
                        innerRadius="62%"
                        nameKey="balanceStatus"
                        outerRadius="100%"
                        paddingAngle={2}
                        strokeWidth={2}
                      >
                        {summary.balanceSummary.map((row) => (
                          <Cell
                            fill={balanceStatusColors[row.balanceStatus]}
                            key={row.balanceStatus}
                          />
                        ))}
                      </Pie>
                    </PieChart>
                  </ChartContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <p className="text-2xl font-semibold">{totalStudents}</p>
                    <p className="text-xs text-muted-foreground">students</p>
                  </div>
                </div>
                <ul className="w-full max-w-xs space-y-2.5">
                  {summary.balanceSummary.map((row) => {
                    const percent =
                      totalStudents > 0
                        ? Math.round((row.studentCount / totalStudents) * 100)
                        : 0;
                    return (
                      <li
                        className="flex items-center justify-between gap-3 text-sm"
                        key={row.balanceStatus}
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{
                              backgroundColor:
                                balanceStatusColors[row.balanceStatus],
                            }}
                          />
                          {BALANCE_STATUS_LABELS[row.balanceStatus]}
                        </span>
                        <span className="text-muted-foreground">
                          {row.studentCount} · {percent}%
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Collected by payment category</CardTitle>
              <CardAction>
                <ChartKindToggle
                  onChange={setCategoryChartKind}
                  value={categoryChartKind}
                />
              </CardAction>
            </CardHeader>
            <CardContent>
              {summary.categorySummary.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  No payment categories configured yet.
                </p>
              ) : (
                <ChartContainer
                  className="max-h-80 w-full"
                  config={categoryChartConfig}
                >
                  {categoryChartKind === "bar" ? (
                    <BarChart data={summary.categorySummary}>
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
                    <LineChart data={summary.categorySummary}>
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
                        type="monotone"
                      />
                    </LineChart>
                  )}
                </ChartContainer>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Amount due vs. paid by class</CardTitle>
              <CardAction>
                <ChartKindToggle
                  onChange={setAcademicLevelChartKind}
                  value={academicLevelChartKind}
                />
              </CardAction>
            </CardHeader>
            <CardContent>
              <ChartContainer
                className="max-h-80 w-full"
                config={academicLevelChartConfig}
              >
                {academicLevelChartKind === "bar" ? (
                  <BarChart data={academicLevelData}>
                    <CartesianGrid vertical={false} />
                    <XAxis
                      axisLine={false}
                      dataKey="academicLevelName"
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
                    <ChartLegend content={<ChartLegendContent />} />
                    <Bar
                      dataKey="totalAmountDue"
                      fill="var(--color-totalAmountDue)"
                      radius={4}
                    />
                    <Bar
                      dataKey="totalAmountPaid"
                      fill="var(--color-totalAmountPaid)"
                      radius={4}
                    />
                  </BarChart>
                ) : (
                  <LineChart data={academicLevelData}>
                    <CartesianGrid vertical={false} />
                    <XAxis
                      axisLine={false}
                      dataKey="academicLevelName"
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
                    <ChartLegend content={<ChartLegendContent />} />
                    <Line
                      dataKey="totalAmountDue"
                      dot={{ r: 4 }}
                      stroke="var(--color-totalAmountDue)"
                      strokeWidth={2}
                      type="monotone"
                    />
                    <Line
                      dataKey="totalAmountPaid"
                      dot={{ r: 4 }}
                      stroke="var(--color-totalAmountPaid)"
                      strokeWidth={2}
                      type="monotone"
                    />
                  </LineChart>
                )}
              </ChartContainer>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
