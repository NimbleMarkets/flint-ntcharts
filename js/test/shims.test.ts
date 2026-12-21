import { describe, it, expect } from "vitest";
import { resolveBaseSizeShim, deriveStretchCapsShim, applyAggregationShim, aggregationGroupFields } from "../src/ntcharts/shims.js";
import { assembleNtcharts } from "../src/ntcharts/index.js";

describe("shims", () => {
  it("resolveBaseSizeShim defaults and clamps to ceiling", () => {
    expect(resolveBaseSizeShim(undefined, undefined)).toEqual({ width: 64, height: 20 });
    expect(resolveBaseSizeShim({ width: 100, height: 30 }, { width: 80, height: 40 }))
      .toEqual({ width: 80, height: 30 });
  });
  it("deriveStretchCapsShim ratios ≥ 1", () => {
    expect(deriveStretchCapsShim({ width: 64, height: 20 }, { width: 128, height: 20 }))
      .toEqual({ maxStretchX: 2, maxStretchY: 1 });
    expect(deriveStretchCapsShim({ width: 64, height: 20 }, undefined))
      .toEqual({ maxStretchX: 1.5, maxStretchY: 1.5 });
  });
  it("applyAggregationShim sums grouped rows into derived columns and passes through otherwise", () => {
    const rows = [
      { cat: "a", v: 1 }, { cat: "a", v: 2 }, { cat: "b", v: 5 },
    ];
    const encodings = { x: { field: "cat" }, y: { field: "v", aggregate: "sum" } };
    expect(applyAggregationShim(encodings as any, rows)).toEqual([
      { cat: "a", v_sum: 3 }, { cat: "b", v_sum: 5 },
    ]);
    const plain = { x: { field: "cat" }, y: { field: "v" } };
    expect(applyAggregationShim(plain as any, rows)).toEqual(rows);
  });
  it("treats mean as a synonym of average", () => {
    const rows = [{ cat: "a", v: 2 }, { cat: "a", v: 4 }];
    const encodings = { x: { field: "cat" }, y: { field: "v", aggregate: "mean" } };
    expect(applyAggregationShim(encodings as any, rows)).toEqual([{ cat: "a", v_mean: 3 }]);
  });
  it("count counts rows even for non-numeric fields without overwriting grouping fields", () => {
    const rows = [{ cat: "a", id: "x1" }, { cat: "a", id: "x2" }, { cat: "b", id: "x3" }];
    const encodings = { x: { field: "cat" }, y: { field: "id", aggregate: "count" } };
    expect(applyAggregationShim(encodings as any, rows)).toEqual([
      { cat: "a", id_count: 2 }, { cat: "b", id_count: 1 },
    ]);
    const selfCount = { y: { field: "cat" }, x: { field: "cat", aggregate: "count" } };
    expect(applyAggregationShim(selfCount as any, rows)).toEqual([
      { cat: "a", cat_count: 2 }, { cat: "b", cat_count: 1 },
    ]);
  });
  it("keeps distinct derived columns for multiple aggregates on the same source field regardless of key order", () => {
    const rows = [{ cat: "a", v: 10 }, { cat: "a", v: 30 }, { cat: "a", v: null }];
    const encA = { y: { field: "cat" }, x: { field: "v", aggregate: "sum" }, goal: { field: "v", aggregate: "mean" } };
    const encB = { goal: { field: "v", aggregate: "mean" }, x: { field: "v", aggregate: "sum" }, y: { field: "cat" } };
    expect(applyAggregationShim(encA as any, rows)).toEqual([{ cat: "a", v_mean: 20, v_sum: 40 }]);
    expect(JSON.stringify(applyAggregationShim(encA as any, rows))).toBe(
      JSON.stringify(applyAggregationShim(encB as any, rows)),
    );
  });
  it("keeps only encoded fields in an aggregated row", () => {
    const rows = [{ cat: "a", id: "x1", v: 1 }, { cat: "a", id: "x2", v: 2 }];
    const encodings = { x: { field: "cat" }, y: { field: "v", aggregate: "sum" } };
    expect(applyAggregationShim(encodings as any, rows)).toEqual([{ cat: "a", v_sum: 3 }]);
    expect(aggregationGroupFields(encodings as any)).toEqual(["cat"]);
    expect(aggregationGroupFields({ x: { field: "cat" }, y: { field: "v" } } as any)).toBeUndefined();
  });
  it("keeps filter versions apart, including a version field that collides with a derived column", () => {
    const rows = [
      { cat: "a", v: 1, v_sum: "2024" }, { cat: "a", v: 2, v_sum: "2024" },
      { cat: "a", v: 10, v_sum: "2025" },
    ];
    const encodings = { x: { field: "cat" }, y: { field: "v", aggregate: "sum" } };
    expect(applyAggregationShim(encodings as any, rows, ["v_sum"])).toEqual([
      { cat: "a", v_sum: "2024", v_sum_agg: 3 },
      { cat: "a", v_sum: "2025", v_sum_agg: 10 },
    ]);
    expect(aggregationGroupFields(encodings as any, ["v_sum"])).toEqual(["cat", "v_sum"]);
  });
  it("narrows unencoded multi-version options.versionFields to the first version, warns, and preserves version mark identity", () => {
    const draw = (chartType: string, values: Record<string, unknown>[], encodings: Record<string, unknown>, versionFields?: string[]) =>
      assembleNtcharts({
        data: { values },
        semantic_types: { cat: "Category", sex: "Category", v: "Quantity", year: "Year" },
        chart_spec: { chartType, encodings, baseSize: { width: 40, height: 12 } },
        options: { versionFields },
        interaction_spec: {},
      } as any);

    // Scatter Plot: multi-version narrows to first version (2024) with warning;
    // single-version inputs (2024 vs 2025) pass without warning and keep distinct versioned mark IDs.
    const scatterMulti = draw("Scatter Plot", [
      { cat: "a", v: 1, year: 2024 }, { cat: "a", v: 2, year: 2024 },
      { cat: "a", v: 10, year: 2025 },
    ], { x: { field: "cat" }, y: { field: "v", aggregate: "sum" } }, ["year"]);
    expect(scatterMulti.data.series[0].values!.map((p) => [p.x, p.y])).toEqual([["a", 3]]);
    expect(scatterMulti.data.series[0].values![0].mark?.fields.year).toBe(2024);
    expect((scatterMulti._warnings ?? []).some((w: any) => w.code === "version-filtered" && w.field === "year")).toBe(true);

    const scatter2024 = draw("Scatter Plot", [
      { cat: "a", v: 1, year: 2024 }, { cat: "a", v: 2, year: 2024 },
    ], { x: { field: "cat" }, y: { field: "v", aggregate: "sum" } }, ["year"]);
    const scatter2025 = draw("Scatter Plot", [
      { cat: "a", v: 10, year: 2025 },
    ], { x: { field: "cat" }, y: { field: "v", aggregate: "sum" } }, ["year"]);
    expect(scatter2024._warnings ?? []).toEqual([]);
    expect(scatter2025._warnings ?? []).toEqual([]);
    expect(scatter2024.data.series[0].values![0].mark?.fields.year).toBe(2024);
    expect(scatter2025.data.series[0].values![0].mark?.fields.year).toBe(2025);
    expect(scatter2024.data.series[0].values![0].mark?.id).not.toBe(scatter2025.data.series[0].values![0].mark?.id);

    // Bar Chart: mean(v) does NOT double-aggregate into mean-of-means (2.5); shows 2024's mean (1).
    const barRows = [
      { cat: "A", v: 1, year: 2024 }, { cat: "A", v: 1, year: 2024 },
      { cat: "A", v: 4, year: 2025 },
    ];
    const barPlain = draw("Bar Chart", barRows, { x: { field: "cat" }, y: { field: "v", aggregate: "mean" } });
    expect(barPlain.data.series[0].values!.map((p) => p.y)).toEqual([2]);
    const barVersioned = draw("Bar Chart", barRows, { x: { field: "cat" }, y: { field: "v", aggregate: "mean" } }, ["year"]);
    expect(barVersioned.data.series[0].values!.map((p) => p.y)).toEqual([1]);
    expect((barVersioned._warnings ?? []).some((w: any) => w.code === "version-filtered")).toBe(true);

    // Categorical Line Chart: compiles cleanly for the first version instead of failing on duplicate category 'A'.
    const lineOut = draw("Line Chart", [
      { cat: "A", v: 1, year: 2024 }, { cat: "A", v: 4, year: 2025 },
      { cat: "B", v: 2, year: 2024 }, { cat: "B", v: 6, year: 2025 },
    ], { x: { field: "cat" }, y: { field: "v", aggregate: "mean" } }, ["year"]);
    expect(lineOut.data.series[0].values!.map((p) => [p.x, p.y])).toEqual([["A", 1], ["B", 2]]);
    expect((lineOut._warnings ?? []).some((w: any) => w.code === "version-filtered")).toBe(true);

    // Pyramid Chart: does not sum across versions.
    const pyrOut = draw("Pyramid Chart", [
      { cat: "A", sex: "M", v: 10, year: 2024 }, { cat: "A", sex: "M", v: 40, year: 2025 },
      { cat: "A", sex: "F", v: 20, year: 2024 }, { cat: "A", sex: "F", v: 50, year: 2025 },
    ], { y: { field: "cat" }, x: { field: "v" }, color: { field: "sex" } }, ["year"]);
    expect(pyrOut.data.series[0].values!.map((p) => p.y)).toEqual([-10]);
    expect(pyrOut.data.series[1].values!.map((p) => p.y)).toEqual([20]);
    expect((pyrOut._warnings ?? []).some((w: any) => w.code === "version-filtered")).toBe(true);
  });
});
