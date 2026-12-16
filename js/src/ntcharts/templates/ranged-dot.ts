import { groupMark } from "../marks.js";
import { finiteNumber } from "../numbers.js";
import type { ChartTemplateDef } from "flint-chart/core";
import { detectBandedAxisFromSemantics } from "flint-chart/core";
import { categoryKey, categoryLabels, categoryOrder, bandTicks } from "../bands.js";
import { centerSlots } from "../ticks.js";
import { Y_LABEL_ROOM } from "../category.js";
import { colorsForCategories } from "../colormap.js";
import type { NtInstantiateContext } from "../assemble.js";
import type { NtDataPoint, NtSeries } from "../types.js";

const discrete = (t: string | undefined) => t === "nominal" || t === "ordinal";

export const ntRangedDotPlotDef: ChartTemplateDef = {
  chart: "Ranged Dot Plot",
  template: { mark: "line" },
  channels: ["x", "y", "color"],
  markCognitiveChannel: "position",
  declareLayoutMode: (cs, table) => detectBandedAxisFromSemantics(cs, table, { preferAxis: "y" }) ?? { axisFlags: { y: { banded: true } } },
  instantiate: (_spec: any, rawCtx: any) => {
    const ctx = rawCtx as NtInstantiateContext;
    const { emit, channelSemantics: cs, table } = ctx;
    if (!cs.x || !cs.y) {
      throw new Error(`A terminal Ranged Dot Plot needs both x and y.`);
    }
    if (discrete(cs.x.type) && discrete(cs.y.type)) {
      throw new Error(`A terminal Ranged Dot Plot needs a measured axis; got x = ${cs.x.field} (${cs.x.type}), y = ${cs.y.field} (${cs.y.type}).`);
    }

    const catAxis = discrete(cs.y.type) && !discrete(cs.x.type) ? "y" : "x";
    const valAxis = catAxis === "y" ? "x" : "y";
    const horizontal = catAxis === "y";
    const catCS = cs[catAxis]!;
    const valCS = cs[valAxis]!;
    const valFormat = valAxis === "x" ? ctx.ntFormatX : ctx.ntFormatY;

    const validRows = table.filter((r) => r[catCS.field] != null && Number.isFinite(finiteNumber(r[valCS.field])));
    const ordered = categoryOrder(validRows, catCS, ctx.encodings?.[catAxis], (rows) => {
      const nums = rows.map((r) => finiteNumber(r[valCS.field])).filter(Number.isFinite);
      return nums.length ? Math.max(...nums) : 0;
    });
    const cap = Math.max(1, horizontal ? emit.height - 2 : Math.floor((emit.width - Y_LABEL_ROOM) / 2));
    const keys = ordered.slice(0, cap);
    if (ordered.length > keys.length) {
      ctx.warn({
        severity: "warning",
        code: "overflow",
        message: `kept ${keys.length} of ${ordered.length} ${catCS.field} categories to fit ${horizontal ? emit.height : emit.width} cells`,
        channel: catAxis,
        field: catCS.field,
      } as any);
    }

    const byCat = new Map<string, Record<string, unknown>[]>();
    for (const k of keys) byCat.set(k, []);
    for (const row of validRows) {
      const k = categoryKey(row[catCS.field]);
      if (byCat.has(k)) byCat.get(k)!.push(row);
    }

    const distinctColors = cs.color ? new Set(table.map((r) => r[cs.color!.field]).filter((v) => v != null).map(String)).size : 0;
    const colorCS = cs.color && (discrete(cs.color.type) || (distinctColors >= 2 && distinctColors <= 8)) ? cs.color : undefined;
    const colorOrder: string[] = [];
    if (colorCS) {
      for (const v of colorCS.ordinalSortOrder ?? []) {
        const s = String(v);
        if (!colorOrder.includes(s)) colorOrder.push(s);
      }
      for (const row of table) {
        if (row[colorCS.field] == null) continue;
        const s = String(row[colorCS.field]);
        if (!colorOrder.includes(s)) colorOrder.push(s);
      }
    }

    const values: NtDataPoint[] = [];
    for (const k of keys) {
      const rows = byCat.get(k) ?? [];
      if (!rows.length) continue;
      if (colorCS && colorOrder.length >= 2) {
        const startGroup = colorOrder[0];
        const endGroup = colorOrder[colorOrder.length - 1];
        const first = rows.find((r) => String(r[colorCS.field]) === startGroup);
        const last = rows.find((r) => String(r[colorCS.field]) === endGroup);
        if (first && last) {
          const y0 = finiteNumber(first[valCS.field]);
          const y = finiteNumber(last[valCS.field]);
          const catVal = first[catCS.field] ?? k;
          const mark = groupMark(
            {
              [catCS.field]: catVal,
              [startGroup]: y0,
              [endGroup]: y,
            },
            [catCS.field],
          );
          values.push({
            x: k,
            y0,
            y,
            start_symbol: "○",
            end_symbol: "•",
            mark,
          });
          continue;
        }
        if (first || last) {
          const sole = (first ?? last)!;
          const sym = first ? "○" : "•";
          const grp = first ? startGroup : endGroup;
          const v = finiteNumber(sole[valCS.field]);
          const catVal = sole[catCS.field] ?? k;
          const mark = groupMark(
            {
              [catCS.field]: catVal,
              [grp]: v,
            },
            [catCS.field],
          );
          values.push({
            x: k,
            y0: v,
            y: v,
            start_symbol: sym,
            end_symbol: sym,
            mark,
          });
          continue;
        }
      }

      if (rows.length === 1) {
        const v = finiteNumber(rows[0][valCS.field]);
        const mark = ctx.mark(rows[0]);
        values.push({
          x: k,
          y0: v,
          y: v,
          start_symbol: "•",
          end_symbol: "•",
          ...(mark ? { mark } : {}),
        });
        continue;
      }

      const startRow = rows.reduce((a, b) => (finiteNumber(a[valCS.field]) <= finiteNumber(b[valCS.field]) ? a : b));
      const endRow = rows.reduce((a, b) => (finiteNumber(a[valCS.field]) >= finiteNumber(b[valCS.field]) ? a : b));
      const y0 = finiteNumber(startRow[valCS.field]);
      const y = finiteNumber(endRow[valCS.field]);
      const catVal = startRow[catCS.field] ?? k;
      const mark = groupMark({ [catCS.field]: catVal, min: Math.min(y0, y), max: Math.max(y0, y) }, [catCS.field]);
      values.push({
        x: k,
        y0,
        y,
        start_symbol: "○",
        end_symbol: "•",
        mark,
      });
    }

    const palette = colorCS ? colorsForCategories(colorOrder, colorCS, ctx.encodings?.color) : undefined;
    const seriesName = colorCS && colorOrder.length >= 2
      ? `${colorOrder[0]} → ${colorOrder[colorOrder.length - 1]}`
      : valCS.field;
    const series: NtSeries[] = [{
      name: seriesName,
      values,
      ...(palette?.length ? { color: palette[palette.length - 1] } : {}),
    }];

    const display = categoryLabels(keys);
    emit.type = "bar";
    emit.x_axis = {
      type: "category",
      labels: keys,
      title: catCS.field,
    };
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
      ...(colorCS && colorOrder.length >= 2 ? { show_legend: true } : {}),
    };
  },
};
