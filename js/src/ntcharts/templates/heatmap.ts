import type { ChartTemplateDef } from "flint-chart/core";
import { detectBandedAxisFromSemantics } from "flint-chart/core";
import { resolveHeatmapColorScale } from "../colormap.js";
import type { NtInstantiateContext } from "../assemble.js";
import { finiteNumber } from "../numbers.js";

export const ntHeatmapDef: ChartTemplateDef = {
  chart: "Heatmap",
  template: { mark: "rect" },
  channels: ["x", "y", "color"],
  markCognitiveChannel: "color",
  declareLayoutMode: (cs, table) => {
    const result = detectBandedAxisFromSemantics(cs, table, { preferAxis: "x" });
    return {
      axisFlags: { x: { banded: true }, y: { banded: true } },
      resolvedTypes: result?.resolvedTypes,
    };
  },
  instantiate: (_spec: any, rawCtx: any) => {
    const ctx = rawCtx as NtInstantiateContext;
    const { emit, channelSemantics: cs, table } = ctx;
    emit.type = "heatmap";

    const indexOf = (field: string, preferred?: string[]) => {
      const order: string[] = [];
      const seen = new Set<string>();
      if (preferred) for (const v of preferred) { seen.add(String(v)); order.push(String(v)); }
      for (const row of table) {
        const v = String(row[field]);
        if (!seen.has(v)) { seen.add(v); order.push(v); }
      }
      return order;
    };
    const xLabels = indexOf(cs.x!.field, cs.x!.ordinalSortOrder);
    const yLabels = indexOf(cs.y!.field, cs.y!.ordinalSortOrder);
    const xi = new Map(xLabels.map((l, i) => [l, i]));
    const yi = new Map(yLabels.map((l, i) => [l, i]));

    const zField = cs.color!.field;
    const cells = table
      .map((row) => ({
        mark: ctx.mark(row),
        x: xi.get(String(row[cs.x!.field]))!,
        y: yi.get(String(row[cs.y!.field]))!,
        z: finiteNumber(row[zField]),
      }))
      .filter((c) => Number.isFinite(c.z));
    const zs = cells.map((c) => c.z);
    const scale = resolveHeatmapColorScale(cs.color, ctx.encodings?.color, zs);
    emit.heat = {
      cells,
      ...(scale.min_value !== undefined ? { min_value: scale.min_value } : {}),
      ...(scale.max_value !== undefined ? { max_value: scale.max_value } : {}),
      ...(scale.breaks?.length ? { breaks: scale.breaks } : {}),
    };
    emit.data.series = [];
    emit.x_axis = { ...emit.x_axis, type: "category", labels: xLabels, title: cs.x?.field };
    emit.y_axis = { ...emit.y_axis, labels: yLabels, title: cs.y?.field };
    emit.theme = { ...emit.theme, gradient: scale.gradient };
  },
};
