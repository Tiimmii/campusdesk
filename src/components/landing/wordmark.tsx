import Link from "next/link";

import { cn } from "@/lib/utils";

const CELLS: Array<[number, number]> = [
  [0, 0],
  [1, 0],
  [2, 0],
  [0, 1],
  [0, 2],
  [1, 2],
  [2, 2],
];

export const WordmarkGlyph = ({ className }: { className?: string }) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 17 17"
    className={cn("size-6 shrink-0", className)}
    fill="currentColor"
  >
    {CELLS.map(([x, y]) => (
      <rect key={`${x}${y}`} x={x * 6} y={y * 6} width="5" height="5" />
    ))}
  </svg>
);

const Wordmark = ({ className }: { className?: string }) => {
  return (
    <Link
      href="/"
      aria-label="CampusDesk home"
      className={cn("inline-flex items-center gap-2.5", className)}
    >
      <WordmarkGlyph />
      <span className="font-display text-xl font-extrabold tracking-[-0.03em]">
        CampusDesk
      </span>
    </Link>
  );
};

export default Wordmark;
