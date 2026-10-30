import * as React from "react";
import Link from "next/link";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";

type PageToken = number | "ellipsis";

// Always shows first/last page plus a window of 1 page on either side of
// the current page, collapsing any gap into a single ellipsis token.
function buildPageTokens(page: number, totalPages: number): PageToken[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  const tokens: PageToken[] = [1];
  const windowStart = Math.max(2, page - 1);
  const windowEnd = Math.min(totalPages - 1, page + 1);

  if (windowStart > 2) {
    tokens.push("ellipsis");
  }

  for (let candidate = windowStart; candidate <= windowEnd; candidate += 1) {
    tokens.push(candidate);
  }

  if (windowEnd < totalPages - 1) {
    tokens.push("ellipsis");
  }

  tokens.push(totalPages);

  return tokens;
}

function LinkPageButton({
  href,
  isActive,
  children,
  ariaLabel,
  className,
}: {
  href: string;
  isActive?: boolean;
  children: React.ReactNode;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <Link
      aria-current={isActive ? "page" : undefined}
      aria-label={ariaLabel}
      className={cn(
        buttonVariants({
          variant: isActive ? "outline" : "ghost",
          size: "icon",
        }),
        className,
      )}
      href={href}
    >
      {children}
    </Link>
  );
}

// Exactly one of onPageChange (client-side navigation) or getHref
// (server-rendered <Link> navigation) should be provided by the caller.
function AdminTablePagination({
  page,
  totalPages,
  totalCount,
  itemLabel,
  onPageChange,
  getHref,
  pageSize,
  pageSizeOptions,
  onPageSizeChange,
}: {
  page: number;
  totalPages: number;
  totalCount: number;
  itemLabel: string;
  onPageChange?: (page: number) => void;
  getHref?: (page: number) => string;
  pageSize?: number;
  pageSizeOptions?: number[];
  onPageSizeChange?: (pageSize: number) => void;
}) {
  const tokens = buildPageTokens(page, totalPages);

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <p>
          Page {page} of {totalPages} · {totalCount} total {itemLabel}
        </p>
        {pageSizeOptions && pageSize && onPageSizeChange ? (
          <label className="flex items-center gap-2">
            Rows per page
            <select
              aria-label="Rows per page"
              className="h-8 rounded-md border border-input bg-background px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              value={pageSize}
            >
              {pageSizeOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <Pagination className="mx-0 w-auto justify-end">
        <PaginationContent>
          <PaginationItem>
            {page > 1 ? (
              getHref ? (
                <LinkPageButton
                  ariaLabel="Go to previous page"
                  className="gap-1 px-2.5 sm:pl-2.5"
                  href={getHref(page - 1)}
                >
                  <ChevronLeftIcon />
                  <span className="hidden sm:block">Previous</span>
                </LinkPageButton>
              ) : (
                <PaginationPrevious onClick={() => onPageChange?.(page - 1)} />
              )
            ) : (
              <PaginationPrevious aria-disabled disabled />
            )}
          </PaginationItem>
          {tokens.map((token, index) =>
            token === "ellipsis" ? (
              <PaginationItem key={`ellipsis-${index}`}>
                <PaginationEllipsis />
              </PaginationItem>
            ) : (
              <PaginationItem key={token}>
                {token === page ? (
                  <PaginationLink aria-label={`Page ${token}`} isActive>
                    {token}
                  </PaginationLink>
                ) : getHref ? (
                  <LinkPageButton
                    ariaLabel={`Go to page ${token}`}
                    href={getHref(token)}
                  >
                    {token}
                  </LinkPageButton>
                ) : (
                  <PaginationLink
                    aria-label={`Go to page ${token}`}
                    onClick={() => onPageChange?.(token)}
                  >
                    {token}
                  </PaginationLink>
                )}
              </PaginationItem>
            ),
          )}
          <PaginationItem>
            {page < totalPages ? (
              getHref ? (
                <LinkPageButton
                  ariaLabel="Go to next page"
                  className="gap-1 px-2.5 sm:pr-2.5"
                  href={getHref(page + 1)}
                >
                  <span className="hidden sm:block">Next</span>
                  <ChevronRightIcon />
                </LinkPageButton>
              ) : (
                <PaginationNext onClick={() => onPageChange?.(page + 1)} />
              )
            ) : (
              <PaginationNext aria-disabled disabled />
            )}
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  );
}

export { AdminTablePagination };
