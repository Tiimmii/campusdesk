// S17-2 (Story 13.2), Task 5 - the id-cards Edge Function returns the
// assembled PDF as a base64 string inside the ActionResult (JSON can't
// carry raw bytes); this turns that back into a real file download in the
// browser. No existing precedent in this codebase generates a file
// server-side and hands it back through a Server Action, so this is a new,
// small, self-contained helper rather than an extension of an existing one.
export function downloadIdCardsPdf(pdfBase64: string, filename: string) {
  const byteChars = atob(pdfBase64);
  const byteNumbers = new Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i += 1) {
    byteNumbers[i] = byteChars.charCodeAt(i);
  }
  const blob = new Blob([new Uint8Array(byteNumbers)], {
    type: "application/pdf",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
