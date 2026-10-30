"use client";

import { useState } from "react";
import { useTheme } from "next-themes";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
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
import { resolveChartColor } from "@/lib/theme/hex-to-hsl.ts";
import type { CurrentTenantBranding } from "@/features/branding/queries";
import type { AttendanceDashboardSummary } from "@/features/attendance/report-queries";

type SeriesChartKind = "bar" | "line";

function percentFormatter(value: unknown) {
  // Code review fix: Number(null) is 0, not NaN - a null rate would have
  // silently rendered as "0%" instead of "-" if this were ever reached
  // with one (currently unreachable behind the hasData guard, but not a
  // guarantee worth relying on implicitly).
  if (value == null) return "-";
  const rate = Number(value);
  return Number.isFinite(rate) ? `${Math.round(rate * 100)}%` : "-";
}

// Mirrors FinanceDashboard's own ChartKindToggle exactly (Scope Decision
// 9) - no shared extraction exists yet for this small segmented control,
// matching that file's own precedent of defining it locally.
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

// Subtask 3.2 - real recharts visuals following FinanceDashboard's own
// established pattern exactly (Scope Decision 9): ChartContainer/
// ChartConfig, branding-color resolution via resolveChartColor, a bar/
// line toggle per breakdown chart. The trend chart is always a line
// (time-series data reads naturally as one), the class/department
// breakdowns get the same toggle FinanceDashboard uses for its own
// category/class breakdowns.
export function AttendanceReportDashboard({
  summary,
  branding,
}: {
  summary: AttendanceDashboardSummary;
  branding: CurrentTenantBranding;
}) {
  const { resolvedTheme } = useTheme();
  const [levelChartKind, setLevelChartKind] = useState<SeriesChartKind>("bar");
  const [departmentChartKind, setDepartmentChartKind] =
    useState<SeriesChartKind>("bar");

  const presentColor = resolveChartColor(
    branding.accentColor,
    "--chart-1",
    resolvedTheme,
  );
  const absentColor = resolveChartColor(null, "--chart-2", resolvedTheme);
  const lateColor = resolveChartColor(null, "--chart-3", resolvedTheme);

  const statusChartConfig = {
    presentCount: { label: "Present", color: presentColor },
    absentCount: { label: "Absent", color: absentColor },
    lateCount: { label: "Late", color: lateColor },
  } satisfies ChartConfig;

  // "No class assigned"/"No department assigned" - the RPC returns null
  // academicLevelName/departmentName as-is (Scope Decision from the
  // story's own Subtask 1.2), fallback labeled client-side exactly
  // matching FinanceDashboard's own academicLevelData pattern.
  const levelData = summary.academicLevelSummary.map((row) => ({
    ...row,
    academicLevelName: row.academicLevelName ?? "No class assigned",
  }));
  const departmentData = summary.departmentSummary.map((row) => ({
    ...row,
    departmentName: row.departmentName ?? "No department assigned",
  }));

  const { institutionSummary } = summary;
  const hasData = institutionSummary.totalRecorded > 0;

  return (
    <div className="space-y-6">
      {!hasData ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No attendance has been recorded for this range and these filters
            yet.
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            <Card
              style={
                branding.primaryColor
                  ? { borderColor: branding.primaryColor }
                  : undefined
              }
            >
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Attendance rate
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {percentFormatter(institutionSummary.attendanceRate)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Present
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {institutionSummary.presentCount}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Absent
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {institutionSummary.absentCount}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  Late
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {institutionSummary.lateCount}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Daily trend</CardTitle>
            </CardHeader>
            <CardContent>
              {summary.trendSummary.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  No recorded days in this range.
                </p>
              ) : (
                <ChartContainer
                  className="max-h-80 w-full"
                  config={statusChartConfig}
                >
                  <LineChart data={summary.trendSummary}>
                    <CartesianGrid vertical={false} />
                    <XAxis
                      axisLine={false}
                      dataKey="sessionDate"
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                      width={40}
                    />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <ChartLegend content={<ChartLegendContent />} />
                    <Line
                      dataKey="presentCount"
                      dot={{ r: 3 }}
                      stroke="var(--color-presentCount)"
                      strokeWidth={2}
                      type="monotone"
                    />
                    <Line
                      dataKey="absentCount"
                      dot={{ r: 3 }}
                      stroke="var(--color-absentCount)"
                      strokeWidth={2}
                      type="monotone"
                    />
                    <Line
                      dataKey="lateCount"
                      dot={{ r: 3 }}
                      stroke="var(--color-lateCount)"
                      strokeWidth={2}
                      type="monotone"
                    />
                  </LineChart>
                </ChartContainer>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>By class</CardTitle>
              <ChartKindToggle
                onChange={setLevelChartKind}
                value={levelChartKind}
              />
            </CardHeader>
            <CardContent>
              {levelData.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  No data for this range and these filters.
                </p>
              ) : (
                <ChartContainer
                  className="max-h-80 w-full"
                  config={statusChartConfig}
                >
                  {levelChartKind === "bar" ? (
                    <BarChart data={levelData}>
                      <CartesianGrid vertical={false} />
                      <XAxis
                        axisLine={false}
                        dataKey="academicLevelName"
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        axisLine={false}
                        tickLine={false}
                        width={40}
                      />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <ChartLegend content={<ChartLegendContent />} />
                      <Bar
                        dataKey="presentCount"
                        fill="var(--color-presentCount)"
                        radius={4}
                      />
                      <Bar
                        dataKey="absentCount"
                        fill="var(--color-absentCount)"
                        radius={4}
                      />
                      <Bar
                        dataKey="lateCount"
                        fill="var(--color-lateCount)"
                        radius={4}
                      />
                    </BarChart>
                  ) : (
                    <LineChart data={levelData}>
                      <CartesianGrid vertical={false} />
                      <XAxis
                        axisLine={false}
                        dataKey="academicLevelName"
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        axisLine={false}
                        tickLine={false}
                        width={40}
                      />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <ChartLegend content={<ChartLegendContent />} />
                      <Line
                        dataKey="presentCount"
                        dot={{ r: 4 }}
                        stroke="var(--color-presentCount)"
                        strokeWidth={2}
                        type="monotone"
                      />
                      <Line
                        dataKey="absentCount"
                        dot={{ r: 4 }}
                        stroke="var(--color-absentCount)"
                        strokeWidth={2}
                        type="monotone"
                      />
                      <Line
                        dataKey="lateCount"
                        dot={{ r: 4 }}
                        stroke="var(--color-lateCount)"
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
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>By department</CardTitle>
              <ChartKindToggle
                onChange={setDepartmentChartKind}
                value={departmentChartKind}
              />
            </CardHeader>
            <CardContent>
              {departmentData.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  No data for this range and these filters.
                </p>
              ) : (
                <ChartContainer
                  className="max-h-80 w-full"
                  config={statusChartConfig}
                >
                  {departmentChartKind === "bar" ? (
                    <BarChart data={departmentData}>
                      <CartesianGrid vertical={false} />
                      <XAxis
                        axisLine={false}
                        dataKey="departmentName"
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        axisLine={false}
                        tickLine={false}
                        width={40}
                      />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <ChartLegend content={<ChartLegendContent />} />
                      <Bar
                        dataKey="presentCount"
                        fill="var(--color-presentCount)"
                        radius={4}
                      />
                      <Bar
                        dataKey="absentCount"
                        fill="var(--color-absentCount)"
                        radius={4}
                      />
                      <Bar
                        dataKey="lateCount"
                        fill="var(--color-lateCount)"
                        radius={4}
                      />
                    </BarChart>
                  ) : (
                    <LineChart data={departmentData}>
                      <CartesianGrid vertical={false} />
                      <XAxis
                        axisLine={false}
                        dataKey="departmentName"
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        axisLine={false}
                        tickLine={false}
                        width={40}
                      />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <ChartLegend content={<ChartLegendContent />} />
                      <Line
                        dataKey="presentCount"
                        dot={{ r: 4 }}
                        stroke="var(--color-presentCount)"
                        strokeWidth={2}
                        type="monotone"
                      />
                      <Line
                        dataKey="absentCount"
                        dot={{ r: 4 }}
                        stroke="var(--color-absentCount)"
                        strokeWidth={2}
                        type="monotone"
                      />
                      <Line
                        dataKey="lateCount"
                        dot={{ r: 4 }}
                        stroke="var(--color-lateCount)"
                        strokeWidth={2}
                        type="monotone"
                      />
                    </LineChart>
                  )}
                </ChartContainer>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
