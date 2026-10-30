// Story 11.6: browser-only, like csv-export.ts - both export formats read
// the exact same LedgerRow[] (Scope Decision #7), just written out
// differently. This is the one genuinely new technique in this story:
// jsPDF's addImage needs a data URI, not a remote URL, so a signed
// logoUrl has to be fetched and converted client-side first.
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

import { getInitials } from "@/lib/utils";
import type { LedgerRow } from "@/features/finance/export-ledger-actions";

// Live feedback (2026-09-03): the Amount column showed a broken "¦" glyph
// instead of "₦" - jsPDF's standard 14 PDF fonts (Helvetica, the default
// here) only cover WinAnsi/Latin-1, which doesn't include the Naira sign
// (U+20A6). formatAmount's own ₦-symbol output (used everywhere else in the
// app - the browser renders it fine with a real font) can't be reused here
// without embedding a custom Unicode font. "NGN 2,000.00" is the standard
// ASCII-safe stand-in financial documents use when a currency glyph isn't
// available - the CSV export is unaffected (plain text, no font rendering).
function pdfAmount(amount: number) {
  const magnitude = new Intl.NumberFormat(undefined, {
    style: "decimal",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(amount));
  return `${amount < 0 ? "-" : ""}NGN ${magnitude}`;
}

const LOGO_BOX_SIZE = 16;
// branding-form.tsx's own ALLOWED_TYPES - a school can upload any of these
// as its logo. jsPDF's addImage needs to be told which one it's decoding;
// passing the wrong format for real image bytes produces a corrupted or
// blank image rather than throwing, so this can't be left hardcoded to
// "PNG". SVG isn't in this map on purpose - addImage cannot rasterize SVG
// at all, so an SVG logo degrades to the initials badge below, same as a
// fetch failure.
const JSPDF_IMAGE_FORMAT: Record<string, string> = {
  "image/png": "PNG",
  "image/jpeg": "JPEG",
};

type LogoImage = { dataUri: string; format: string } | null;

async function fetchLogoImage(logoUrl: string): Promise<LogoImage> {
  try {
    const response = await fetch(logoUrl);
    if (!response.ok) return null;
    const blob = await response.blob();
    const format = JSPDF_IMAGE_FORMAT[blob.type];
    if (!format) return null;
    const dataUri = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    return dataUri ? { dataUri, format } : null;
  } catch {
    // A broken/expired signed URL, an unsupported type, or any other
    // fetch/conversion failure all degrade to the initials badge, same as
    // every other branded surface in this app (TenantLogo's own
    // established fallback) - never a broken image, never a thrown error
    // that would block the export.
    return null;
  }
}

function drawBrandedHeader(
  doc: jsPDF,
  tenantDisplayName: string,
  logo: LogoImage,
  accentColor: string,
) {
  const marginX = 14;
  const headerY = 15;

  if (logo) {
    try {
      doc.addImage(
        logo.dataUri,
        logo.format,
        marginX,
        headerY,
        LOGO_BOX_SIZE,
        LOGO_BOX_SIZE,
      );
    } catch {
      drawInitialsBadge(doc, tenantDisplayName, marginX, headerY, accentColor);
    }
  } else {
    drawInitialsBadge(doc, tenantDisplayName, marginX, headerY, accentColor);
  }

  doc.setFontSize(16);
  doc.setTextColor(accentColor);
  doc.text(tenantDisplayName, marginX + LOGO_BOX_SIZE + 6, headerY + 7);
  doc.setFontSize(11);
  doc.setTextColor("#374151");
  doc.text("Payment ledger", marginX + LOGO_BOX_SIZE + 6, headerY + 14);

  return headerY + LOGO_BOX_SIZE + 8;
}

function drawInitialsBadge(
  doc: jsPDF,
  tenantDisplayName: string,
  x: number,
  y: number,
  accentColor: string,
) {
  doc.setFillColor(accentColor);
  doc.roundedRect(x, y, LOGO_BOX_SIZE, LOGO_BOX_SIZE, 2, 2, "F");
  doc.setFontSize(10);
  doc.setTextColor("#ffffff");
  doc.text(
    getInitials(tenantDisplayName) || "?",
    x + LOGO_BOX_SIZE / 2,
    y + LOGO_BOX_SIZE / 2 + 3,
    { align: "center" },
  );
}

function pdfFilenameSlug(title: string) {
  return title.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
}

export async function exportLedgerToPdf({
  rows,
  tenantDisplayName,
  logoUrl,
  primaryColor,
}: {
  rows: LedgerRow[];
  tenantDisplayName: string;
  logoUrl: string | null;
  primaryColor: string | null;
}) {
  const doc = new jsPDF();
  const accentColor =
    primaryColor && /^#[0-9a-f]{6}$/i.test(primaryColor)
      ? primaryColor
      : "#2563eb";

  const logo = logoUrl ? await fetchLogoImage(logoUrl) : null;
  const startY = drawBrandedHeader(doc, tenantDisplayName, logo, accentColor);

  // Code review fix: a full-history export can span many pages, and the
  // branded header above was only ever drawn once, before autoTable - every
  // page after the first showed only autoTable's own default repeated
  // column headers, no logo/tenant name/accent color. didDrawPage re-draws
  // the same branded header on every page autoTable produces.
  autoTable(doc, {
    startY,
    head: [
      [
        "Receipt #",
        "Date",
        "Student",
        "Category",
        "Amount",
        "Source",
        "Corrects #",
        "Reference",
        "Note",
      ],
    ],
    body: rows.map((row) => [
      String(row.receiptNumber),
      row.paymentDate,
      `${row.studentFirstName} ${row.studentLastName}`,
      row.categoryName,
      pdfAmount(row.amount),
      row.source,
      row.correctsReceiptNumber ? String(row.correctsReceiptNumber) : "—",
      row.reference ?? "—",
      row.note ?? "—",
    ]),
    headStyles: { fillColor: accentColor },
    styles: { fontSize: 8 },
    margin: { top: startY },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) {
        drawBrandedHeader(doc, tenantDisplayName, logo, accentColor);
      }
    },
  });

  doc.save(`${pdfFilenameSlug(tenantDisplayName)}-payment-ledger.pdf`);
}
