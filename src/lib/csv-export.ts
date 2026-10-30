// Shared client-side CSV builder/download - extracted because the same
// ~15-line quote-escape-and-download snippet was about to be duplicated a
// third time (existing precedent: assessment-access-code-dialog.tsx's own
// local downloadCodesCsv). Browser-only (Blob/URL.createObjectURL), not
// usable from a Server Action.
export function downloadCsv(
  filename: string,
  headers: string[],
  rows: (string | number)[][],
) {
  const csv = [headers, ...rows]
    .map((row) =>
      row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","),
    )
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

// Matches assessment-access-code-dialog.tsx's own filename-sanitizing
// convention exactly, extracted so every export button produces
// consistently safe filenames.
export function csvFilename(title: string, suffix: string) {
  return `${title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${suffix}.csv`;
}
