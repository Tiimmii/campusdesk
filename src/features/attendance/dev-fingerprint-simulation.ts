// Task 5, Subtask 5.2 - dev-only (process.env.NODE_ENV !== "production",
// same convention as 13.3's own device simulator).
//
// Code review fix: this used to be a single fixed string shared by every
// student's simulated enrollment/scan. Scope Decision 10 requires the
// simulated capture to be "a synthetic-but-consistent value per student"
// specifically so "a given 'simulated finger' reliably matches itself on
// a later scan and reliably fails to match a different student's" - a
// single shared constant can only ever satisfy the first half of that.
// Deriving it from the student's own id keeps it consistent across an
// enrollment/scan pair for the SAME student while guaranteeing it never
// collides with a different student's - never referenced by production
// code.
export function devSimulatedFingerprintCapture(studentId: string): string {
  return `dev-simulated-finger-${studentId}`;
}
