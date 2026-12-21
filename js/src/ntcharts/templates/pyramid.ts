import type { ChartTemplateDef } from "flint-chart/core";
import { makeCartesianPivot } from "flint-chart/core";
import { categoryKey, categoryOrder } from "../bands.js";
import type { NtInstantiateContext } from "../assemble.js";
import { groupMark } from "../marks.js";
import { finiteNumber } from "../numbers.js";
import type { NtDataPoint } from "../types.js";

type Row = Record<string, unknown>;

function numericRatio(data: Row[], field: string | undefined): number {
  if (!field || !data.length) return 0;
  let present = 0;
  let finite = 0;
  for (const r of data) {
    const v = r[field];
    if (v == null || (typeof v === "string" && v.trim() === "")) continue;
    present++;
    if (Number.isFinite(finiteNumber(v))) finite++;
  }
  return present > 0 ? finite / present : 0;
}

// A pyramid sets two groups back to back along one category axis: the first
// group's bars run left from the axis, the second's right, on an axis
// symmetric about zero, as flint draws it. The terminal's horizontal bars do
// that with the first group negated; the first category sits at the bottom,
// as on flint's category y axis. The terminal draws no legend, so the chart
// names its sides in a warning.
export const ntPyramidChartDef: ChartTemplateDef = {
  chart: "Pyramid Chart",
  template: { mark: "bar" },
  channels: ["x", "y", "color"],
  markCognitiveChannel: "length",
  normalizeEncodings: ((encodings: Record<string, any>, data: Row[]) => {
    if (encodings.x?.type === "quantitative" || encodings.y?.type === "quantitative") {
      return encodings;
    }
    const rx = numericRatio(data, encodings.x?.field);
    const ry = numericRatio(data, encodings.y?.field);
    if (rx < 0.5 && ry < 0.5) return encodings;
    const measureAxis = rx >= ry ? "x" : "y";
    return {
      ...encodings,
      [measureAxis]: { ...encodings[measureAxis], type: "quantitative" },
    };
  }) as any,
  declareLayoutMode: (cs: any) => ({
    axisFlags: { [cs.y?.type === "quantitative" && cs.x?.type !== "quantitative" ? "x" : "y"]: { banded: true } },
    paramOverrides: { minStep: 2 },
  }),
  instantiate: (_spec: any, rawCtx: any) => {
    const ctx = rawCtx as NtInstantiateContext;
    const { emit, channelSemantics: cs, table, encodings } = ctx;
    const yDiscrete = cs.y?.type === "nominal" || cs.y?.type === "ordinal";
    const catCS = yDiscrete ? cs.y : cs.x;
    const valCS = yDiscrete ? cs.x : cs.y;
    if (!catCS || !valCS || valCS.type !== "quantitative") {
      throw new Error("A Pyramid Chart needs a category axis and a quantitative axis.");
    }
    const groupCS = cs.color ?? cs.group;
    let dropped = 0;
    const validRows: Row[] = [];
    for (const r of table) {
      if (r[catCS.field] === undefined) continue;
      if (!Number.isFinite(finiteNumber(r[valCS.field]))) {
        dropped++;
        continue;
      }
      validRows.push(r);
    }
    if (dropped > 0) {
      ctx.warn({
        severity: "warning",
        code: "invalid-pyramid-value",
        message: `dropped ${dropped} row(s) with missing or non-numeric ${valCS.field} values`,
        channel: yDiscrete ? "x" : "y",
        field: valCS.field,
      } as any);
    }
    const sum = (rows: Row[]) => rows.reduce((s, r) => s + finiteNumber(r[valCS.field]), 0);
    const keys = categoryOrder(validRows, catCS, encodings[yDiscrete ? "y" : "x"], sum).reverse();

    const groups: string[] = [];
    if (groupCS) for (const r of validRows) { const g = String(r[groupCS.field]); if (!groups.includes(g)) groups.push(g); }
    const mirrored = !groupCS || groups.length < 2;
    const [left, right] = groups.length ? [groups[0], groups[1] ?? groups[0]] : [valCS.field, valCS.field];
    const groupKeys = groupCS ? [catCS.field, groupCS.field] : [catCS.field];
    const sidePoints = (group: string, negate: boolean, mirrorSide: boolean): NtDataPoint[] => {
      const by = new Map<string, Row[]>();
      for (const r of validRows) {
        if (groupCS && String(r[groupCS.field]) !== group) continue;
        const k = categoryKey(r[catCS.field]);
        (by.get(k) ?? by.set(k, []).get(k)!).push(r);
      }
      return keys.map((k): NtDataPoint => {
        const rows = by.get(k);
        if (!rows?.length) {
          return { y: 0 };
        }
        const total = sum(rows);
        const y = negate ? (total === 0 ? 0 : -total) : total;
        let mark = rows.length === 1
          ? ctx.mark(rows[0])
          : groupMark({
              [catCS.field]: rows[0][catCS.field],
              ...(groupCS ? { [groupCS.field]: rows[0][groupCS.field] } : {}),
              [valCS.field]: total,
            }, groupKeys);
        if (mark && mirrorSide) {
          mark = { id: `${mark.id}:right`, fields: mark.fields };
        }
        return mark ? { y, mark } : { y };
      });
    };
    const leftPoints = sidePoints(left, true, false);
    const rightPoints = sidePoints(right, false, mirrored);
    const extent = Math.max(0, ...leftPoints.map((p) => Math.abs(p.y)), ...rightPoints.map((p) => Math.abs(p.y)));

    emit.type = "bar";
    emit.options = { ...emit.options, orientation: "horizontal", stacked: true };
    emit.x_axis = { ...emit.x_axis, type: "category", labels: keys, title: catCS.field };
    emit.y_axis = { ...emit.y_axis, title: valCS.field, ...(extent > 0 ? { min: -extent, max: extent } : {}) };
    emit.data.series = [
      { name: left, values: leftPoints, color: "#4e79a7" },
      { name: right, values: rightPoints, color: "#f28e2c" },
    ];
    ctx.warn({ severity: "info", code: "pyramid-sides",
      message: groupCS ? `${left} runs left, ${right} right` : `${valCS.field} is drawn on both sides`,
      channel: "color", field: groupCS?.field } as any);
    if (groups.length > 2) {
      ctx.warn({ severity: "warning", code: "too-many-groups-pyramid",
        message: `a pyramid sets two groups back to back; showing ${left} and ${right} of ${groups.length}`,
        channel: "color", field: groupCS!.field } as any);
    }
    if (validRows.some((r) => finiteNumber(r[valCS.field]) < 0)) {
      ctx.warn({ severity: "warning", code: "negative-values-pyramid",
        message: `${valCS.field} has negative values, which cross to the other side`, field: valCS.field } as any);
    }
  },
  encodingActions: [],
  pivot: makeCartesianPivot({ transpose: [["x", "y"]] }),
};
