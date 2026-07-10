"use client";

import { useRouter, useSearchParams, usePathname } from "next/navigation";

/** Financial-year selector for report pages. Sets `?fy=<label>` in the URL. */
export function FyFilter({
  periods,
  current,
}: {
  periods: string[];
  current: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const onChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("fy", e.target.value);
    router.push(`${pathname}?${params.toString()}`);
  };

  if (periods.length === 0) return null;

  return (
    <select
      value={current}
      onChange={onChange}
      className="flex h-10 items-center rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
      aria-label="Financial year"
    >
      {periods.map((p) => (
        <option key={p} value={p}>
          FY {p}
        </option>
      ))}
    </select>
  );
}
