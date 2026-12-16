import { describe, it, expect } from "vitest";
import { resolveBaseSizeShim, deriveStretchCapsShim, applyAggregationShim, aggregationGroupFields } from "../src/ntcharts/shims.js";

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
});
