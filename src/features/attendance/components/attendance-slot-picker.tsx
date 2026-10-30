"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { getSubjectHasEnrollment } from "@/features/academic-structure/subject-enrollment-actions";

const inputClass =
  "rounded-md border bg-background px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring";

// URL-backed state (docs/rendering-and-interaction-patterns.md) - a
// picked slot is a shareable/deep-linkable view (e.g. a Teacher bookmarks
// "today's JSS1 Maths attendance"), not local-only UI state.
export function AttendanceSlotPicker({
  tenantId,
  tenantSlug,
  subjects,
  academicLevels,
  departments,
  subjectId,
  academicLevelId,
  departmentId,
  sessionDate,
}: {
  tenantId: string;
  tenantSlug: string;
  subjects: { id: string; name: string }[];
  academicLevels: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  subjectId: string;
  academicLevelId: string;
  departmentId: string;
  sessionDate: string;
}) {
  const router = useRouter();
  const [subject, setSubject] = useState(subjectId);
  const [academicLevel, setAcademicLevel] = useState(academicLevelId);
  const [department, setDepartment] = useState(departmentId);
  const [date, setDate] = useState(sessionDate);
  // User-reported bug: a plain router.push() here gave zero visual
  // feedback while the server re-fetched the new slot's roster - the page
  // just sat there looking frozen for however long that round trip took.
  // Wrapping it in a transition (matching this codebase's own established
  // useDebouncedTableNavigation/admin-table precedent for this exact
  // class of "router-push-triggers-a-slow-RSC-refetch" problem) exposes
  // isPending so the button can show real feedback instead of nothing.
  const [isPending, startTransition] = useTransition();

  // Story 3.6, Scope Decision 7 - as the subject selection changes, check
  // whether it's enrollment-backed; if so, the level/department fields
  // are hidden and not required (the enrolled roster is used directly,
  // ignoring level/department for membership). Uses its own transition
  // (not the submit one above) so this lookup shows its own pending
  // feedback independently of a slot submission in flight.
  const [subjectHasEnrollment, setSubjectHasEnrollment] = useState(false);
  const [isCheckingEnrollment, startEnrollmentCheck] = useTransition();

  useEffect(() => {
    if (!subject) {
      setSubjectHasEnrollment(false);
      return;
    }
    let cancelled = false;
    startEnrollmentCheck(async () => {
      const result = await getSubjectHasEnrollment(tenantId, subject);
      if (cancelled) return;
      setSubjectHasEnrollment(result.ok ? result.data.hasEnrollment : false);
    });
    return () => {
      cancelled = true;
    };
  }, [subject, tenantId]);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const params = new URLSearchParams();
    params.set("subjectId", subject);
    if (!subjectHasEnrollment) {
      params.set("academicLevelId", academicLevel);
      if (department) params.set("departmentId", department);
    }
    params.set("sessionDate", date);
    startTransition(() => {
      router.push(`/${tenantSlug}/attendance?${params.toString()}`);
    });
  }

  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4"
      onSubmit={handleSubmit}
    >
      <label className="grid gap-1 text-sm font-medium">
        Subject
        <select
          className={inputClass}
          onChange={(event) => setSubject(event.target.value)}
          required
          value={subject}
        >
          <option disabled value="">
            Choose a subject
          </option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>

      {isCheckingEnrollment ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner aria-hidden="true" label="Checking subject" />
          Checking subject…
        </p>
      ) : subjectHasEnrollment ? (
        <p className="max-w-xs text-sm text-muted-foreground">
          This subject uses its own enrolled roster.
        </p>
      ) : (
        <>
          <label className="grid gap-1 text-sm font-medium">
            Academic level
            <select
              className={inputClass}
              onChange={(event) => setAcademicLevel(event.target.value)}
              required
              value={academicLevel}
            >
              <option disabled value="">
                Choose a level
              </option>
              {academicLevels.map((level) => (
                <option key={level.id} value={level.id}>
                  {level.name}
                </option>
              ))}
            </select>
          </label>

          <label className="grid gap-1 text-sm font-medium">
            Department (optional)
            <select
              className={inputClass}
              onChange={(event) => setDepartment(event.target.value)}
              value={department}
            >
              <option value="">Every department</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </>
      )}

      <label className="grid gap-1 text-sm font-medium">
        Date
        <input
          className={inputClass}
          onChange={(event) => setDate(event.target.value)}
          required
          type="date"
          value={date}
        />
      </label>

      <Button disabled={isPending || isCheckingEnrollment} type="submit">
        {isPending ? <Spinner aria-hidden="true" label="Loading" /> : null}
        <span aria-live="polite">{isPending ? "Loading…" : "Load class"}</span>
      </Button>
    </form>
  );
}
