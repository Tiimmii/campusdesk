"use client";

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
import { useTheme } from "next-themes";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { ASSESSMENT_STATUS_LABELS } from "@/features/examinations/assessment-list-query";
import type { AssessmentPerformanceRow } from "@/features/examinations/assessment-performance-queries";
import type { CurrentTenantBranding } from "@/features/branding/queries";
import { resolveChartColor } from "@/lib/theme/hex-to-hsl.ts";

const STATUS_ORDER = [
  "draft",
  "scheduled",
  "active",
  "completed",
  "archived",
] as const;

function average(values: number[]) {
  if (values.length === 0) return null;
  return Math.round(
    values.reduce((sum, value) => sum + value, 0) / values.length,
  );
}

export function ExaminationsDashboard({
  rows,
  branding,
  currentProfileId,
  canApprove,
}: {
  rows: AssessmentPerformanceRow[];
  branding: CurrentTenantBranding;
  currentProfileId: string;
  canApprove: boolean;
}) {
  // A Teacher sees only their own assessments; an HOD/School Administrator
  // already only ever receives rows within their own scope
  // (has_assessment_scope, enforced server-side in the RPC) - an HOD's
  // department-restricted scope naturally IS "staff below them," a School
  // Administrator's typically unrestricted scope naturally IS "everyone."
  // No separate staff-hierarchy concept needed or built.
  const scopedRows = canApprove
    ? rows
    : rows.filter((row) => row.createdByProfileId === currentProfileId);

  const hasData = scopedRows.length > 0;

  const { resolvedTheme } = useTheme();
  const primaryColor = resolveChartColor(
    branding.primaryColor,
    "--chart-1",
    resolvedTheme,
  );
  const accentColor = resolveChartColor(
    branding.accentColor,
    "--chart-2",
    resolvedTheme,
  );
  const highlightColor = resolveChartColor(
    branding.highlightColor,
    "--chart-3",
    resolvedTheme,
  );
  const notificationColor = resolveChartColor(
    branding.notificationColor,
    "--chart-4",
    resolvedTheme,
  );

  const totalAssessments = scopedRows.length;
  const totalSubmitted = scopedRows.reduce(
    (sum, row) => sum + row.submittedCount,
    0,
  );
  const totalGraded = scopedRows.reduce((sum, row) => sum + row.gradedCount, 0);
  const overallPassRate = average(
    scopedRows
      .map((row) => row.passRate)
      .filter((value): value is number => value !== null),
  );
  const pendingReviewCount = scopedRows.filter(
    (row) => row.reviewStatus === "pending_review",
  ).length;

  const statusColors: Record<string, string> = {
    draft: `hsl(var(--chart-5))`,
    scheduled: primaryColor,
    active: accentColor,
    completed: highlightColor,
    archived: `hsl(var(--chart-1))`,
  };

  const statusCounts = STATUS_ORDER.map((status) => ({
    status,
    label: ASSESSMENT_STATUS_LABELS[status],
    count: scopedRows.filter((row) => row.status === status).length,
  })).filter((entry) => entry.count > 0);

  const statusChartConfig = Object.fromEntries(
    statusCounts.map((entry) => [
      entry.status,
      { label: entry.label, color: statusColors[entry.status] },
    ]),
  ) satisfies ChartConfig;

  // Averages each subject's own non-null pass rates - matches the existing
  // performance table's per-assessment granularity rather than inventing
  // a weighted formula this domain doesn't use elsewhere.
  const subjectPassRates = new Map<string, number[]>();
  for (const row of scopedRows) {
    if (row.passRate === null) continue;
    const values = subjectPassRates.get(row.subjectName) ?? [];
    values.push(row.passRate);
    subjectPassRates.set(row.subjectName, values);
  }
  const subjectData = Array.from(subjectPassRates.entries()).map(
    ([subjectName, values]) => ({
      subjectName,
      passRate: average(values) ?? 0,
    }),
  );

  const subjectChartConfig = {
    passRate: { label: "Pass rate", color: primaryColor },
  } satisfies ChartConfig;

  // Per-teacher breakdown - only shown for an approver looking across more
  // than just their own work. created_by_profile_id (000079) is what
  // finally makes this possible - previously unattributed.
  const teacherStats = new Map<
    string,
    { name: string; count: number; passRates: number[] }
  >();
  if (canApprove) {
    for (const row of scopedRows) {
      const key = row.createdByProfileId ?? "unclaimed";
      const entry = teacherStats.get(key) ?? {
        name: row.createdByDisplayName ?? "Unclaimed",
        count: 0,
        passRates: [],
      };
      entry.count += 1;
      if (row.passRate !== null) entry.passRates.push(row.passRate);
      teacherStats.set(key, entry);
    }
  }
  const teacherData = Array.from(teacherStats.values())
    .map((entry) => ({
      name: entry.name,
      count: entry.count,
      passRate: average(entry.passRates),
    }))
    .sort((a, b) => b.count - a.count);

  const teacherChartConfig = {
    count: { label: "Assessments", color: highlightColor },
  } satisfies ChartConfig;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-normal">Overview</h2>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          {canApprove
            ? "Assessment activity and grading progress across your scope."
            : "Assessment activity and grading progress for your own assessments."}
        </p>
      </div>

      {!hasData ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No assessments yet{canApprove ? " within your scope" : ""}. Once
            assessments are created, activity and grading metrics will appear
            here.
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card
              style={
                branding.primaryColor
                  ? { borderColor: branding.primaryColor }
                  : undefined
              }
            >
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Total assessments
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">{totalAssessments}</p>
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
                  Overall pass rate
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {overallPassRate !== null ? `${overallPassRate}%` : "—"}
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
                  Grading progress
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {totalGraded} / {totalSubmitted}
                </p>
              </CardContent>
            </Card>
            <Card
              style={
                pendingReviewCount > 0
                  ? { borderColor: notificationColor }
                  : branding.primaryColor
                    ? { borderColor: branding.primaryColor }
                    : undefined
              }
            >
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Pending review
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p
                  className="text-2xl font-semibold"
                  style={
                    pendingReviewCount > 0
                      ? { color: notificationColor }
                      : undefined
                  }
                >
                  {pendingReviewCount}
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Status breakdown</CardTitle>
              </CardHeader>
              <CardContent>
                {statusCounts.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    No data yet.
                  </p>
                ) : (
                  <div className="flex flex-col items-center gap-6 sm:flex-row sm:justify-center">
                    <div className="relative h-56 w-56 shrink-0">
                      <ChartContainer
                        className="h-full w-full"
                        config={statusChartConfig}
                      >
                        <PieChart>
                          <ChartTooltip
                            content={
                              <ChartTooltipContent hideLabel nameKey="status" />
                            }
                          />
                          <Pie
                            data={statusCounts}
                            dataKey="count"
                            innerRadius="62%"
                            nameKey="status"
                            outerRadius="100%"
                            paddingAngle={2}
                            strokeWidth={2}
                          >
                            {statusCounts.map((entry) => (
                              <Cell
                                fill={statusColors[entry.status]}
                                key={entry.status}
                              />
                            ))}
                          </Pie>
                        </PieChart>
                      </ChartContainer>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                        <p className="text-2xl font-semibold">
                          {totalAssessments}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          assessments
                        </p>
                      </div>
                    </div>
                    <ul className="w-full max-w-xs space-y-2.5">
                      {statusCounts.map((entry) => (
                        <li
                          className="flex items-center justify-between gap-3 text-sm"
                          key={entry.status}
                        >
                          <span className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{
                                backgroundColor: statusColors[entry.status],
                              }}
                            />
                            {entry.label}
                          </span>
                          <span className="text-muted-foreground">
                            {entry.count}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Pass rate by subject</CardTitle>
              </CardHeader>
              <CardContent>
                {subjectData.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    No graded submissions with a passing score yet.
                  </p>
                ) : (
                  <ChartContainer
                    className="max-h-72 w-full"
                    config={subjectChartConfig}
                  >
                    <BarChart data={subjectData}>
                      <CartesianGrid vertical={false} />
                      <XAxis
                        axisLine={false}
                        dataKey="subjectName"
                        tickLine={false}
                      />
                      <YAxis
                        axisLine={false}
                        tickFormatter={(value) => `${value}%`}
                        tickLine={false}
                        width={40}
                      />
                      <ChartTooltip
                        content={
                          <ChartTooltipContent
                            formatter={(value) => `${value}%`}
                          />
                        }
                      />
                      <Bar
                        dataKey="passRate"
                        fill="var(--color-passRate)"
                        radius={4}
                      />
                    </BarChart>
                  </ChartContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {canApprove ? (
            <Card>
              <CardHeader>
                <CardTitle>Assessments by staff member</CardTitle>
              </CardHeader>
              <CardContent>
                {teacherData.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    No assessments yet.
                  </p>
                ) : (
                  <ChartContainer
                    className="w-full"
                    config={teacherChartConfig}
                    style={{
                      height: `${Math.max(120, teacherData.length * 44)}px`,
                    }}
                  >
                    <BarChart data={teacherData} layout="vertical">
                      <CartesianGrid horizontal={false} />
                      <XAxis axisLine={false} tickLine={false} type="number" />
                      <YAxis
                        axisLine={false}
                        dataKey="name"
                        tickLine={false}
                        type="category"
                        width={140}
                      />
                      <ChartTooltip
                        content={
                          <ChartTooltipContent
                            formatter={(value, _name, item) => {
                              const row =
                                item.payload as (typeof teacherData)[number];
                              return `${value} assessment${value === 1 ? "" : "s"}${
                                row.passRate !== null
                                  ? ` · ${row.passRate}% avg pass rate`
                                  : ""
                              }`;
                            }}
                          />
                        }
                      />
                      <Bar
                        dataKey="count"
                        fill="var(--color-count)"
                        radius={4}
                      />
                    </BarChart>
                  </ChartContainer>
                )}
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
