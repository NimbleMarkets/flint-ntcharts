import type { ChartTemplateDef } from "flint-chart/core";
import { finiteNumber } from "../numbers.js";
import { detectBandedAxisFromSemantics } from "flint-chart/core";
import { categoryKey, categoryLabels, categoryOrder, bandTicks } from "../bands.js";
import { centerSlots } from "../ticks.js";
import { Y_LABEL_ROOM } from "../category.js";
import { colorsForCategories } from "../colormap.js";
import type { NtInstantiateContext } from "../assemble.js";
import type { NtDataPoint, NtSeries } from "../types.js";

const discrete = (t: string | undefined) => t === "nominal" || t === "ordinal";

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 1) return sorted[0];
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function fiveNumberSummary(values: number[]): { low: number; q1: number; mid: number; q3: number; high: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const q1 = quantile(sorted, 0.25);
  const mid = quantile(sorted, 0.5);
  const q3 = quantile(sorted, 0.75);
  const iqr = q3 - q1;
  const fenceLo = q1 - 1.5 * iqr;
  const fenceHi = q3 + 1.5 * iqr;
  const low = sorted.find((v) => v >= fenceLo) ?? sorted[0];
  let high = sorted[sorted.length - 1];
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i] <= fenceHi) {
      high = sorted[i];
      break;
    }
  }
  return { low, q1, mid, q3, high };
}

export const ntBoxplotDef: ChartTemplateDef = {
  chart: "Boxplot",
  template: { mark: "boxplot" },
  channels: ["x", "y", "color", "opacity", "column", "row"],
  markCognitiveChannel: "position",
  declareLayoutMode: (cs, table) =>
    detectBandedAxisFromSemantics(cs, table, { preferAxis: "x" }) ?? { axisFlags: { x: { banded: true } } },
  instantiate: (_spec: any, rawCtx: any) => {
    const ctx = rawCtx as NtInstantiateContext;
    const { emit, channelSemantics: cs, table } = ctx;
    if (!cs.x && !cs.y) {
      throw new Error(`A terminal Boxplot needs at least one quantitative axis.`);
    }
    if (cs.x && cs.y && discrete(cs.x.type) && discrete(cs.y.type)) {
      throw new Error(
        `A terminal Boxplot needs a quantitative axis; got x = ${cs.x.field} (${cs.x.type}), y = ${cs.y.field} (${cs.y.type}).`,
      );
    }

    const singleX = Boolean(cs.x && !cs.y);
    const singleY = Boolean(cs.y && !cs.x);
    const horizontal = singleX || Boolean(cs.y && discrete(cs.y.type) && cs.x?.type === "quantitative");
    const valAxis = horizontal ? "x" : "y";
    const catAxis = horizontal ? "y" : "x";
    const valCS = cs[valAxis]!;
    const catCS = singleX || singleY ? undefined : cs[catAxis];
    const valFormat = valAxis === "x" ? ctx.ntFormatX : ctx.ntFormatY;

    const validRows = table.filter((r) => (!catCS || r[catCS.field] != null) && Number.isFinite(finiteNumber(r[valCS.field])));
    const ordered = catCS
      ? categoryOrder(validRows, catCS, ctx.encodings?.[catAxis], (rows) => {
          const nums = rows.map((r) => finiteNumber(r[valCS.field])).filter(Number.isFinite);
          return nums.length ? fiveNumberSummary(nums).mid : 0;
        })
      : [valCS.field];

    const cap = Math.max(1, horizontal ? emit.height - 2 : Math.floor((emit.width - Y_LABEL_ROOM) / 2));
    const keys = ordered.slice(0, cap);
    if (catCS && ordered.length > keys.length) {
      ctx.warn({
        severity: "warning",
        code: "overflow",
        message: `kept ${keys.length} of ${ordered.length} ${catCS.field} groups to fit ${horizontal ? emit.height : emit.width} cells`,
        channel: catAxis,
        field: catCS.field,
      } as any);
    }
    const keySet = new Set(keys);

    const colorCS = cs.color && discrete(cs.color.type) && cs.color.field !== catCS?.field ? cs.color : undefined;
    const groupOrder: string[] = [];
    const grouped = new Map<string, Map<string, number[]>>();

    if (colorCS?.ordinalSortOrder) {
      for (const v of colorCS.ordinalSortOrder) {
        const g = String(v);
        if (!grouped.has(g)) {
          groupOrder.push(g);
          grouped.set(g, new Map());
        }
      }
    }

    for (const row of validRows) {
      const cat = catCS ? categoryKey(row[catCS.field]) : valCS.field;
      if (!keySet.has(cat)) continue;
      const val = finiteNumber(row[valCS.field]);
      if (!Number.isFinite(val)) continue;
      const grp = colorCS ? String(row[colorCS.field] ?? valCS.field) : valCS.field;
      if (!grouped.has(grp)) {
        groupOrder.push(grp);
        grouped.set(grp, new Map());
      }
      const byCat = grouped.get(grp)!;
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat)!.push(val);
    }

    const palette = colorCS
      ? colorsForCategories(groupOrder, colorCS, ctx.encodings?.color)
      : cs.color && catCS && cs.color.field === catCS.field
        ? colorsForCategories(keys, cs.color, ctx.encodings?.color)
        : undefined;

    const series: NtSeries[] = [];
    if (!colorCS && palette && keys.length > 1) {
      // Category-colored boxplots: one series per category so each box keeps its own hue.
      keys.forEach((k, i) => {
        const vals = grouped.get(valCS.field)?.get(k);
        if (!vals?.length) return;
        const s = fiveNumberSummary(vals);
        series.push({
          name: k,
          color: palette[i % palette.length],
          values: [{
            x: k,
            low: s.low,
            y0: s.q1,
            mid: s.mid,
            y: s.q3,
            high: s.high,
            mark: { id: `box/${k}`, fields: { ...(catCS ? { [catCS.field]: k } : {}), median: s.mid, q1: s.q1, q3: s.q3 } },
          }],
        });
      });
    } else {
      groupOrder.forEach((grp, i) => {
        const byCat = grouped.get(grp);
        if (!byCat) return;
        const pts: NtDataPoint[] = [];
        for (const k of keys) {
          const vals = byCat.get(k);
          if (!vals?.length) continue;
          const s = fiveNumberSummary(vals);
          pts.push({
            x: k,
            low: s.low,
            y0: s.q1,
            mid: s.mid,
            y: s.q3,
            high: s.high,
            mark: {
              id: `box/${grp}/${k}`,
              fields: {
                ...(catCS ? { [catCS.field]: k } : {}),
                ...(colorCS ? { [colorCS.field]: grp } : {}),
                median: s.mid,
                q1: s.q1,
                q3: s.q3,
              },
            },
          });
        }
        if (pts.length > 0) {
          series.push({
            name: grp,
            values: pts,
            ...(palette ? { color: palette[i % palette.length] } : {}),
          });
        }
      });
    }

    if (series.length === 0) {
      series.push({ name: valCS.field, values: [] });
    }

    const display = categoryLabels(keys);
    emit.type = "bar";
    emit.x_axis = {
      type: "category",
      labels: keys,
      ...(catCS ? { title: catCS.field } : {}),
    };
    if (!horizontal && catCS) {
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
      ...(colorCS && series.length > 1 ? { show_legend: true } : {}),
    };
  },
};
