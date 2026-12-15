import type { ChartTemplateDef } from "flint-chart/core";
import type { NtInstantiateContext } from "../assemble.js";
import { ntLineChartDef } from "./line.js";

const RANK_TYPES = new Set(["Rank", "Score", "Level"]);
const discrete = (t: string | undefined) => t === "nominal" || t === "ordinal";

function isNumericColumn(table: Record<string, unknown>[], field: string): boolean {
  const vals = table.map((r) => r[field]).filter((v) => v != null && v !== "");
  return vals.length > 0 && vals.every((v) => Number.isFinite(Number(v)));
}

export const ntBumpChartDef: ChartTemplateDef = {
  ...ntLineChartDef,
  chart: "Bump Chart",
  channels: ["x", "y", "color", "detail", "column", "row"],
  pivot: undefined,
  normalizeEncodings: (enc: any) => ({
    ...enc,
    ...(enc.detail && !enc.color ? { group: enc.detail } : {}),
  }),
  instantiate: (spec: any, rawCtx: any) => {
    let ctx = rawCtx as NtInstantiateContext;
    const cs = ctx.channelSemantics;
    if (!cs.x || !cs.y) {
      throw new Error(`A terminal Bump Chart needs both x and y.`);
    }
    const xSem = cs.x.semanticAnnotation?.semanticType ?? "";
    const ySem = cs.y.semanticAnnotation?.semanticType ?? "";
    const xIsRank = RANK_TYPES.has(xSem);
    const yIsRank = RANK_TYPES.has(ySem);

    // Decide which channel holds the standing/rank vs the time/period sequence.
    let rankOnX = false;
    if (xIsRank && !yIsRank) {
      rankOnX = true;
    } else if (!yIsRank) {
      if (cs.x.type === "quantitative" && (discrete(cs.y.type) || cs.y.type === "temporal")) {
        rankOnX = true;
      } else if (
        discrete(cs.y.type) &&
        !isNumericColumn(ctx.table, cs.y.field) &&
        isNumericColumn(ctx.table, cs.x.field)
      ) {
        rankOnX = true;
      }
    }

    if (rankOnX) {
      ctx.warn({
        severity: "info",
        code: "axes-transposed",
        message: `drawn transposed: ${cs.y.field} along x and ${cs.x.field} up y, as the terminal measures standings vertically`,
        channel: "x",
        field: cs.x.field,
      } as any);
      ctx = {
        ...ctx,
        channelSemantics: { ...cs, x: cs.y, y: cs.x },
        encodings: { ...ctx.encodings, x: ctx.encodings.y, y: ctx.encodings.x },
        ntFormatX: ctx.ntFormatY,
        ntFormatY: ctx.ntFormatX,
      };
    }

    // `Rank` resolves to `"ordinal"` in Phase 0, whereas ntLineChartDef measures
    // quantitative Y values. Promote numeric rank columns on Y to quantitative.
    if (ctx.channelSemantics.y.type !== "quantitative" && isNumericColumn(ctx.table, ctx.channelSemantics.y.field)) {
      ctx = {
        ...ctx,
        channelSemantics: {
          ...ctx.channelSemantics,
          y: {
            ...ctx.channelSemantics.y,
            type: "quantitative",
            zero: { zero: false, domainPadFraction: 0, zeroClass: "arbitrary" as any, forced: false, uncertain: false },
          },
        },
      };
    }

    ntLineChartDef.instantiate(spec, ctx as any);

    const emit = ctx.emit;
    const ys = emit.data.series
      .flatMap((s) => (s.values ?? []).map((p) => p.y))
      .filter((v) => typeof v === "number" && Number.isFinite(v));
    if (ys.length > 0 && ctx.chartProperties?.includeZero_y !== true) {
      const lo = Math.min(...ys);
      const hi = Math.max(...ys);
      emit.y_axis = {
        ...emit.y_axis,
        ...(lo < hi ? { min: lo, max: hi } : {}),
        reverse: true,
      };
    } else {
      emit.y_axis = { ...emit.y_axis, reverse: true };
    }
    if (emit.type === "line") {
      for (const s of emit.data.series) {
        if (!s.symbol) s.symbol = "•";
      }
    }
    if (ctx.encodings.detail && !ctx.encodings.color && emit.options) {
      emit.options.show_legend = false;
    }
  },
};
