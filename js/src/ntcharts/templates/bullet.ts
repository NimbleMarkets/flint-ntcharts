import { categoryMark, groupMark } from "../marks.js";
import { finiteNumber } from "../numbers.js";
import type { ChartTemplateDef } from "flint-chart/core";
import { resolveDisplayAggregate } from "flint-chart/core";
import { categoryKey, categoryLabels, categoryOrder, combine, combineOp, wantValueLabels } from "../bands.js";
import { colorsForCategories } from "../colormap.js";
import type { NtInstantiateContext } from "../assemble.js";
import type { NtMark, NtReference, NtSeries } from "../types.js";

const discrete = (t: string | undefined) => t === "nominal" || t === "ordinal";
const STATUS_MET = "#2f855a";
const STATUS_BELOW = "#c44e52";
const STATUS_NEUTRAL = "#7f8c8d";

interface BulletGroupSegment {
  value: number;
  goal: number;
  rows: Record<string, unknown>[];
}

export const ntBulletChartDef: ChartTemplateDef = {
  chart: "Bullet Chart",
  template: { mark: "bar" },
  channels: ["y", "x", "goal", "color", "column", "row"],
  markCognitiveChannel: "length",
  normalizeEncodings: (enc: any) => {
    if (enc?.target) {
      const { target, ...rest } = enc;
      return { ...rest, goal: rest.goal ?? target };
    }
    return enc;
  },
  declareLayoutMode: () => ({ axisFlags: { y: { banded: true } } }),
  instantiate: (_spec: any, rawCtx: any) => {
    const ctx = rawCtx as NtInstantiateContext;
    const { emit, channelSemantics: cs, table } = ctx;
    if (!cs.x || !cs.y) {
      throw new Error(`A terminal Bullet Chart needs both category and value channels.`);
    }
    if (cs.x.type !== "quantitative" && cs.y.type !== "quantitative") {
      throw new Error(
        `A terminal Bullet Chart needs one quantitative axis; got x = ${cs.x.field} (${cs.x.type}), y = ${cs.y.field} (${cs.y.type}).`,
      );
    }

    const horizontal = !(discrete(cs.x.type) && cs.y.type === "quantitative");
    const catAxis = horizontal ? "y" : "x";
    const valAxis = horizontal ? "x" : "y";
    const catCS = cs[catAxis]!;
    const valCS = cs[valAxis]!;
    const goalField = cs.goal?.field ?? ctx.encodings?.goal?.field;
    const valFormat = valAxis === "x" ? ctx.ntFormatX : ctx.ntFormatY;

    const rawAgg = ctx.encodings?.[valAxis]?.aggregate;
    const op = combineOp(valCS, rawAgg);
    const nonStackable =
      resolveDisplayAggregate(valCS, rawAgg) === "average" ||
      (rawAgg !== undefined && rawAgg !== "sum" && rawAgg !== "count");
    const colorCS = cs.color && discrete(cs.color.type) ? cs.color : undefined;

    const validRows = table.filter((r) => r[catCS.field] != null && Number.isFinite(finiteNumber(r[valCS.field])));
    const measureRows = (rows: Record<string, unknown>[]) => {
      if (colorCS) {
        const byGroup = new Map<string, Record<string, unknown>[]>();
        for (const r of rows) {
          const g = String(r[colorCS.field] ?? valCS.field);
          if (!byGroup.has(g)) byGroup.set(g, []);
          byGroup.get(g)!.push(r);
        }
        let sum = 0;
        for (const gRows of byGroup.values()) {
          const nums = gRows.map((r) => finiteNumber(r[valCS.field])).filter(Number.isFinite);
          sum += nums.length ? combine(nums, op) : 0;
        }
        return sum;
      }
      const nums = rows.map((r) => finiteNumber(r[valCS.field])).filter(Number.isFinite);
      return nums.length ? combine(nums, op) : 0;
    };

    const ordered = categoryOrder(validRows, catCS, ctx.encodings?.[catAxis], measureRows);
    const cap = Math.max(1, Math.floor(((horizontal ? emit.height : emit.width) + 1) / 2));
    const keys = ordered.slice(0, cap);
    if (ordered.length > keys.length) {
      ctx.warn({
        severity: "warning",
        code: "overflow",
        message: `kept ${keys.length} of ${ordered.length} ${catCS.field} metrics to fit ${horizontal ? emit.height : emit.width} cells`,
        channel: catAxis,
        field: catCS.field,
      } as any);
    }

    const byCat = new Map<string, Record<string, unknown>[]>();
    for (const k of keys) byCat.set(k, []);
    for (const r of validRows) {
      const k = categoryKey(r[catCS.field]);
      if (byCat.has(k)) byCat.get(k)!.push(r);
    }

    const entries = keys.map((k) => {
      const rows = byCat.get(k) ?? [];
      const groups = new Map<string, BulletGroupSegment>();
      if (colorCS) {
        const byGroup = new Map<string, Record<string, unknown>[]>();
        for (const r of rows) {
          const g = String(r[colorCS.field] ?? valCS.field);
          if (!byGroup.has(g)) byGroup.set(g, []);
          byGroup.get(g)!.push(r);
        }
        if (nonStackable && byGroup.size > 1) {
          throw new Error(
            `A terminal Bullet Chart cannot combine multiple '${colorCS.field}' groups within '${k}' for non-additive measure '${valCS.field}' (${rawAgg ?? op}).`,
          );
        }
        let totalVal = 0;
        let totalGoal = 0;
        let allHaveGoal = Boolean(goalField) && byGroup.size > 0;
        for (const [g, gRows] of byGroup.entries()) {
          const vals = gRows.map((r) => finiteNumber(r[valCS.field])).filter(Number.isFinite);
          const segVal = vals.length ? combine(vals, op) : 0;
          const goals = goalField ? gRows.map((r) => finiteNumber(r[goalField])).filter(Number.isFinite) : [];
          const segGoal = goals.length ? combine(goals, op) : NaN;
          groups.set(g, { value: segVal, goal: segGoal, rows: gRows });
          totalVal += segVal;
          if (Number.isFinite(segGoal)) totalGoal += segGoal;
          else allHaveGoal = false;
        }
        return { key: k, value: totalVal, goal: allHaveGoal ? totalGoal : NaN, groups, mark: undefined as NtMark | undefined };
      }

      const vals = rows.map((r) => finiteNumber(r[valCS.field])).filter(Number.isFinite);
      const v = vals.length ? combine(vals, op) : 0;
      const goals = goalField ? rows.map((r) => finiteNumber(r[goalField])).filter(Number.isFinite) : [];
      const g = goals.length ? combine(goals, op) : NaN;
      const mark = categoryMark(ctx.mark, rows, catCS.field, {
        [valCS.field]: v,
        ...(goalField && Number.isFinite(g) ? { [goalField]: g } : {}),
      });
      return { key: k, value: v, goal: g, groups, mark };
    });

    const refs: NtReference[] = [];
    for (const e of entries) {
      if (Number.isFinite(e.goal)) {
        refs.push({ axis: "y", category: e.key, value: e.goal });
      }
    }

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
          if (colorCS.field === catCS.field) {
            mark = categoryMark(ctx.mark, seg.rows, catCS.field, {
              [valCS.field]: seg.value,
              ...(goalField && Number.isFinite(seg.goal) ? { [goalField]: seg.goal } : {}),
            });
          } else if (seg.rows.length === 1) {
            mark = ctx.mark(seg.rows[0]);
          } else if (seg.rows.length > 1) {
            mark = groupMark(
              {
                [catCS.field]: seg.rows[0][catCS.field],
                [colorCS.field]: seg.rows[0][colorCS.field],
                [valCS.field]: seg.value,
                ...(goalField && Number.isFinite(seg.goal) ? { [goalField]: seg.goal } : {}),
              },
              groupKeys,
            );
          }
          return {
            x: e.key,
            y: seg.value,
            ...(mark ? { mark } : {}),
          };
        }),
      }));
      stacked = series.length > 1;
    } else if (refs.length > 0) {
      const isMet = (e: (typeof entries)[number]) => Number.isFinite(e.goal) && e.value >= e.goal;
      const isBelow = (e: (typeof entries)[number]) => Number.isFinite(e.goal) && e.value < e.goal;
      const isNoGoal = (e: (typeof entries)[number]) => !Number.isFinite(e.goal);
      const hasMet = entries.some(isMet);
      const hasBelow = entries.some(isBelow);
      const hasNoGoal = entries.some(isNoGoal);
      const bucketCount = Number(hasMet) + Number(hasBelow) + Number(hasNoGoal);
      if (bucketCount > 1) {
        stacked = true;
        series = [];
        if (hasMet) {
          series.push({
            name: "Meets target",
            color: STATUS_MET,
            values: entries.map((e) => {
              const ok = isMet(e);
              return { x: e.key, y: ok ? e.value : 0, ...(ok && e.mark ? { mark: e.mark } : {}) };
            }),
          });
        }
        if (hasBelow) {
          series.push({
            name: "Below target",
            color: STATUS_BELOW,
            values: entries.map((e) => {
              const ok = isBelow(e);
              return { x: e.key, y: ok ? e.value : 0, ...(ok && e.mark ? { mark: e.mark } : {}) };
            }),
          });
        }
        if (hasNoGoal) {
          series.push({
            name: "No target",
            color: STATUS_NEUTRAL,
            values: entries.map((e) => {
              const ok = isNoGoal(e);
              return { x: e.key, y: ok ? e.value : 0, ...(ok && e.mark ? { mark: e.mark } : {}) };
            }),
          });
        }
      } else {
        series = [{
          name: hasBelow ? "Below target" : valCS.field,
          color: hasBelow ? STATUS_BELOW : hasMet ? STATUS_MET : STATUS_NEUTRAL,
          values: entries.map((e) => ({ x: e.key, y: e.value, ...(e.mark ? { mark: e.mark } : {}) })),
        }];
      }
    } else {
      series = [{
        name: valCS.field,
        values: entries.map((e) => ({ x: e.key, y: e.value, ...(e.mark ? { mark: e.mark } : {}) })),
      }];
    }

    const display = categoryLabels(keys);
    const totals = entries.map((e) => e.value);
    const showValues = wantValueLabels(ctx.chartProperties, totals, valFormat, emit.width, horizontal);
    const lowest = Math.min(
      0,
      ...series.flatMap((s) => (s.values ?? []).map((p) => p.y)),
      ...refs.map((r) => r.value),
    );

    emit.type = "bar";
    emit.x_axis = {
      type: "category",
      labels: keys,
      title: catCS.field,
      ...(display.some((d, i) => d !== keys[i]) ? { tick_labels: display } : {}),
    };
    emit.y_axis = {
      title: valCS.field,
      ...(lowest >= 0 ? { min: 0 } : {}),
      ...(valFormat ? { format: valFormat } : {}),
    };
    if (refs.length > 0) {
      emit.references = [...(emit.references ?? []), ...refs];
    }
    emit.data.series = series;
    emit.options = {
      ...emit.options,
      ...(horizontal ? { orientation: "horizontal" } : {}),
      ...(stacked ? { stacked: true, show_legend: true } : {}),
      ...(showValues ? { show_values: true } : {}),
    };
  },
};
