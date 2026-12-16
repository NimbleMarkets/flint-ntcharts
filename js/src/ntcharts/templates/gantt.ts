import type { ChartTemplateDef } from "flint-chart/core";
import { isTimeSeriesType } from "flint-chart/core";
import { colorsForCategories } from "../colormap.js";
import { toMs } from "../temporal.js";
import { finiteNumber } from "../numbers.js";
import type { NtInstantiateContext } from "../assemble.js";
import type { NtDataPoint, NtFormat, NtSeries } from "../types.js";

const discrete = (t: string | undefined) => t === "nominal" || t === "ordinal";

function parseEndpoint(v: unknown, temporal: boolean): number {
  if (v == null) return NaN;
  if (!temporal) return finiteNumber(v);
  if (typeof v === "number") return Math.abs(v) < 1e11 ? v * 1000 : v;
  return toMs(v);
}

export const ntGanttChartDef: ChartTemplateDef = {
  chart: "Gantt Chart",
  template: { mark: "bar" },
  channels: ["y", "x", "x2", "color", "detail", "column", "row"],
  markCognitiveChannel: "position",
  declareLayoutMode: () => ({ axisFlags: { y: { banded: true } } }),
  instantiate: (_spec: any, rawCtx: any) => {
    const ctx = rawCtx as NtInstantiateContext;
    const { emit, channelSemantics: cs, table } = ctx;
    const transposed = !cs.x2 && Boolean(cs.y2) && cs.x && cs.y;
    const taskCS = transposed ? cs.x : cs.y;
    const startCS = transposed ? cs.y : cs.x;
    const endCS = transposed ? cs.y2 : cs.x2;

    if (!taskCS || !startCS) {
      throw new Error(`A terminal Gantt Chart needs a task axis (y) and interval endpoints (x, x2).`);
    }

    const startSem = startCS.semanticAnnotation?.semanticType ?? "";
    const sampleStarts = table.map((r) => r[startCS.field]).filter((v) => v != null);
    const looksTemporal =
      startCS.type === "temporal" ||
      (startSem !== "" && isTimeSeriesType(startSem as any)) ||
      (sampleStarts.length > 0 &&
        sampleStarts.every((v) => typeof v === "string" && Number.isNaN(Number(v)) && Number.isFinite(toMs(v))));

    if (looksTemporal && !endCS) {
      throw new Error("A temporal Gantt Chart needs an end date (x2).");
    }

    interface TaskItem {
      task: string;
      start: number;
      end: number;
      group: string;
      idx: number;
      row: Record<string, unknown>;
    }

    const colorCS = cs.color && discrete(cs.color.type) ? cs.color : undefined;
    const items: TaskItem[] = [];
    let dropped = 0;

    table.forEach((row, idx) => {
      if (row[taskCS.field] == null) return;
      const task = String(row[taskCS.field]);
      const s = parseEndpoint(row[startCS.field], looksTemporal);
      const start = endCS ? s : 0;
      const end = endCS ? parseEndpoint(row[endCS.field], looksTemporal) : s;
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        dropped++;
        return;
      }
      items.push({
        task,
        start: Math.min(start, end),
        end: Math.max(start, end),
        group: colorCS ? String(row[colorCS.field] ?? startCS.field) : startCS.field,
        idx,
        row,
      });
    });

    if (dropped > 0) {
      ctx.warn({
        severity: "warning",
        code: "invalid-gantt-interval",
        message: `dropped ${dropped} row(s) with unparsable Gantt start/end values`,
      } as any);
    }

    // Order tasks by their earliest start time (Flint's sortGanttRows convention), unless ordinalSortOrder is set.
    const earliest = new Map<string, { start: number; idx: number }>();
    for (const it of items) {
      const prev = earliest.get(it.task);
      if (!prev || it.start < prev.start) {
        earliest.set(it.task, { start: it.start, idx: it.idx });
      }
    }
    let orderedTasks = [...earliest.keys()];
    if (taskCS.ordinalSortOrder?.length) {
      const rank = new Map(taskCS.ordinalSortOrder.map((v, i) => [String(v), i]));
      orderedTasks.sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity));
    } else {
      orderedTasks.sort((a, b) => {
        const ea = earliest.get(a)!;
        const eb = earliest.get(b)!;
        return ea.start - eb.start || ea.idx - eb.idx;
      });
    }

    const cap = Math.max(1, emit.height - 2);
    const keptTasks = orderedTasks.slice(0, cap);
    if (orderedTasks.length > keptTasks.length) {
      ctx.warn({
        severity: "warning",
        code: "overflow",
        message: `kept ${keptTasks.length} of ${orderedTasks.length} ${taskCS.field} tasks to fit ${emit.height} rows`,
        channel: transposed ? "x" : "y",
        field: taskCS.field,
      } as any);
    }
    const keptSet = new Set(keptTasks);
    const keptItems = items.filter((it) => keptSet.has(it.task));

    const groupOrder: string[] = [];
    const buckets = new Map<string, NtDataPoint[]>();
    if (colorCS?.ordinalSortOrder) {
      for (const v of colorCS.ordinalSortOrder) {
        const g = String(v);
        if (!buckets.has(g)) {
          groupOrder.push(g);
          buckets.set(g, []);
        }
      }
    }
    for (const it of keptItems) {
      if (!buckets.has(it.group)) {
        groupOrder.push(it.group);
        buckets.set(it.group, []);
      }
      buckets.get(it.group)!.push({
        x: it.task,
        y0: it.start,
        y: it.end,
        mark: ctx.mark(it.row),
      });
    }

    const palette = colorCS ? colorsForCategories(groupOrder, colorCS, ctx.encodings?.color) : undefined;
    const series: NtSeries[] = groupOrder
      .map((name, i) => ({
        name,
        values: buckets.get(name) ?? [],
        ...(palette ? { color: palette[i % palette.length] } : {}),
      }))
      .filter((s) => (s.values?.length ?? 0) > 0);

    if (series.length === 0) {
      series.push({ name: startCS.field, values: [] });
    }

    let valFormat: NtFormat | undefined = transposed ? ctx.ntFormatY : ctx.ntFormatX;
    if (looksTemporal && (!valFormat || valFormat.kind !== "time")) {
      const minT = Math.min(...keptItems.map((i) => i.start));
      const maxT = Math.max(...keptItems.map((i) => i.end));
      const spanDays = (maxT - minT) / 86_400_000;
      const layout = spanDays > 365 ? "2006-01" : spanDays >= 1 ? "Jan 02" : "15:04";
      valFormat = { kind: "time", layout };
    }

    emit.type = "bar";
    emit.x_axis = {
      type: "category",
      labels: keptTasks.length ? keptTasks : ["(none)"],
      title: taskCS.field,
    };
    emit.y_axis = {
      title: startCS.field,
      ...(valFormat ? { format: valFormat } : {}),
    };
    emit.data.series = series;
    emit.options = {
      ...emit.options,
      orientation: "horizontal",
      ...(series.length > 1 ? { show_legend: true } : {}),
    };
  },
};
