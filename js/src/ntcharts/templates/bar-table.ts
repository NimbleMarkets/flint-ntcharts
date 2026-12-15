import { categoryMark } from "../marks.js";
import type { ChartTemplateDef } from "flint-chart/core";
import { categoryKey, categoryLabels, combine, combineOp } from "../bands.js";
import { colorsForCategories } from "../colormap.js";
import type { NtInstantiateContext } from "../assemble.js";
import type { NtSeries } from "../types.js";

const discrete = (t: string | undefined) => t === "nominal" || t === "ordinal";

export const ntBarTableDef: ChartTemplateDef = {
  chart: "Bar Table",
  template: { mark: "bar" },
  channels: ["y", "x", "color", "column", "row"],
  markCognitiveChannel: "length",
  declareLayoutMode: () => ({ axisFlags: { y: { banded: true } } }),
  instantiate: (_spec: any, rawCtx: any) => {
    const ctx = rawCtx as NtInstantiateContext;
    const { emit, channelSemantics: cs } = ctx;
    // Bar Table operates on full pre-overflow data so tail rows roll up cleanly into "Others".
    const sourceTable = ctx.fullTable?.length ? ctx.fullTable : ctx.table;

    if (!cs.x || !cs.y) {
      throw new Error(`A terminal Bar Table needs both category (y) and measure (x) channels.`);
    }
    if (cs.x.type !== "quantitative" && cs.y.type !== "quantitative") {
      throw new Error(
        `A terminal Bar Table needs one quantitative axis; got x = ${cs.x.field} (${cs.x.type}), y = ${cs.y.field} (${cs.y.type}).`,
      );
    }

    const catAxis = cs.x.type === "quantitative" && discrete(cs.y.type) ? "y" : cs.y.type === "quantitative" ? "x" : "y";
    const valAxis = catAxis === "y" ? "x" : "y";
    const catCS = cs[catAxis]!;
    const valCS = cs[valAxis]!;
    const valFormat = valAxis === "x" ? ctx.ntFormatX : ctx.ntFormatY;
    const op = combineOp(valCS, ctx.encodings?.[valAxis]?.aggregate);

    const byCat = new Map<string, Record<string, unknown>[]>();
    for (const row of sourceTable) {
      if (row[catCS.field] == null) continue;
      const k = categoryKey(row[catCS.field]);
      if (!byCat.has(k)) byCat.set(k, []);
      byCat.get(k)!.push(row);
    }

    let entries: { key: string; value: number; rows?: Record<string, unknown>[] }[] = [...byCat.entries()].map(([key, rows]) => {
      const nums = rows.map((r) => Number(r[valCS.field])).filter(Number.isFinite);
      const value = nums.length ? combine(nums, op) : 0;
      return { key, value, rows };
    });

    const asc = ctx.encodings?.[catAxis]?.sortOrder === "ascending";
    entries.sort((a, b) => (asc ? a.value - b.value : b.value - a.value));

    const heightCap = Math.max(2, Math.floor((emit.height + 1) / 2));
    const propMax = Number(ctx.chartProperties?.maxRows);
    const maxRows = Number.isFinite(propMax) && propMax >= 2 ? Math.min(Math.floor(propMax), heightCap) : Math.min(12, heightCap);

    const additive = op === "sum" || op === "count";
    const singleSign = entries.every((e) => e.value >= 0) || entries.every((e) => e.value <= 0);
    const rollup = ctx.chartProperties?.othersRollup !== false;

    const totalAll = entries.reduce((s, e) => s + e.value, 0);
    const showShare = (ctx.chartProperties?.showShare ?? ctx.chartProperties?.showPercent) !== false && additive && entries.every((e) => e.value >= 0) && totalAll > 0;

    if (entries.length > maxRows) {
      if (rollup && additive && singleSign && maxRows >= 2) {
        const head = entries.slice(0, maxRows - 1);
        const tail = entries.slice(maxRows - 1);
        const otherSum = tail.reduce((s, e) => s + e.value, 0);
        let othersLabel = "Others";
        while (head.some((e) => e.key === othersLabel)) {
          othersLabel += "…";
        }
        entries = [...head, { key: othersLabel, value: otherSum }];
      } else {
        const total = entries.length;
        const omitted = total - maxRows;
        entries = entries.slice(0, maxRows);
        ctx.warn({
          severity: "warning",
          code: "overflow",
          message: `${omitted} of ${total} values in '${catCS.field}' were omitted (showing top ${maxRows}).`,
          channel: catAxis,
          field: catCS.field,
        } as any);
      }
    }

    // Resolve only the visible rows. The synthetic tail has no source mark.
    const bars = entries.map(({ key, value, rows }) => ({
      key, value, row: rows?.[0],
      mark: rows && categoryMark(ctx.mark, rows, catCS.field, { [valCS.field]: value }),
    }));
    const keys = entries.map((e) => e.key);
    const baseLabels = categoryLabels(keys);
    const tickLabels = showShare
      ? entries.map((e, i) => {
          const pct = Math.round((e.value / totalAll) * 100);
          return `${baseLabels[i]} (${pct}%)`;
        })
      : baseLabels.some((d, i) => d !== keys[i])
        ? baseLabels
        : undefined;

    const colorCS = cs.color && discrete(cs.color.type) ? cs.color : undefined;
    let series: NtSeries[];
    let stacked = false;

    if (colorCS) {
      const groups: string[] = [];
      for (const e of bars) {
        const g = e.row ? String(e.row[colorCS.field] ?? "Others") : "Others";
        if (!groups.includes(g)) groups.push(g);
      }
      const palette = colorsForCategories(groups, colorCS, ctx.encodings?.color);
      series = groups.map((g, gi) => ({
        name: g,
        color: palette[gi % palette.length],
        values: bars.map((e) => {
          const grp = e.row ? String(e.row[colorCS.field] ?? "Others") : "Others";
          const match = grp === g;
          return {
            x: e.key,
            y: match ? e.value : 0,
            ...(match && e.mark ? { mark: e.mark } : {}),
          };
        }),
      }));
      stacked = series.length > 1;
    } else {
      series = [{
        name: valCS.field,
        values: bars.map((e) => ({
          x: e.key,
          y: e.value,
          ...(e.mark ? { mark: e.mark } : {}),
        })),
      }];
    }

    emit.type = "bar";
    emit.x_axis = {
      type: "category",
      labels: keys,
      title: catCS.field,
      ...(tickLabels ? { tick_labels: tickLabels } : {}),
    };
    emit.y_axis = {
      title: valCS.field,
      ...(entries.every((e) => e.value >= 0) ? { min: 0 } : {}),
      ...(valFormat ? { format: valFormat } : {}),
    };
    emit.data.series = series;
    emit.options = {
      ...emit.options,
      orientation: "horizontal",
      show_values: true,
      ...(stacked ? { stacked: true, show_legend: true } : {}),
    };
  },
};
