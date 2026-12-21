import type { ChartTemplateDef } from "flint-chart/core";
import { resolveHeatmapColorScale } from "../colormap.js";
import { calendarGrid, WEEKDAYS } from "../calendar.js";
import { finiteNumber } from "../numbers.js";
import { toMs } from "../temporal.js";
import type { NtInstantiateContext } from "../assemble.js";

// Calendar heatmap: dates down to days, laid out as week columns by weekday
// rows, coloured by the summed value (or by the row count with no color field).
export const ntCalendarHeatmapDef: ChartTemplateDef = {
  chart: "Calendar Heatmap",
  template: { mark: "rect" },
  channels: ["x", "color"],
  markCognitiveChannel: "color",
  declareLayoutMode: () => ({ axisFlags: { x: { banded: true }, y: { banded: true } } }),
  instantiate: (_spec: any, rawCtx: any) => {
    const ctx = rawCtx as NtInstantiateContext;
    const { emit, channelSemantics: cs, table } = ctx;
    const dateField = cs.x?.field;
    if (!dateField) return;
    const valueField = cs.color?.field;

    let dropped = 0;
    const points: { t: number; v: number }[] = [];
    for (const row of table) {
      const t = toMs(row[dateField]);
      const v = valueField != null ? finiteNumber(row[valueField]) : 1;
      if (!Number.isFinite(t) || !Number.isFinite(v)) { dropped++; continue; }
      points.push({ t, v });
    }
    if (dropped > 0) {
      ctx.warn({ severity: "warning", code: "invalid-temporal-x", message: `dropped ${dropped} row(s) with an unparsable date or value` });
    }

    const grid = calendarGrid(points);
    const zs = grid.cells.map((c) => c.z);
    const scale = resolveHeatmapColorScale(cs.color, ctx.encodings?.color, zs);
    emit.type = "heatmap";
    emit.heat = {
      cells: grid.cells,
      ...(scale.min_value !== undefined ? { min_value: scale.min_value } : {}),
      ...(scale.max_value !== undefined ? { max_value: scale.max_value } : {}),
      ...(scale.breaks?.length ? { breaks: scale.breaks } : {}),
    };
    emit.data.series = [];
    emit.x_axis = { ...emit.x_axis, type: "category", labels: grid.labels, title: dateField };
    emit.y_axis = { ...emit.y_axis, labels: WEEKDAYS };
    emit.theme = { ...emit.theme, gradient: scale.gradient };
  },
};
