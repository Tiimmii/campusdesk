"use client";

import { Button } from "@/components/ui/button";

export function ReceiptPrintButton() {
  return (
    <Button
      className="print:hidden"
      onClick={() => window.print()}
      type="button"
    >
      Print / Save as PDF
    </Button>
  );
}
