/**
 * Parse a data cell as a finite number, returning NaN for missing values
 * (null, undefined, empty or whitespace-only strings), booleans, objects,
 * and non-finite numbers instead of coercing them to 0 or 1 as Number(...) does.
 */
export function finiteNumber(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  if (typeof v === "string") {
    const s = v.trim();
    if (s === "") return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}
