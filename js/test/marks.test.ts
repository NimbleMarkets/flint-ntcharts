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
  it("describes an aggregated bar by its group, not by a contributing row", () => {
    const orders = [
      {region:"North",order_id:"o1",date:"2026-01-01",revenue:10},
      {region:"South",order_id:"o2",date:"2026-01-02",revenue:5},
      {region:"North",order_id:"o3",date:"2026-01-03",revenue:20},
    ];
    const run = (values: typeof orders) => assembleNtcharts({data:{values},chart_spec:{chartType:"Bar Chart",
      encodings:{x:{field:"region"},y:{field:"revenue",aggregate:"sum"}}}} as any).data.series[0].values!.map(p=>p.mark!);
    const marks = run(orders);
    expect(marks.map(m=>m.fields)).toEqual([{region:"North",revenue_sum:30},{region:"South",revenue_sum:5}]);
    // Neither the row order nor a changed total gives the bar a new identity.
    const later = run([...orders].reverse().map(o=>({...o,revenue:o.revenue+1})));
    const id = (ms: typeof marks, region: string) => ms.find(m=>m.fields.region===region)!.id;
    expect(id(later,"North")).toBe(id(marks,"North"));
    expect(id(later,"South")).toBe(id(marks,"South"));
    expect(id(marks,"North")).not.toBe(id(marks,"South"));
  });
  it("keeps IDs short however wide the row", () => {
    const row = Object.fromEntries(Array.from({length:200},(_,i)=>[`field_${i}`,"x".repeat(50)]));
    const resolve = markResolver([row],[row]);
    expect(resolve(row)!.id.length).toBeLessThan(32);
    expect(resolve(row)!.fields).toEqual(row);
  });
  it("does no work until a mark is asked for", () => {
    let reads = 0;
    const row = Object.defineProperty({} as Record<string, unknown>, "v", { enumerable: true, get: () => { reads++; return 1; } });
    const resolve = markResolver([row],[row]);
    expect(reads).toBe(0);
    expect(resolve(row)!.fields).toEqual({v:1});
    expect(reads).toBeGreaterThan(0);
  });
});
