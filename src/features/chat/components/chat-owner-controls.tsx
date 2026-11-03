"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  updateChatSettings,
  type ChatOwnerOverview,
  type ChatSettingsRow,
} from "@/features/chat/owner-controls";

const SWITCHES: { key: keyof ChatSettingsRow; label: string; hint: string }[] =
  [
    {
      key: "enabled",
      label: "Assistants on",
      hint: "Master switch. Off stops both assistants at once.",
    },
    {
      key: "landing_enabled",
      label: "Landing assistant",
      hint: "The visitor chat on the public page.",
    },
    {
      key: "school_enabled",
      label: "School assistant",
      hint: "The in-app assistant for signed-in users.",
    },
  ];

const LIMITS: { key: keyof ChatSettingsRow; label: string }[] = [
  { key: "global_per_minute", label: "All assistants per minute" },
  { key: "global_per_day", label: "Per assistant per day" },
  { key: "global_per_month", label: "Per assistant per month" },
  { key: "anon_per_day", label: "Per visitor per day" },
  { key: "anon_per_minute", label: "Per visitor per minute" },
  { key: "user_per_day", label: "Per signed-in user per day" },
  { key: "user_per_minute", label: "Per signed-in user per minute" },
];

const number = new Intl.NumberFormat();

const ChatOwnerControls = ({ overview }: { overview: ChatOwnerOverview }) => {
  const [settings, setSettings] = useState(overview.settings);
  const [pending, startTransition] = useTransition();
  const { settings: saved } = overview;
  const dirty = JSON.stringify(settings) !== JSON.stringify(saved);

  const save = () => {
    startTransition(async () => {
      const changes: Record<string, number | boolean> = {};
      for (const key of Object.keys(settings) as (keyof ChatSettingsRow)[]) {
        if (settings[key] !== saved[key]) changes[key] = settings[key];
      }
      const result = await updateChatSettings(changes);
      if (result.ok) toast.success("Saved.");
      else toast.error(result.error.message);
    });
  };

  const meters = (["landing", "school"] as const).flatMap((surface) => {
    const name = surface === "landing" ? "Landing" : "School";
    return [
      {
        label: `${name}, today`,
        used: overview.today[surface],
        cap: saved.global_per_day,
      },
      {
        label: `${name}, this month`,
        used: overview.month[surface],
        cap: saved.global_per_month,
      },
    ];
  });

  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2">
        {meters.map((item) => {
          const pct = Math.min(100, Math.round((item.used / item.cap) * 100));
          return (
            <div key={item.label} className="space-y-2 border p-4">
              <p className="text-sm text-muted-foreground">{item.label}</p>
              <p className="font-figure text-2xl">
                {number.format(item.used)}{" "}
                <span className="text-base text-muted-foreground">
                  of {number.format(item.cap)} requests
                </span>
              </p>
              <div
                role="progressbar"
                aria-label={`${item.label} against the cap`}
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2 w-full bg-muted"
              >
                <div
                  className="h-full bg-primary"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Switches</h2>
        <ul className="divide-y border">
          {SWITCHES.map((item) => (
            <li
              key={item.key}
              className="flex items-center justify-between gap-4 p-4"
            >
              <div>
                <label
                  htmlFor={`sw-${item.key}`}
                  className="text-sm font-medium"
                >
                  {item.label}
                </label>
                <p className="text-sm text-muted-foreground">{item.hint}</p>
              </div>
              <Switch
                id={`sw-${item.key}`}
                checked={settings[item.key] as boolean}
                onCheckedChange={(value) =>
                  setSettings({ ...settings, [item.key]: value })
                }
              />
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Limits</h2>
        <p className="text-sm text-muted-foreground">
          Keep the daily total under your provider&apos;s free allowance so
          visitors see &ldquo;back tomorrow&rdquo; instead of an error.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {LIMITS.map((item) => (
            <label key={item.key} className="space-y-1 text-sm">
              <span className="font-medium">{item.label}</span>
              <input
                type="number"
                min={1}
                max={1000000}
                inputMode="numeric"
                value={settings[item.key] as number}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    [item.key]: Number(e.target.value),
                  })
                }
                className="h-10 w-full border bg-background px-3 font-figure"
              />
            </label>
          ))}
        </div>
      </div>

      <Button onClick={save} disabled={!dirty || pending}>
        {pending ? "Saving" : "Save changes"}
      </Button>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Last 14 days</h2>
        {overview.usage.length === 0 ? (
          <p className="text-sm text-muted-foreground">No requests yet.</p>
        ) : (
          <div className="overflow-x-auto border">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left">
                <tr>
                  <th className="p-3 font-medium">Day</th>
                  <th className="p-3 font-medium">Assistant</th>
                  <th className="p-3 text-right font-medium">Requests</th>
                  <th className="p-3 text-right font-medium">Input tokens</th>
                  <th className="p-3 text-right font-medium">Output tokens</th>
                </tr>
              </thead>
              <tbody className="divide-y font-figure">
                {overview.usage.map((row) => (
                  <tr key={`${row.day}-${row.surface}`}>
                    <td className="p-3">{row.day}</td>
                    <td className="p-3 font-body capitalize">{row.surface}</td>
                    <td className="p-3 text-right">
                      {number.format(row.requests)}
                    </td>
                    <td className="p-3 text-right">
                      {number.format(row.inputTokens)}
                    </td>
                    <td className="p-3 text-right">
                      {number.format(row.outputTokens)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default ChatOwnerControls;
