"use client";

import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PaginationProps {
  total: number;
  pageSize: number;
}

export function Pagination({ total, pageSize }: PaginationProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const currentPage = Number(searchParams.get("page")) || 1;
  const totalPages = Math.ceil(total / pageSize) || 1;

  if (total <= pageSize) return null;

  const createPageUrl = (pageNumber: number) => {
    const params = new URLSearchParams(searchParams);
    params.set("page", pageNumber.toString());
    return `${pathname}?${params.toString()}`;
  };

  return (
    <div className="flex items-center justify-between px-2 py-4">
      <div className="text-sm text-muted-foreground">
        Showing <strong>{(currentPage - 1) * pageSize + 1}</strong> to{" "}
        <strong>{Math.min(currentPage * pageSize, total)}</strong> of{" "}
        <strong>{total}</strong> entries
      </div>
      <div className="flex items-center space-x-2">
        <Button
          variant="outline"
          size="icon"
          className="size-8"
          asChild
          disabled={currentPage === 1}
        >
          {currentPage === 1 ? (
            <span>
              <ChevronsLeft className="size-4" />
            </span>
          ) : (
            <Link href={createPageUrl(1)}>
              <ChevronsLeft className="size-4" />
            </Link>
          )}
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="size-8"
          asChild
          disabled={currentPage === 1}
        >
          {currentPage === 1 ? (
            <span>
              <ChevronLeft className="size-4" />
            </span>
          ) : (
            <Link href={createPageUrl(currentPage - 1)}>
              <ChevronLeft className="size-4" />
            </Link>
          )}
        </Button>
        <div className="flex w-[80px] items-center justify-center text-sm font-medium">
          Page {currentPage} of {totalPages}
        </div>
        <Button
          variant="outline"
          size="icon"
          className="size-8"
          asChild
          disabled={currentPage === totalPages}
        >
          {currentPage === totalPages ? (
            <span>
              <ChevronRight className="size-4" />
            </span>
          ) : (
            <Link href={createPageUrl(currentPage + 1)}>
              <ChevronRight className="size-4" />
            </Link>
          )}
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="size-8"
          asChild
          disabled={currentPage === totalPages}
        >
          {currentPage === totalPages ? (
            <span>
              <ChevronsRight className="size-4" />
            </span>
          ) : (
            <Link href={createPageUrl(totalPages)}>
              <ChevronsRight className="size-4" />
            </Link>
          )}
        </Button>
      </div>
    </div>
  );
}
