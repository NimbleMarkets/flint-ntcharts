import { categoryMark } from "../marks.js";
import { finiteNumber } from "../numbers.js";
import type { ChartTemplateDef } from "flint-chart/core";
import { detectBandedAxisFromSemantics } from "flint-chart/core";
import { categoryKey, categoryLabels, categoryOrder, combine, combineOp, bandTicks } from "../bands.js";
import { centerSlots } from "../ticks.js";
import { Y_LABEL_ROOM } from "../category.js";
import { colorsForCategories } from "../colormap.js";
import type { NtInstantiateContext } from "../assemble.js";
import type { NtDataPoint, NtSeries } from "../types.js";

const discrete = (t: string | undefined) => t === "nominal" || t === "ordinal";
const TOTAL_PATTERN = /^(total|grand\s*total|net|balance|ending|closing)$/i;
const START_PATTERN = /^(absolute|start|starting|opening|initial|begin|beginning)$/i;

function isWaterfallStepTag(v: unknown): boolean {
  const tag = String(v ?? "").trim();
  return START_PATTERN.test(tag) || TOTAL_PATTERN.test(tag) || /^(delta|end|subtotal)$/i.test(tag);
}

function detectImplicitWaterfallTypeField(
  enc: Record<string, any> | undefined,
  rows: Record<string, unknown>[] | undefined,
): string | undefined {
  if (!rows?.length) return undefined;
  const explicitType = typeof enc?.type === "string" ? enc.type : enc?.type?.field;
  if (explicitType) return explicitType;
  const colorField = typeof enc?.color === "string" ? enc.color : enc?.color?.field;
  if (colorField && rows.some((r) => isWaterfallStepTag(r[colorField]))) return undefined;
  return ["type", "Type"].find((field) => rows.some((r) => isWaterfallStepTag(r[field])));
}

function waterfallLastReconciles(values: number[]): boolean {
  if (values.length < 2) return false;
  let cumPrev = 0;
  for (let i = 0; i < values.length - 1; i++) {
    if (!Number.isFinite(values[i])) return false;
    cumPrev += values[i];
  }
  const last = values[values.length - 1];
  if (!Number.isFinite(last)) return false;
  const tol = Math.max(1e-6, 0.005 * Math.abs(cumPrev));
  return Math.abs(last - cumPrev) <= tol;
}

