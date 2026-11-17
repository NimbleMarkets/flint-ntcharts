import { splitSeries } from "./series.js";
import type { NtInstantiateContext } from "./assemble.js";
import type { NtSeries } from "./types.js";

// Sort known categories first; stable sorting retains encounter order for
// categories outside the preferred sequence. Only present labels are retained.
export function orderCategoryLabels(labels: string[], order?: readonly unknown[]): string[] {
  if (!order?.length) return labels;
  const ranks = new Map(order.map((v, i) => [String(v), i]));
  return labels.sort((a, b) => (ranks.get(a) ?? Infinity) - (ranks.get(b) ?? Infinity));
}

// Match ECharts' category ordering: explicit lists take precedence, then
// sort-by-measure (summed across groups), then the semantic ordinal sequence.
export function orderBarCategories(labels: string[], ctx: NtInstantiateContext, channel: "x" | "y"): void {
  const encoding = ctx.encodings[channel];
  const sortBy = encoding?.sortBy;
  if (typeof sortBy === "string") {
    try {
      const values: unknown = JSON.parse(sortBy);
      if (Array.isArray(values) && values.length) {
        orderCategoryLabels(labels, encoding.sortOrder === "descending" ? [...values].reverse() : values);
        return;
      }
    } catch { /* Channel names and invalid JSON fall back as ECharts does. */ }
  }
  orderCategoryLabels(labels, ctx.channelSemantics[channel]?.ordinalSortOrder);
  if (typeof sortBy !== "string" || !["x", "y", "color", "size", "group"].includes(sortBy)) return;
  const categoryField = ctx.channelSemantics[channel]?.field ?? encoding?.field;
  const valueField = ctx.channelSemantics[sortBy]?.field ?? ctx.encodings[sortBy]?.field;
  if (!categoryField || !valueField) return;
  const totals = new Map<string, number>();
  for (const row of ctx.table) {
    const value = Number(row[valueField]);
    const category = String(row[categoryField]); // as the templates label it: null is "null"
    if (Number.isFinite(value)) totals.set(category, (totals.get(category) ?? 0) + value);
  }
  const direction = encoding.sortOrder === "ascending" ? 1 : -1;
  labels.sort((a, b) => direction * ((totals.get(a) ?? 0) - (totals.get(b) ?? 0)));
}

export function isCategorical(ctx: NtInstantiateContext): boolean {
  return ["nominal", "ordinal"].includes(ctx.channelSemantics.x?.type);
}

// Keep labels independently of measure validity: omitting a point must not
// shift later categories. Semantic ordering takes precedence over encounter order.
export function finishCategorical(ctx: NtInstantiateContext, series: NtSeries[], line: boolean): void {
  const field = ctx.channelSemantics.x.field;
  const labels = [...new Set(ctx.table.filter(r => r[field] != null).map(r => String(r[field])))];
  orderCategoryLabels(labels, ctx.channelSemantics.x.ordinalSortOrder);
  const ranks = new Map(labels.map((v, i) => [v, i]));
  let dropped = 0;
  for (const s of series) {
    const seen = new Set<string>();
    s.values = (s.values ?? []).filter(p => {
      if (p.x == null || !Number.isFinite(p.y)) { dropped++; return false; }
      const key = String(p.x);
      if (line && seen.has(key)) throw new Error(`categorical line series '${s.name}' has duplicate category '${key}'; pre-aggregate its values`);
      seen.add(key);
      return true;
    });
    if (line) s.values.sort((a, b) => ranks.get(String(a.x))! - ranks.get(String(b.x))!);
  }
  ctx.emit.x_axis = { type: "category", title: field, labels };
  ctx.emit.data.series = series;
  if (series.length > 1) ctx.emit.options = { ...ctx.emit.options, show_legend: true };
  if (dropped) ctx.warn({ severity: "warning", code: "invalid-category-point",
    message: `omitted ${dropped} point(s) with missing category or nonfinite measure` });
}

export function categoryPoint(ctx: NtInstantiateContext, row: Record<string, unknown>) {
  const x = row[ctx.channelSemantics.x.field];
  const y = row[ctx.channelSemantics.y.field];
  return { x: x == null ? undefined : String(x), y: y == null || y === "" ? NaN : Number(y) };
}

// Faceted inputs use distinct series in the terminal's single plot. Keeping
// them separate avoids silently connecting unrelated observations.
export function categorySeries(ctx: NtInstantiateContext): NtSeries[] {
  const facets = [ctx.channelSemantics.column, ctx.channelSemantics.row].filter(Boolean);
  const semantics = { ...ctx.channelSemantics, group: ctx.channelSemantics.group ?? ctx.channelSemantics.detail };
  const point = (row: Record<string, unknown>) => ({ ...categoryPoint(ctx, row),
    ...(ctx.chartType === "Scatter Plot" ? { mark: ctx.mark(row) } : {}),
    ...(ctx.channelSemantics.size ? { size: Number(row[ctx.channelSemantics.size.field]) } : {}) });
  if (!facets.length) return splitSeries(ctx.table, semantics, point);
  const buckets = new Map<string, Record<string, unknown>[]>();
  for (const row of ctx.table) {
    const key = JSON.stringify(facets.map(cs => row[cs.field]));
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(row);
  }
  ctx.warn({severity: "info", code: "facets-flattened",
    message: "terminal categorical chart draws facets as separate series on one plot"});
  return [...buckets].flatMap(([key, rows]) => splitSeries(rows, semantics, point)
    .map(s => ({ ...s, name: `${JSON.parse(key).map(String).join(" / ")}: ${s.name}` })));
}
