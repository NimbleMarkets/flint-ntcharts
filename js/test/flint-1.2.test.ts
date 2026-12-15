import { describe, it, expect } from "vitest";
import { assembleNtcharts } from "../src/ntcharts/index.js";
import { isKnownScheme, paletteForScheme, gradientForScheme } from "../src/ntcharts/colormap.js";

describe("Flint 1.2 capabilities", () => {
  it("draws multi-period Slope Charts (>= 2 periods) and rejects 1 period", () => {
    const out = assembleNtcharts({
      data: {
        values: [
          { quarter: "Q1", team: "Core", score: 42 },
          { quarter: "Q2", team: "Core", score: 51 },
          { quarter: "Q3", team: "Core", score: 63 },
          { quarter: "Q4", team: "Core", score: 70 },
          { quarter: "Q1", team: "Edge", score: 60 },
          { quarter: "Q2", team: "Edge", score: 54 },
          { quarter: "Q3", team: "Edge", score: 49 },
          { quarter: "Q4", team: "Edge", score: 58 },
        ],
      },
      chart_spec: {
        chartType: "Slope Chart",
        encodings: {
          x: { field: "quarter" },
          y: { field: "score" },
          color: { field: "team" },
        },
      },
    } as any);
    expect(out.type).toBe("line");
    expect(out.x_axis?.labels).toEqual(["Q1", "Q2", "Q3", "Q4"]);
    expect(out.data.series).toHaveLength(2);

    expect(() =>
      assembleNtcharts({
        data: { values: [{ quarter: "Q1", team: "Core", score: 42 }] },
        chart_spec: {
          chartType: "Slope Chart",
          encodings: { x: { field: "quarter" }, y: { field: "score" }, color: { field: "team" } },
        },
      } as any),
    ).toThrow(/at least two periods/);
  });

  it("supports all Flint 1.2 cyclic and diverging schemes without duplicating wrap endpoints", () => {
    for (const s of ["horizon", "wheel", "romao", "twilight", "twilight-shifted"]) {
      expect(isKnownScheme(s), s).toBe(true);
      const discrete = paletteForScheme(s, 12);
      expect(discrete).toHaveLength(12);
      // Half-open cycle [0, 1): Dec (11/12) approaches Jan (0/12) without repeating it verbatim.
      expect(discrete[0]).not.toBe(discrete[11]);
      const grad = gradientForScheme(s);
      expect(grad[0]).toBe(grad[grad.length - 1]);
    }
    for (const d of [
      "brownbluegreen", "purplegreen", "purpleorange", "redgrey",
      "redyellowblue", "redyellowgreen", "pinkyellowgreen", "spectral",
    ]) {
      expect(isKnownScheme(d), d).toBe(true);
      expect(gradientForScheme(d).length).toBeGreaterThanOrEqual(9);
    }
  });

  it("applies cyclic color schemes to 12-month series and explicit encoding.scheme", () => {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const rows = months.flatMap((m, mi) => [
      { day: 1, month: m, temp: 10 + mi },
      { day: 15, month: m, temp: 12 + mi },
    ]);
    const out = assembleNtcharts({
      data: { values: rows },
      semantic_types: { month: "Month" },
      chart_spec: {
        chartType: "Line Chart",
        encodings: {
          x: { field: "day" },
          y: { field: "temp" },
          color: { field: "month", scheme: "wheel" },
        },
      },
    } as any);
    expect(out.data.series).toHaveLength(12);
    expect(out.data.series[0].color).toBe("#4c78a8");
    expect(out.data.series[11].color).not.toBe(out.data.series[0].color);
  });

  it("honors bound category colors from semantic_types.<field>.colors", () => {
    const out = assembleNtcharts({
      data: {
        values: [
          { year: "2024", status: "Pass", count: 80 },
          { year: "2024", status: "Fail", count: 12 },
          { year: "2024", status: "Other", count: 8 },
        ],
      },
      semantic_types: {
        status: {
          semanticType: "Category",
          colors: { Pass: "#16a34a", Fail: "#dc2626" },
        },
      },
      chart_spec: {
        chartType: "Stacked Bar Chart",
        encodings: { x: { field: "year" }, y: { field: "count" }, color: { field: "status" } },
      },
    } as any);
    const byName = Object.fromEntries(out.data.series.map((s) => [s.name, s.color]));
    expect(byName.Pass).toBe("#16a34a");
    expect(byName.Fail).toBe("#dc2626");
    expect(byName.Other).not.toBe("#16a34a");
    expect(byName.Other).not.toBe("#dc2626");
  });

  it("centers lopsided diverging heatmap gradients on domainMid = 0", () => {
    // Values span [-0.2 .. +1.8] around pivot 0 (0 sits at 10% of the z span).
    const out = assembleNtcharts({
      data: {
        values: [
          { r: "A", c: "1", anomaly: -0.2 },
          { r: "A", c: "2", anomaly: 0.0 },
          { r: "A", c: "3", anomaly: 0.9 },
          { r: "A", c: "4", anomaly: 1.8 },
        ],
      },
      semantic_types: {
        anomaly: { semanticType: "Temperature", unit: "°C" },
      },
      chart_spec: {
        chartType: "Heatmap",
        encodings: {
          x: { field: "c" },
          y: { field: "r" },
          color: { field: "anomaly", scheme: "blueorange" },
        },
      },
    } as any);
    const grad = out.theme?.gradient ?? [];
    expect(grad.length).toBeGreaterThanOrEqual(9);
    // Stop index 1 of 10 (10% of [-0.2 .. +1.8], i.e. z = 0) should be near neutral #f7f7f7,
    // whereas the low end (-0.2) should NOT reach the deepest #134b73 pole.
    expect(grad[0]).not.toBe("#134b73");
  });
});
