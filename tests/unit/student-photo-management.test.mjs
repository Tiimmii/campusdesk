import { readFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relativePath) {
  return readFileSync(path.join(root, relativePath), "utf8");
}

// S17-2 follow-up: student photos for printed ID cards. Two-tier
// convention (pgTAP for the migration/RPCs, this file for TS/JS wiring) -
// pgTAP already covers update_student_photo/get_students_for_id_cards
// directly in supabase/tests/student_photos.sql.

const idCardActionsSource = read("src/features/records/id-card-actions.ts");
const photoDialogSource = read(
  "src/features/records/components/student-photo-dialog.tsx",
);
const idCardsFunctionSource = read("supabase/functions/id-cards/index.ts");
const studentListQuerySource = read(
  "src/features/records/student-list-query.ts",
);
const studentTableSource = read(
  "src/features/records/components/student-records-table.tsx",
);

// updateStudentPhoto persists a path the CLIENT already uploaded directly
// to Storage - it must never itself call supabase.storage (that would be
// a second, redundant upload path) and must forward photoPath as-is
// (including null, to clear) to update_student_photo.
assert(
  idCardActionsSource.includes('supabase.rpc("update_student_photo"') &&
    idCardActionsSource.includes("p_photo_path: parsed.data.photoPath"),
  "updateStudentPhoto calls update_student_photo, passing photoPath through as p_photo_path",
);
assert(
  !/updateStudentPhoto[\s\S]{0,400}supabase\.storage/.test(idCardActionsSource),
  "updateStudentPhoto itself never touches supabase.storage - the upload already happened client-side",
);

// StudentPhotoDialog uploads directly to Storage (mirroring BrandingForm's
// own logo-upload shape), then calls the Server Action with the resulting
// path - never a raw File object.
assert(
  photoDialogSource.includes(
    '.storage\n      .from("student-photos")\n      .upload(path, file)',
  ) ||
    (photoDialogSource.includes('.from("student-photos")') &&
      photoDialogSource.includes(".upload(path, file)")),
  "StudentPhotoDialog uploads the file directly to the student-photos bucket client-side",
);
assert(
  photoDialogSource.includes("updateStudentPhoto({") &&
    photoDialogSource.includes("photoPath: pendingPath"),
  "StudentPhotoDialog's save action passes the uploaded path (pendingPath), not the raw file",
);
assert(
  photoDialogSource.includes("photoPath: null") &&
    photoDialogSource.includes("handleRemove"),
  "StudentPhotoDialog has a dedicated remove action passing photoPath: null to clear the photo",
);
assert(
  photoDialogSource.includes("createSignedUrl") &&
    photoDialogSource.includes("if (!open) return;"),
  "StudentPhotoDialog resolves the current photo to a signed URL lazily, only when opened - not eagerly for every row",
);

// The id-cards Edge Function embeds a photo when present and degrades to
// a placeholder (never a failure) when absent or unreadable.
assert(
  idCardsFunctionSource.includes("async function embedStudentPhoto") &&
    idCardsFunctionSource.includes(".download(student.photo_path)"),
  "id-cards downloads each student's photo via the caller's own forwarded JWT (same RLS as get_students_for_id_cards)",
);
assert(
  /embedStudentPhoto[\s\S]*?catch \{\s*return null;\s*\}/.test(
    idCardsFunctionSource,
  ),
  "embedStudentPhoto never throws - a broken/unreadable photo degrades to null (no image), not a batch failure",
);
assert(
  idCardsFunctionSource.includes("drawRectangle") &&
    idCardsFunctionSource.includes("if (photoImage) {"),
  "a missing photo renders a neutral placeholder box so every card keeps the same layout",
);

// The students list query exposes photoPath (a raw storage path, not a
// displayable URL) so the table/dialog can tell whether a photo exists
// without eagerly signing a URL for every row.
assert(
  studentListQuerySource.includes("photo_path") &&
    studentListQuerySource.includes("photoPath: row.photo_path"),
  "fetchStudentList selects photo_path and maps it to photoPath on StudentRow",
);

// The students table wires a "Photo" row action controlled the same way
// as every other per-row dialog here (open/onOpenChange keyed by row.id).
assert(
  studentTableSource.includes('"Photo"') &&
    studentTableSource.includes("setPhotoTarget(row)") &&
    studentTableSource.includes("photoTarget?.id === row.id"),
  "the students table has a Photo row action controlling StudentPhotoDialog the same way RotateStudentQrTokenButton is controlled",
);

console.log("Student photo management wiring verified.");
