import type { ChartTemplateDef } from "flint-chart/core";
import { finiteNumber } from "../numbers.js";
import { toMs } from "../temporal.js";
import type { NtInstantiateContext } from "../assemble.js";
import type { NtOHLCPoint } from "../types.js";

// Palette convention frozen by ntcharts-spec's buildOHLC (candleStyle /
// defaultUpColor / defaultDownColor in ../ntcharts spec/build.go):
// Theme.Palette[0] = up candles (close >= open), Palette[1] = down candles
// (close < open). We always emit both slots explicitly so a consumer never
// silently falls back to the Go-side default.
const OHLC_PALETTE = ["#26a69a", "#ef5350"];

export const ntCandlestickChartDef: ChartTemplateDef = {
  chart: "Candlestick Chart",
  // template.mark only seeds assemble.ts's `markType` (zero-decision +
  // filterOverflow's connected-mark detection), it is not a Vega-Lite
  // skeleton we render. OHLC data is a time-ordered series like a line
  // chart's, so "line" gets the same "connected mark" overflow treatment
  // (contiguous window kept, not arbitrary category sampling) rather than
  // the discrete-mark default.
  template: { mark: "line" },
  channels: ["x", "open", "high", "low", "close"],
  markCognitiveChannel: "position",
  instantiate: (_spec: any, rawCtx: any) => {
    const ctx = rawCtx as NtInstantiateContext;
    const { emit, channelSemantics: cs, table } = ctx;
    // One candle per date: several instruments (a facet) would be drawn as one.
    const facets = [cs.column, cs.row].filter(Boolean).map((f) => f!.field);
    if (facets.length) {
      throw new Error(`A terminal Candlestick Chart draws one instrument; it is faceted by ${facets.join(" and ")}. ` +
        `Filter the rows to one ${facets[0]}.`);
    }
    emit.type = "ohlc";

    const xField = cs.x!.field;
    emit.x_axis = { ...emit.x_axis, type: "time", title: xField };
    if (ctx.ntFormatX) emit.x_axis.format = ctx.ntFormatX;

    const openField = cs.open!.field;
    const highField = cs.high!.field;
    const lowField = cs.low!.field;
    const closeField = cs.close!.field;

    const points: NtOHLCPoint[] = table.map((row) => ({
      t: toMs(row[xField]),
      o: finiteNumber(row[openField]),
      h: finiteNumber(row[highField]),
      l: finiteNumber(row[lowField]),
      c: finiteNumber(row[closeField]),
    }));

    // Drop candles whose timestamp or any OHLC measure failed to parse
    // (missing null/"", boolean, or non-numeric strings yield NaN from
    // finiteNumber) rather than plotting a fake zero-anchored or epoch-0 candle.
    let droppedTime = 0;
    let droppedOHLC = 0;
    const kept = points.filter((p) => {
      if (!Number.isFinite(p.t as number)) {
        droppedTime++;
        return false;
      }
      if (!Number.isFinite(p.o) || !Number.isFinite(p.h) || !Number.isFinite(p.l) || !Number.isFinite(p.c)) {
        droppedOHLC++;
        return false;
      }
      return true;
    });
    // ntcharts' buildOHLC assumes chronological insertion order (candles are
    // drawn column-by-column in Series.OHLC order); sort ascending by t so
    // the drawn candles are correct regardless of input row order.
    kept.sort((a, b) => (a.t as number) - (b.t as number));
    if (droppedTime > 0) {
      ctx.warn({
        severity: "warning",
        code: "invalid-temporal-x",
        message: `dropped ${droppedTime} point(s) with unparsable X values`,
      });
    }
    if (droppedOHLC > 0) {
      ctx.warn({
        severity: "warning",
        code: "invalid-ohlc-value",
        message: `dropped ${droppedOHLC} candle(s) with missing or non-numeric OHLC values`,
      });
    }

    // Single series: Candlestick Chart has no color/group channel (ntcharts
    // spec.Build's buildOHLC takes the first series with OHLC points, but
    // the frozen emission semantics for this template are single-series).
    emit.data.series = [{ name: xField, ohlc: kept }];
    emit.theme = { ...emit.theme, palette: OHLC_PALETTE };

    // chartProperties passes through unvalidated in this backend (see the
    // "Deviations" note in ../shims.ts); candleStyle is the one property
    // this template honors: "line" | "block" map to ntcharts-spec
    // options.candle_style, anything else is silently ignored.
    //
    // NOTE (signature delta from brief): the value lives on `ctx`
    // (instantiate's 2nd arg, NtInstantiateContext.chartProperties), not on
    // `_spec` (instantiate's 1st arg is actually `emit`, the NtSpec being
    // built, which has no chartProperties field) — verified empirically via
    // assemble.ts's `template.instantiate(emit as any, ctx as any)` call.
    const candleStyle = ctx.chartProperties?.candleStyle;
    if (candleStyle === "line" || candleStyle === "block") {
      emit.options = { ...emit.options, candle_style: candleStyle };
    }
  },
};
