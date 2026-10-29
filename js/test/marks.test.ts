import { describe, it, expect } from "vitest";
import { assembleNtcharts } from "../src/ntcharts/index.js";
import { markResolver } from "../src/ntcharts/marks.js";
import { assembleFixture } from "./helpers.js";

describe("semantic mark metadata", () => {
  it("preserves source fields in bar, scatter and heatmap outputs", () => {
    for (const name of ["bar-currency", "scatter", "heatmap"]) {
      const s = assembleFixture(name);
      const points = s.heat?.cells ?? s.data.series.flatMap(s => s.values ?? []);
      expect(points.length).toBeGreaterThan(0);
      expect(points.every(p => p.mark && Object.keys(p.mark.fields).length > 0)).toBe(true);
      expect(new Set(points.map(p => p.mark!.id)).size).toBe(points.length);
    }
  });
  it("keeps IDs through resizing and input reordering", () => {
    const rows = [{country:"Japan",x:1,y:2}, {country:"USA",x:3,y:4}];
    const run = (values: typeof rows, width: number) => assembleNtcharts({data:{values},chart_spec:{chartType:"Scatter Plot",baseSize:{width,height:20},encodings:{x:{field:"x"},y:{field:"y"}}}}).data.series.flatMap(s=>s.values!.map(p=>p.mark!));
    const first=run(rows,64), second=run([...rows].reverse(),100);
    expect(first.map(m=>m.id).sort()).toEqual(second.map(m=>m.id).sort());
    expect(first[0].fields.country).toBe("Japan");
  });
  it("keeps original dates and distinguishes identical observations", () => {
    const rows=[{date:"2026-01-01",v:2},{date:"2026-01-01",v:2}];
    const converted=rows.map(r=>({...r,date:1767225600000}));
    const resolve=markResolver(rows,converted);
    expect(resolve(converted[0])!.fields.date).toBe("2026-01-01");
    expect(resolve(converted[0])!.id).not.toBe(resolve(converted[1])!.id);
    resolve(converted[0])!.fields.v=99;
    expect(rows[0].v).toBe(2);
  });
  it("does not invent source fields for empty stacked bar slots", () => {
    const s=assembleNtcharts({data:{values:[{x:"A",g:"one",y:2},{x:"B",g:"two",y:3}]},chart_spec:{chartType:"Stacked Bar Chart",encodings:{x:{field:"x"},y:{field:"y"},color:{field:"g"}}}});
    const points=s.data.series.flatMap(s=>s.values!);
    expect(points.filter(p=>p.mark)).toHaveLength(2);
    expect(points.filter(p=>!p.mark).every(p=>p.y===0)).toBe(true);
  });
});
