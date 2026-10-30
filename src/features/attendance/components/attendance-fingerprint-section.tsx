// Live follow-up (2026-10-03): fingerprint capture deferred - no scanner
// vendor is chosen or integrated yet (see deferred-work.md's "s17-4 live
// follow-up" entry for the full reasoning and the trigger for picking this
// back up). Deliberately a static "coming soon" card, not the functional
// enrollment picker - keeping the enrollment entry point live with no real
// capture behind it would just dead-end an admin who clicks it. The
// underlying migration/RPCs/dialog/dev-simulation code is untouched and
// still fully testable in dev via the Fingerprint mode's own disabled-tab
// tooltip pointing here - this component just stops surfacing it as a
// real, usable feature.
export function AttendanceFingerprintSection() {
  return (
    <div className="space-y-1 rounded-lg border bg-card p-4">
      <p className="text-sm font-medium">
        Fingerprint enrollment{" "}
        <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Coming soon
        </span>
      </p>
      <p className="text-sm text-muted-foreground">
        Fingerprint scanning needs compatible scanner hardware integration,
        which isn&apos;t set up yet. Use Manual or Scan QR for attendance in the
        meantime.
      </p>
    </div>
  );
}
