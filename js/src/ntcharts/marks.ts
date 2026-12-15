import type { NtMark } from "./types.js";

type Row = Record<string, unknown>;

// Canonical field order makes identities independent of object property order.
function canonical(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical((value as Row)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

// cyrb53: a 53-bit string hash. IDs carry the digest, not the row, so a wide
// row does not travel twice in every mark (once as `fields`, once as its ID).
function digest(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function pick(row: Row, keys: readonly string[]): Row {
  const out: Row = {};
  for (const k of keys) if (k in row) out[k] = row[k];
  return out;
}

// markResolver maps a converted row to its mark: the source row's fields and
// an ID that survives sorting, filtering and resizing. `original[i]` is the
// source of `converted[i]`.
//
// The ID is a digest of the row's identity: all of its fields, or only
// `idKeys` when given. Aggregated rows pass their grouping fields, so a bar
// keeps its ID when the values it sums change. Rows with the same identity
// are told apart by an occurrence suffix.
//
// Nothing is computed until a template asks for a mark, so chart types
// without marks pay nothing; fields are cloned only for the rows drawn.
export function markResolver(original: Row[], converted: Row[], idKeys?: readonly string[]): (row: Row) => NtMark | undefined {
  let sources: WeakMap<object, { id: string; fields: Row }> | undefined;
  const marks = new WeakMap<object, NtMark>();
  const index = () => {
    const out = new WeakMap<object, { id: string; fields: Row }>();
    const counts = new Map<string, number>();
    const used = new Set<string>();
    converted.forEach((row, i) => {
      const fields = original[i];
      const key = canonical(idKeys ? pick(fields, idKeys) : fields);
      const occurrence = counts.get(key) ?? 0;
      counts.set(key, occurrence + 1);
      let id = `row:${digest(key)}:${occurrence}`;
      while (used.has(id)) id += "~"; // distinct rows whose digests collide
      used.add(id);
      out.set(row, { id, fields });
    });
    return out;
  };
  return row => {
    let mark = marks.get(row);
    if (mark) return mark;
    const source = (sources ??= index()).get(row);
    if (!source) return undefined;
    mark = { id: source.id, fields: structuredClone(source.fields) };
    marks.set(row, mark);
    return mark;
  };
}

// groupMark builds a stable mark for a bar combined across multiple rows:
// identified by its grouping fields, carrying only the combined fields.
export function groupMark(fields: Row, groupKeys: readonly string[]): NtMark {
  const key = canonical(pick(fields, groupKeys));
  return { id: `row:${digest(key)}:0`, fields: structuredClone(fields) };
}

// A combined bar represents the category and its measures, not any one input row.
export function categoryMark(
  resolve: (row: Row) => NtMark | undefined, rows: Row[], category: string, measures: Row,
): NtMark | undefined {
  if (!rows.length) return undefined;
  const first = resolve(rows[0]);
  if (rows.length === 1) return first;
  return groupMark({ [category]: first?.fields[category] ?? rows[0][category], ...measures }, [category]);
}