export const ntWaterfallChartDef: ChartTemplateDef = {
  chart: "Waterfall Chart",
  template: { mark: "bar" },
  channels: ["x", "y", "color", "column", "row"],
  markCognitiveChannel: "length",
  normalizeEncodings: (enc: any, rows?: Record<string, unknown>[]) => {
    if (typeof enc?.type === "string") {
      return { ...enc, type: { field: enc.type, type: "nominal" } };
    }
    if (!enc?.type) {
      const implicit = detectImplicitWaterfallTypeField(enc, rows);
      if (implicit) {
        return { ...enc, type: { field: implicit, type: "nominal" } };
      }
    }
    return enc;
  },
  declareLayoutMode: (cs, table) =>
    detectBandedAxisFromSemantics(cs, table, { preferAxis: "x" }) ?? { axisFlags: { x: { banded: true } } },
  instantiate: (_spec: any, rawCtx: any) => {
    const ctx = rawCtx as NtInstantiateContext;
    const { emit, channelSemantics: cs, table } = ctx;
    if (!cs.x || !cs.y) {
      throw new Error(`A terminal Waterfall Chart needs both x and y.`);
    }
    if (cs.x.type !== "quantitative" && cs.y.type !== "quantitative") {
      throw new Error(
        `A terminal Waterfall Chart needs one quantitative axis; got x = ${cs.x.field} (${cs.x.type}), y = ${cs.y.field} (${cs.y.type}).`,
      );
    }
    const catAxis = cs.y.type === "quantitative" ? "x" : "y";
    const valAxis = catAxis === "x" ? "y" : "x";
    const horizontal = catAxis === "y";
    const catCS = cs[catAxis]!;
    const valCS = cs[valAxis]!;
    const valFormat = valAxis === "x" ? ctx.ntFormatX : ctx.ntFormatY;

    if (cs.column || cs.row) {
      ctx.warn({
        severity: "info",
        code: "facets-merged",
        message: "terminal Waterfall Chart combines faceted rows onto one sequence",
      } as any);
    }

    const op = combineOp(valCS, ctx.encodings?.[valAxis]?.aggregate);
    const colorCS = cs.color && discrete(cs.color.type) ? cs.color : undefined;
    // Flint binds step types through color. Also accept a dedicated type field.
    const typeField = ctx.encodings.type?.field ??
      [colorCS?.field, "type", "Type"].find((field) => field && table.some((row) => isWaterfallStepTag(row[field])));
    const stepTagOf = (rows: Record<string, unknown>[]) => {
      if (!typeField) return "";
      const row = rows.find((r) => r[typeField] != null && String(r[typeField]).trim() !== "");
      return row ? String(row[typeField]).trim().toLowerCase() : "";
    };
    const groupByColor = colorCS && typeField !== colorCS.field;
    const explicitTotals = ctx.chartProperties?.totals;

    const allOrdered = categoryOrder(table, catCS, ctx.encodings?.[catAxis], (rows) => {
      const nums = rows.map((r) => finiteNumber(r[valCS.field])).filter(Number.isFinite);
      return nums.length ? combine(nums, op) : 0;
    });
    const allRowsByCat = new Map<string, Record<string, unknown>[]>();
    for (const k of allOrdered) allRowsByCat.set(k, []);
    for (const r of table) {
      if (r[catCS.field] === undefined) continue;
      const k = categoryKey(r[catCS.field]);
      if (allRowsByCat.has(k)) allRowsByCat.get(k)!.push(r);
    }

    const ordered: string[] = [];
    const valByCat = new Map<string, number>();
    let skippedMissing = 0;
    for (let idx = 0; idx < allOrdered.length; idx++) {
      const k = allOrdered[idx];
      const rows = allRowsByCat.get(k) ?? [];
      const nums = rows.map((r) => finiteNumber(r[valCS.field])).filter(Number.isFinite);
      const v = nums.length ? combine(nums, op) : NaN;
      const tag = stepTagOf(rows);
      const explicitRestate =
        tag === "end" || tag === "subtotal" || (TOTAL_PATTERN.test(tag) && (!Number.isFinite(v) || v === 0));
      const untypedLastRestate =
        !typeField &&
        idx === allOrdered.length - 1 &&
        idx > 0 &&
        (explicitTotals === "last" || explicitTotals === "both");
      if (!Number.isFinite(v) && !explicitRestate && !untypedLastRestate) {
        skippedMissing++;
        continue;
      }
      ordered.push(k);
      valByCat.set(k, v);
    }

    if (skippedMissing > 0) {
      ctx.warn({
        severity: "warning",
        code: "missing-waterfall-value",
        message: `skipped ${skippedMissing} waterfall step(s) with missing '${valCS.field}' values`,
        channel: valAxis,
        field: valCS.field,
      } as any);
    }
    if (!ordered.some((k) => Number.isFinite(valByCat.get(k)!))) {
      throw new Error(`A terminal Waterfall Chart needs at least one finite '${valCS.field}' measurement.`);
    }

    const cap = Math.max(1, horizontal ? emit.height - 2 : Math.floor((emit.width - Y_LABEL_ROOM) / 2));
    const keys = ordered.slice(0, cap);
    if (ordered.length > keys.length) {
      ctx.warn({
        severity: "warning",
        code: "overflow",
        message: `kept ${keys.length} of ${ordered.length} ${catCS.field} steps to fit ${horizontal ? emit.height : emit.width} cells`,
        channel: catAxis,
        field: catCS.field,
      } as any);
    }

    const allRawValues = ordered.map((k) => valByCat.get(k)!);
    const rawValues = keys.map((k) => valByCat.get(k)!);
    const totalsMode: "none" | "first" | "last" | "both" =
      explicitTotals === "none" || explicitTotals === "first" || explicitTotals === "last" || explicitTotals === "both"
        ? explicitTotals
        : waterfallLastReconciles(allRawValues)
          ? "both"
          : "first";

    let running = 0;
    const steps: {
      key: string;
      y0: number;
      y: number;
      group: string;
      mark?: NtDataPoint["mark"];
    }[] = [];

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = rawValues[i];
      const rows = allRowsByCat.get(k) ?? [];
      const tag = stepTagOf(rows);
      const first = !typeField && i === 0 && (totalsMode === "first" || totalsMode === "both");
      const last = !typeField && i === ordered.length - 1 && i > 0 && (totalsMode === "last" || totalsMode === "both");
      const restate =
        last || tag === "end" || tag === "subtotal" || (TOTAL_PATTERN.test(tag) && (!Number.isFinite(v) || v === 0));

      let y0: number;
      let y: number;
      let kind: "Total" | "Increase" | "Decrease";
      if (first || restate || TOTAL_PATTERN.test(tag) || START_PATTERN.test(tag)) {
        y0 = 0;
        y = restate ? running : v;
        running = y;
        kind = "Total";
      } else {
        y0 = running;
        y = running + v;
        running = y;
        kind = v >= 0 ? "Increase" : "Decrease";
      }
      steps.push({
        key: k,
        y0,
        y,
        group: groupByColor ? String(rows[0]?.[colorCS.field] ?? kind) : kind,
        mark: categoryMark(ctx.mark, rows, catCS.field, { [valCS.field]: restate ? y : v }),
      });
    }

    const defaultColors: Record<string, string> = {
      Total: "#4e79a7",
      Increase: "#2a9d8f",
      Decrease: "#e76f51",
    };

    const groupOrder: string[] = [];
    const buckets = new Map<string, NtDataPoint[]>();
    for (const st of steps) {
      if (!buckets.has(st.group)) {
        groupOrder.push(st.group);
        buckets.set(st.group, []);
      }
      buckets.get(st.group)!.push({
        x: st.key,
        y0: st.y0,
        y: st.y,
        ...(st.mark ? { mark: st.mark } : {}),
      });
    }

    const palette = colorCS && (groupByColor || ctx.encodings.color?.scheme)
      ? colorsForCategories(groupOrder, colorCS, ctx.encodings?.color)
      : groupOrder.map((g) => defaultColors[g] ?? "#4e79a7");

    const series: NtSeries[] = groupOrder.map((name, i) => ({
      name,
      values: buckets.get(name) ?? [],
      color: palette[i % palette.length],
    }));

    const display = categoryLabels(keys);
    emit.type = "bar";
    emit.x_axis = { type: "category", labels: keys, title: catCS.field };
    if (!horizontal) {
      const ticks = bandTicks(ctx, keys, display, catCS.type === "ordinal" || !!catCS.ordinalSortOrder?.length, centerSlots(keys.length, Math.max(1, emit.width - Y_LABEL_ROOM)), catCS.field, catAxis);
      if (ticks) emit.x_axis.tick_labels = ticks;
      else if (display.some((d, i) => d !== keys[i])) emit.x_axis.tick_labels = display;
    } else if (display.some((d, i) => d !== keys[i])) {
      emit.x_axis.tick_labels = display;
    }
    emit.y_axis = {
      title: valCS.field,
      ...(valFormat ? { format: valFormat } : {}),
    };
    emit.data.series = series;
    emit.options = {
      ...emit.options,
      ...(horizontal ? { orientation: "horizontal" } : {}),
      ...(ctx.chartProperties?.valueLabels !== false && keys.length <= 12 ? { show_values: true } : {}),
      ...(series.length > 1 ? { show_legend: true } : {}),
    };
  },
};
