/**
 * The global date filter's `?from`/`?to` contract, parsed identically everywhere.
 *
 * Two rules that exist because getting them wrong produces silently wrong reports:
 *
 *  1. **Each bound defaults independently.** `from` with no `to` means "from X until
 *     now" — NOT "today". (The original dashboard code did
 *     `if (!start || !end) { start = end = today }`, so a one-sided range silently
 *     collapsed to today.)
 *  2. **Bounds are UTC and day-inclusive.** Ingest stores `Voucher.date` as UTC
 *     midnight of the Tally date (`new Date("YYYY-MM-DD")`), so `from` is that day's
 *     00:00:00.000Z and `to` is that day's 23:59:59.999Z. A voucher dated exactly on
 *     either bound is therefore included, and no voucher can drift across a period
 *     boundary via a timezone shift.
 */

export interface DateRange {
  /** Inclusive start (UTC midnight), or undefined for "since the beginning". */
  from?: Date;
  /** Inclusive end (UTC end-of-day), or undefined for "until now". */
  to?: Date;
  /** Raw `YYYY-MM-DD` strings, for labels and round-tripping into links. */
  fromStr?: string;
  toStr?: string;
  /** True when the user applied any filter at all. */
  filtered: boolean;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function startOfDayUtc(s: string): Date | undefined {
  if (!ISO_DATE.test(s)) return undefined;
  const d = new Date(`${s}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function endOfDayUtc(s: string): Date | undefined {
  if (!ISO_DATE.test(s)) return undefined;
  const d = new Date(`${s}T23:59:59.999Z`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** Parse `?from`/`?to` search params into a range. Invalid dates are ignored. */
export function parseDateRange(sp?: {
  from?: string;
  to?: string;
}): DateRange {
  const fromStr = sp?.from?.trim() || undefined;
  const toStr = sp?.to?.trim() || undefined;
  const from = fromStr ? startOfDayUtc(fromStr) : undefined;
  const to = toStr ? endOfDayUtc(toStr) : undefined;
  return {
    from,
    to,
    fromStr: from ? fromStr : undefined,
    toStr: to ? toStr : undefined,
    filtered: !!(from || to),
  };
}

/** Human label for the active range, e.g. "1 Apr 2025 → now". */
export function describeRange(r: DateRange): string {
  if (r.fromStr && r.toStr) return `${r.fromStr} → ${r.toStr}`;
  if (r.fromStr) return `${r.fromStr} → now`;
  if (r.toStr) return `up to ${r.toStr}`;
  return "all time";
}

/** Append the active range to a URL so navigation preserves the filter. */
export function withRange(href: string, r: DateRange): string {
  if (!r.filtered) return href;
  const qs = new URLSearchParams();
  if (r.fromStr) qs.set("from", r.fromStr);
  if (r.toStr) qs.set("to", r.toStr);
  return `${href}${href.includes("?") ? "&" : "?"}${qs.toString()}`;
}
