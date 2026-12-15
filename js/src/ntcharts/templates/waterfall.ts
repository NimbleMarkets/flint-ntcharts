import type { ChartTemplateDef } from "flint-chart/core";
import { detectBandedAxisFromSemantics } from "flint-chart/core";
import { categoryKey, categoryLabels, categoryOrder, combine, combineOp, bandTicks } from "../bands.js";
import { centerSlots } from "../ticks.js";
import { Y_LABEL_ROOM } from "../category.js";
import { colorsForCategories } from "../colormap.js";
import type { NtInstantiateContext } from "../assemble.js";
import type { NtDataPoint, NtSeries } from "../types.js";

const discrete = (t: string | undefined) => t === "nominal" || t === "ordinal";
const TOTAL_PATTERN = /^(total|subtotal|grand\s*total|net|balance|ending|closing)$/i;
const START_PATTERN = /^(start|starting|opening|initial|begin|beginning)$/i;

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
    const ordered = categoryOrder(table, catCS, ctx.encodings?.[catAxis], (rows) =>
      combine(rows.map((r) => Number(r[valCS.field])).filter(Number.isFinite), op),
    );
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

    const rowsByCat = new Map<string, Record<string, unknown>[]>();
    for (const k of keys) rowsByCat.set(k, []);
    for (const r of table) {
      const k = categoryKey(r[catCS.field]);
      if (rowsByCat.has(k)) rowsByCat.get(k)!.push(r);
    }

    const colorCS = cs.color && discrete(cs.color.type) ? cs.color : undefined;
    const rawValues = keys.map((k) => {
      const nums = (rowsByCat.get(k) ?? []).map((r) => Number(r[valCS.field])).filter(Number.isFinite);
      return nums.length ? combine(nums, op) : 0;
    });

    const explicitTotals = ctx.chartProperties?.totals;
    const totalsMode: "none" | "first" | "last" | "both" =
      explicitTotals === "none" || explicitTotals === "first" || explicitTotals === "last" || explicitTotals === "both"
        ? explicitTotals
        : waterfallLastReconciles(rawValues)
          ? "both"
          : "first";

    let running = 0;
    const steps: {
      key: string;
      y0: number;
      y: number;
      kind: "Total" | "Increase" | "Decrease";
      group: string;
      row?: Record<string, unknown>;
    }[] = [];

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = rawValues[i];
      const rep = (rowsByCat.get(k) ?? [])[0];
      const colorTag = colorCS && rep ? String(rep[colorCS.field] ?? "") : "";
      const namedTotal = TOTAL_PATTERN.test(colorTag) || START_PATTERN.test(colorTag);
      const isFirstTotal = i === 0 && (totalsMode === "first" || totalsMode === "both");
      const isLastTotal = i === keys.length - 1 && keys.length > 1 && (totalsMode === "last" || totalsMode === "both");

      let y0: number;
      let y: number;
      let kind: "Total" | "Increase" | "Decrease";
      if (namedTotal || isFirstTotal || isLastTotal) {
        y0 = 0;
        if (i > 0 && TOTAL_PATTERN.test(colorTag) && v === 0) {
          y = running;
        } else {
          y = v;
        }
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
        kind,
        group: colorCS && colorTag ? colorTag : kind,
        row: rep,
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
        ...(st.row ? { mark: ctx.mark(st.row) } : {}),
      });
    }

    const palette = colorCS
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
