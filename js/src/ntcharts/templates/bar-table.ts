import { categoryMark, groupMark } from "../marks.js";
import { finiteNumber } from "../numbers.js";
import type { ChartTemplateDef } from "flint-chart/core";
import { resolveDisplayAggregate } from "flint-chart/core";
import { categoryKey, categoryLabels, combine, combineOp } from "../bands.js";
import { colorsForCategories } from "../colormap.js";
import type { NtInstantiateContext } from "../assemble.js";
import type { NtMark, NtSeries } from "../types.js";

const discrete = (t: string | undefined) => t === "nominal" || t === "ordinal";

interface GroupSegment {
  value: number;
  rows?: Record<string, unknown>[];
}

interface TableEntry {
  key: string;
  value: number;
  rows?: Record<string, unknown>[];
  groups: Map<string, GroupSegment>;
  synthetic?: boolean;
}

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
    const rawAgg = ctx.encodings?.[valAxis]?.aggregate;
    const op = combineOp(valCS, rawAgg);
    const nonStackable =
      resolveDisplayAggregate(valCS, rawAgg) === "average" ||
      (rawAgg !== undefined && rawAgg !== "sum" && rawAgg !== "count");
    const canSumCategories = (op === "sum" || op === "count") && !nonStackable;
    const colorCS = cs.color && discrete(cs.color.type) ? cs.color : undefined;

    const byCat = new Map<string, Record<string, unknown>[]>();
    for (const row of sourceTable) {
      if (row[catCS.field] == null) continue;
      if (!Number.isFinite(finiteNumber(row[valCS.field]))) continue;
      const k = categoryKey(row[catCS.field]);
      if (!byCat.has(k)) byCat.set(k, []);
      byCat.get(k)!.push(row);
    }

    let entries: TableEntry[] = [...byCat.entries()].map(([key, rows]) => {
      const groups = new Map<string, GroupSegment>();
      if (colorCS) {
        const byGroup = new Map<string, Record<string, unknown>[]>();
        for (const r of rows) {
          const g = String(r[colorCS.field] ?? "Others");
          if (!byGroup.has(g)) byGroup.set(g, []);
          byGroup.get(g)!.push(r);
        }
        if (nonStackable && byGroup.size > 1) {
          throw new Error(
            `A terminal Bar Table cannot combine multiple '${colorCS.field}' groups within '${key}' for non-additive measure '${valCS.field}' (${op}).`,
          );
        }
        let total = 0;
        for (const [g, gRows] of byGroup.entries()) {
          const nums = gRows.map((r) => finiteNumber(r[valCS.field])).filter(Number.isFinite);
          const v = nums.length ? combine(nums, op) : 0;
          groups.set(g, { value: v, rows: gRows });
          total += v;
        }
        return { key, value: total, rows, groups };
      }
      const nums = rows.map((r) => finiteNumber(r[valCS.field])).filter(Number.isFinite);
      const value = nums.length ? combine(nums, op) : 0;
      return { key, value, rows, groups };
    });

    const asc = ctx.encodings?.[catAxis]?.sortOrder === "ascending";
    entries.sort((a, b) => (asc ? a.value - b.value : b.value - a.value));

    const heightCap = Math.max(2, Math.floor((emit.height + 1) / 2));
    const propMax = Number(ctx.chartProperties?.maxRows);
    const maxRows = Number.isFinite(propMax) && propMax >= 2 ? Math.min(Math.floor(propMax), heightCap) : Math.min(12, heightCap);

    const singleSign = entries.every((e) => e.value >= 0) || entries.every((e) => e.value <= 0);
    const rollup = ctx.chartProperties?.othersRollup !== false;

    const totalAll = entries.reduce((s, e) => s + e.value, 0);
    const showShare =
      (ctx.chartProperties?.showShare ?? ctx.chartProperties?.showPercent) !== false &&
      canSumCategories &&
      entries.every((e) => e.value >= 0) &&
      totalAll > 0;

    if (entries.length > maxRows) {
      if (rollup && canSumCategories && singleSign && maxRows >= 2) {
        const head = entries.slice(0, maxRows - 1);
        const tail = entries.slice(maxRows - 1);
        const otherSum = tail.reduce((s, e) => s + e.value, 0);
        let othersLabel = "Others";
        while (head.some((e) => e.key === othersLabel)) {
          othersLabel += "…";
        }
        const otherGroups = new Map<string, GroupSegment>();
        if (colorCS) {
          if (colorCS.field === catCS.field) {
            otherGroups.set(othersLabel, { value: otherSum });
          } else {
            for (const t of tail) {
              for (const [g, seg] of t.groups.entries()) {
                otherGroups.set(g, { value: (otherGroups.get(g)?.value ?? 0) + seg.value });
              }
            }
          }
        }
        entries = [...head, { key: othersLabel, value: otherSum, groups: otherGroups, synthetic: true }];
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

    let series: NtSeries[];
    let stacked = false;

    if (colorCS) {
      const present = new Set<string>();
      for (const e of entries) {
        for (const g of e.groups.keys()) present.add(g);
      }
      const groups: string[] = [];
      for (const v of colorCS.ordinalSortOrder ?? []) {
        const g = String(v);
        if (present.has(g) && !groups.includes(g)) groups.push(g);
      }
      for (const e of entries) {
        for (const g of e.groups.keys()) {
          if (!groups.includes(g)) groups.push(g);
        }
      }
      const palette = colorsForCategories(groups, colorCS, ctx.encodings?.color);
      const groupKeys = colorCS.field === catCS.field ? [catCS.field] : [catCS.field, colorCS.field];
      series = groups.map((g, gi) => ({
        name: g,
        color: palette[gi % palette.length],
        values: entries.map((e) => {
          const seg = e.groups.get(g);
          if (!seg) return { x: e.key, y: 0 };
          let mark: NtMark | undefined;
          if (!e.synthetic && seg.rows?.length) {
            if (colorCS.field === catCS.field) {
              mark = categoryMark(ctx.mark, seg.rows, catCS.field, { [valCS.field]: seg.value });
            } else if (seg.rows.length === 1) {
              mark = ctx.mark(seg.rows[0]);
            } else {
              mark = groupMark(
                {
                  [catCS.field]: seg.rows[0][catCS.field],
                  [colorCS.field]: seg.rows[0][colorCS.field],
                  [valCS.field]: seg.value,
                },
                groupKeys,
              );
            }
          }
          return {
            x: e.key,
            y: seg.value,
            ...(mark ? { mark } : {}),
          };
        }),
      }));
      stacked = series.length > 1;
    } else {
      // Resolve only the visible rows. The synthetic tail has no source mark.
      series = [{
        name: valCS.field,
        values: entries.map((e) => {
          const mark = !e.synthetic && e.rows ? categoryMark(ctx.mark, e.rows, catCS.field, { [valCS.field]: e.value }) : undefined;
          return {
            x: e.key,
            y: e.value,
            ...(mark ? { mark } : {}),
          };
        }),
      }];
    }

    const lowest = Math.min(0, ...series.flatMap((s) => (s.values ?? []).map((p) => p.y)));
    emit.type = "bar";
    emit.x_axis = {
      type: "category",
      labels: keys,
      title: catCS.field,
      ...(tickLabels ? { tick_labels: tickLabels } : {}),
    };
    emit.y_axis = {
      title: valCS.field,
      ...(lowest >= 0 ? { min: 0 } : {}),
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
