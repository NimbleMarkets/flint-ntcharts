import type { NtMark } from "./types.js";

// Canonical field order makes identities independent of object property order.
// Identical rows use an occurrence suffix; distinct rows retain identity after
// sorting/filtering/resizing. Aggregated input describes the resulting mark.
function canonical(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function markResolver(original: Record<string, unknown>[], converted: Record<string, unknown>[]): (row: Record<string, unknown>) => NtMark | undefined {
  const marks = new WeakMap<object, NtMark>();
  const counts = new Map<string, number>();
  converted.forEach((row, i) => {
    const fields = original[i];
    const key = canonical(fields);
    const occurrence = counts.get(key) ?? 0;
    counts.set(key, occurrence + 1);
    marks.set(row, { id: `row:${key}:${occurrence}`, fields: structuredClone(fields) });
  });
  return row => marks.get(row);
}
