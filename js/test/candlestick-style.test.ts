import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { assembleNtcharts } from "../src/ntcharts/index.js";

const fixturePath = fileURLToPath(
  new URL("../../testdata/fixtures-terminal/candlestick.json", import.meta.url));

function candlestickInput(candleStyle?: string) {
  const input = JSON.parse(readFileSync(fixturePath, "utf8"));
  if (candleStyle !== undefined) {
    input.chart_spec.chartProperties = { candleStyle };
  }
  return input;
}

describe("candlestick candleStyle passthrough", () => {
  it("emits options.candle_style for 'block'", () => {
    const out = assembleNtcharts(candlestickInput("block"));
    expect(out.options?.candle_style).toBe("block");
  });
  it("emits options.candle_style for 'line'", () => {
    const out = assembleNtcharts(candlestickInput("line"));
    expect(out.options?.candle_style).toBe("line");
  });
  it("ignores unknown values and absence", () => {
    expect(assembleNtcharts(candlestickInput("fancy")).options?.candle_style).toBeUndefined();
    expect(assembleNtcharts(candlestickInput()).options?.candle_style).toBeUndefined();
  });
  it("drops candles with missing or non-numeric OHLC fields and warns instead of coercing to zero", () => {
    const out = assembleNtcharts({
      data: {
        values: [
          { date: "2026-01-01", open: 100, high: 110, low: 95, close: 105 },
          { date: "2026-01-02", open: null, high: 112, low: 98, close: 108 },
          { date: "2026-01-03", open: "", high: 115, low: 101, close: 110 },
          { date: "2026-01-04", open: 108, high: "n/a", low: 104, close: 109 },
          { date: "bad-date", open: 108, high: 114, low: 104, close: 109 },
          { date: "2026-01-05", open: 106, high: 114, low: 102, close: 112 },
        ],
      },
      semantic_types: { date: { semanticType: "Date" } },
      chart_spec: {
        chartType: "Candlestick Chart",
        encodings: { x: "date", open: "open", high: "high", low: "low", close: "close" },
      },
    } as any);
    const candles = out.data.series[0].ohlc ?? [];
    expect(candles).toHaveLength(2);
    expect(candles.every((c) => c.l >= 95 && c.o >= 100)).toBe(true);
    const codes = (out._warnings ?? []).map((w: any) => w.code);
    expect(codes).toContain("invalid-ohlc-value");
    expect(codes).toContain("invalid-temporal-x");
  });
});
