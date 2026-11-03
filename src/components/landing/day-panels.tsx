"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";

const panelBase =
  "flex flex-col gap-4 border border-ink/20 bg-paper p-5 text-ink sm:p-6";

const Chip = ({
  children,
  tone = "plain",
}: {
  children: React.ReactNode;
  tone?: "plain" | "field" | "ink" | "pen";
}) => (
  <span
    className={cn(
      "inline-flex h-6 items-center px-2 text-sm",
      tone === "plain" && "bg-paper-3 text-ink",
      tone === "field" && "bg-field text-field-ink",
      tone === "ink" && "bg-ink text-paper",
      tone === "pen" && "bg-pen text-paper",
    )}
  >
    {children}
  </span>
);

export const AdmissionsPanel = () => {
  const rows = [
    { id: "Applicant 0412", entry: "Year 7 entry", ok: true },
    { id: "Applicant 0413", entry: "Year 7 entry", ok: true },
    { id: "Applicant 0414", entry: "Year 10 entry", ok: false },
    { id: "Applicant 0415", entry: "Year 7 entry", ok: true },
  ];
  return (
    <div className={panelBase}>
      <p className="font-display text-xl font-extrabold">Applications</p>
      <ul className="divide-y divide-rule border-y border-rule">
        {rows.map((r) => (
          <li
            key={r.id}
            className="flex items-center justify-between gap-3 py-3"
          >
            <span>
              <span className="block font-semibold">{r.id}</span>
              <span className="text-sm text-ink-muted">{r.entry}</span>
            </span>
            {r.ok ? (
              <Chip tone="field">Requirements complete</Chip>
            ) : (
              <Chip tone="pen">Birth certificate missing</Chip>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
};

type Mark = "present" | "late" | "absent";
const NEXT: Record<Mark, Mark> = {
  present: "late",
  late: "absent",
  absent: "present",
};
const INITIAL: Mark[] = [
  "present",
  "present",
  "late",
  "present",
  "present",
  "absent",
  "present",
  "present",
  "present",
  "late",
  "present",
  "present",
];

export const AttendancePanel = () => {
  const [marks, setMarks] = useState<Mark[]>(INITIAL);
  const count = (m: Mark) => marks.filter((x) => x === m).length;
  return (
    <div className={panelBase}>
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-display text-xl font-extrabold">Year 7 register</p>
        <p className="font-figure text-sm tabular-nums">
          {count("present")} present, {count("late")} late, {count("absent")}{" "}
          absent
        </p>
      </div>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {marks.map((m, i) => (
          <li key={i}>
            <button
              type="button"
              onClick={() =>
                setMarks((cur) => cur.map((x, j) => (j === i ? NEXT[x] : x)))
              }
              className={cn(
                "flex h-14 w-full flex-col items-start justify-center px-3 text-left transition-colors duration-150",
                m === "present" && "bg-paper-2 hover:bg-paper-3",
                m === "late" && "bg-field hover:brightness-95",
                m === "absent" && "bg-ink text-paper hover:bg-ink-2",
              )}
              aria-label={`Student ${String(i + 1).padStart(2, "0")}: ${m}. Press to change.`}
            >
              <span className="text-sm font-semibold">
                Student {String(i + 1).padStart(2, "0")}
              </span>
              <span className="text-sm capitalize">{m}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="text-sm text-ink-muted">Press a name to change its mark.</p>
    </div>
  );
};

export const ExamsPanel = () => (
  <div className={panelBase}>
    <div className="flex items-baseline justify-between gap-3">
      <p className="font-display text-xl font-extrabold">
        Mathematics, Year 10
      </p>
      <p className="font-figure text-base tabular-nums">38:12 left</p>
    </div>
    <ol className="grid grid-cols-10 gap-1.5">
      {Array.from({ length: 20 }, (_, i) => (
        <li
          key={i}
          className={cn(
            "flex aspect-square items-center justify-center font-figure text-sm tabular-nums",
            i < 13 ? "bg-ink text-paper" : "bg-paper-3",
            i === 13 && "outline outline-2 outline-offset-1 outline-ink",
          )}
        >
          {i + 1}
        </li>
      ))}
    </ol>
    <div className="flex items-center justify-between gap-3 border-t border-rule pt-4">
      <p className="text-sm text-ink-muted">13 of 20 answered</p>
      <Chip tone="field">Saved to the server</Chip>
    </div>
  </div>
);

export const FinancePanel = () => (
  <div className={panelBase}>
    <div className="flex items-baseline justify-between gap-3">
      <p className="font-display text-xl font-extrabold">Receipt</p>
      <Chip>Sample figures</Chip>
    </div>
    <dl className="divide-y divide-rule border-y border-rule">
      {[
        ["Tuition, first term", "₦150,000"],
        ["Paid online", "₦150,000"],
      ].map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3 py-3">
          <dt>{k}</dt>
          <dd className="font-figure tabular-nums">{v}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-3 py-3 font-semibold">
        <dt>Balance</dt>
        <dd className="font-figure tabular-nums">₦0</dd>
      </div>
    </dl>
    <p className="text-sm text-ink-muted">
      The guardian&rsquo;s balance changed the moment the payment cleared.
    </p>
  </div>
);

export const BroadcastsPanel = () => (
  <div className={panelBase}>
    <div className="flex items-baseline justify-between gap-3">
      <p className="font-display text-xl font-extrabold">To Year 7 guardians</p>
      <Chip>Email and in-app</Chip>
    </div>
    <p className="border-l-4 border-field-ink pl-4 text-lg leading-snug">
      Tomorrow is a half day. Pickup begins at 12:30 at the main gate.
    </p>
    <div className="mt-auto flex items-center gap-3">
      <span className="inline-flex h-10 items-center bg-ink px-5 font-semibold text-paper">
        Sent
      </span>
      <span className="text-sm text-ink-muted">13:30 by the head teacher</span>
    </div>
  </div>
);

export const AuditPanel = () => {
  const rows = [
    ["15:38", "Guardian", "Paid first-term tuition"],
    ["13:30", "Head teacher", "Sent a broadcast to Year 7"],
    ["09:41", "Teacher", "Opened the Year 10 mathematics paper"],
    ["08:16", "Teacher", "Marked the Year 7 register"],
    ["07:52", "School staff", "Approved Applicant 0412"],
  ];
  return (
    <div className={panelBase}>
      <p className="font-display text-xl font-extrabold">Audit log</p>
      <ul className="divide-y divide-rule border-y border-rule">
        {rows.map(([t, who, what]) => (
          <li
            key={t}
            className="grid grid-cols-[3.5rem_7rem_1fr] items-baseline gap-3 py-2.5 text-[0.95rem]"
          >
            <span className="font-figure tabular-nums">{t}</span>
            <span className="font-semibold">{who}</span>
            <span>{what}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

export const DAY_PANELS = [
  AdmissionsPanel,
  AttendancePanel,
  ExamsPanel,
  FinancePanel,
  BroadcastsPanel,
  AuditPanel,
];
