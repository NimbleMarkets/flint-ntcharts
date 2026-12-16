import { categoryMark } from "../marks.js";
import type { ChartTemplateDef } from "flint-chart/core";
import { categoryKey, categoryLabels, categoryOrder, combine, combineOp, wantValueLabels } from "../bands.js";
import { colorsForCategories } from "../colormap.js";
import type { NtInstantiateContext } from "../assemble.js";
import type { NtReference, NtSeries } from "../types.js";

const discrete = (t: string | undefined) => t === "nominal" || t === "ordinal";
const STATUS_MET = "#2f855a";
const STATUS_BELOW = "#c44e52";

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

    const op = combineOp(valCS, ctx.encodings?.[valAxis]?.aggregate);
    const ordered = categoryOrder(table, catCS, ctx.encodings?.[catAxis], (rows) =>
      combine(rows.map((r) => Number(r[valCS.field])).filter(Number.isFinite), op),
    );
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
    for (const r of table) {
      const k = categoryKey(r[catCS.field]);
      if (byCat.has(k)) byCat.get(k)!.push(r);
    }

    const entries = keys.map((k) => {
      const rows = byCat.get(k) ?? [];
      const vals = rows.map((r) => Number(r[valCS.field])).filter(Number.isFinite);
      const v = vals.length ? combine(vals, op) : 0;
      const goals = goalField ? rows.filter((r) => r[goalField] != null).map((r) => Number(r[goalField])).filter(Number.isFinite) : [];
      const g = goals.length ? combine(goals, op) : NaN;
      const mark = categoryMark(ctx.mark, rows, catCS.field, {
        [valCS.field]: v,
        ...(goalField && Number.isFinite(g) ? { [goalField]: g } : {}),
      });
      return { key: k, value: v, goal: g, row: rows[0], mark };
    });

    const refs: NtReference[] = [];
    for (const e of entries) {
      if (Number.isFinite(e.goal)) {
        refs.push({ axis: "y", category: e.key, value: e.goal });
      }
    }

    const colorCS = cs.color && discrete(cs.color.type) ? cs.color : undefined;
    let series: NtSeries[];
    let stacked = false;

    if (colorCS) {
      const groups: string[] = [];
      for (const e of entries) {
        const g = e.row ? String(e.row[colorCS.field] ?? valCS.field) : valCS.field;
        if (!groups.includes(g)) groups.push(g);
      }
      const palette = colorsForCategories(groups, colorCS, ctx.encodings?.color);
      series = groups.map((g, gi) => ({
        name: g,
        color: palette[gi % palette.length],
        values: entries.map((e) => {
          const match = (e.row ? String(e.row[colorCS.field] ?? valCS.field) : valCS.field) === g;
          return {
            x: e.key,
            y: match ? e.value : 0,
            ...(match && e.mark ? { mark: e.mark } : {}),
          };
        }),
      }));
      stacked = series.length > 1;
    } else if (refs.length > 0) {
      const hasMet = entries.some((e) => !Number.isFinite(e.goal) || e.value >= e.goal);
      const hasBelow = entries.some((e) => Number.isFinite(e.goal) && e.value < e.goal);
      if (hasMet && hasBelow) {
        stacked = true;
        series = [
          {
            name: "Meets target",
            color: STATUS_MET,
            values: entries.map((e) => {
              const met = !Number.isFinite(e.goal) || e.value >= e.goal;
              return { x: e.key, y: met ? e.value : 0, ...(met && e.mark ? { mark: e.mark } : {}) };
            }),
          },
          {
            name: "Below target",
            color: STATUS_BELOW,
            values: entries.map((e) => {
              const below = Number.isFinite(e.goal) && e.value < e.goal;
              return { x: e.key, y: below ? e.value : 0, ...(below && e.mark ? { mark: e.mark } : {}) };
            }),
          },
        ];
      } else {
        series = [{
          name: hasBelow ? "Below target" : valCS.field,
          color: hasBelow ? STATUS_BELOW : STATUS_MET,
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

    emit.type = "bar";
    emit.x_axis = {
      type: "category",
      labels: keys,
      title: catCS.field,
      ...(display.some((d, i) => d !== keys[i]) ? { tick_labels: display } : {}),
    };
    emit.y_axis = {
      title: valCS.field,
      ...(totals.every((v) => v >= 0) ? { min: 0 } : {}),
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
