import { describe, expect, it } from "vitest";
import { compileToNtSpec } from "../src/compile.js";
import { orderCategoryLabels } from "../src/ntcharts/category.js";

const compass = [
  { region: "North", revenue: 100.5 }, { region: "South", revenue: 81.6 },
  { region: "East", revenue: 121.1 }, { region: "West", revenue: 73.5 },
];
const input = (rows = compass, horizontal = false, chartType = "Bar Chart"): any => ({
  data: { values: rows }, chart_spec: { chartType, encodings: horizontal
    ? { x: { field: "revenue" }, y: { field: "region" } }
    : { x: { field: "region" }, y: { field: "revenue" } } },
});
function compare(doc: any, labels: string[], values?: number[]) {
  const text = JSON.parse(compileToNtSpec(JSON.stringify(doc)));
  const raster = JSON.parse(compileToNtSpec(JSON.stringify({ ...doc, renderer: "raster" })));
  expect(text.error).toBeUndefined(); expect(raster.error).toBeUndefined();
  const horizontal = text.spec.options?.orientation === "horizontal";
  expect(text.spec.x_axis.labels).toEqual(labels);
  const axis = raster.echarts[horizontal ? "yAxis" : "xAxis"];
  expect((Array.isArray(axis) ? axis[0] : axis).data).toEqual(labels);
  if (values) {
    expect(text.spec.data.series[0].values.map((p: any) => p.y)).toEqual(values);
    expect(raster.echarts.series[0].data.map((p: any) => typeof p === "object" ? p.value : p)).toEqual(values);
    expect(text.spec.data.series[0].values.map((p: any) => p.mark.fields.region)).toEqual(labels);
    expect(text.spec.data.series[0].values.map((p: any) => p.mark.fields.revenue)).toEqual(values);
  }
  return { text: text.spec, raster: raster.echarts };
}

describe("bar category order matches Flint ECharts", () => {
  for (const horizontal of [false, true]) {
    it(`orders compass categories with their values (${horizontal ? "horizontal" : "vertical"})`, () => {
      compare(input(compass, horizontal), ["North", "East", "South", "West"], [100.5, 121.1, 81.6, 73.5]);
    });
    it(`orders months (${horizontal ? "horizontal" : "vertical"})`, () => {
      compare(input([{region:"Mar",revenue:3},{region:"Jan",revenue:1},{region:"Feb",revenue:2}], horizontal), ["Jan","Feb","Mar"], [1,2,3]);
    });
    for (const sort of ["value-asc", "value-desc"]) it(`honors sort action ${sort}, horizontal=${horizontal}`, () => {
      const doc = input(compass, horizontal); doc.chart_spec.chartProperties = { sort };
      const descending = sort === "value-desc";
      compare(doc, descending ? ["East","North","South","West"] : ["West","South","North","East"], descending ? [121.1,100.5,81.6,73.5] : [73.5,81.6,100.5,121.1]);
    });
    it(`honors an explicit category list, horizontal=${horizontal}`, () => {
      const doc = input(compass, horizontal);
      Object.assign(doc.chart_spec.encodings[horizontal ? "y" : "x"], {sortBy:JSON.stringify(["West","North"])});
      compare(doc, ["West","North","South","East"], [73.5,100.5,81.6,121.1]);
    });
    it(`honors explicit descending measure order, horizontal=${horizontal}`, () => {
      const doc = input(compass, horizontal);
      Object.assign(doc.chart_spec.encodings[horizontal ? "y" : "x"], {sortBy:horizontal ? "x" : "y",sortOrder:"descending"});
      compare(doc, ["East","North","South","West"], [121.1,100.5,81.6,73.5]);
    });
  }
  it("orders stacks without detaching segment values or source fields", () => {
    const doc = input(compass.flatMap(r=>[{...r,quarter:"Q1"},{...r,revenue:r.revenue+10,quarter:"Q2"}]), false, "Stacked Bar Chart");
    doc.chart_spec.encodings.color = {field:"quarter"};
    const {text,raster}=compare(doc,["North","East","South","West"]);
    for (const series of text.data.series) {
      const expected=[100.5,121.1,81.6,73.5].map(v=>v+(series.name==="Q2"?10:0));
      expect(series.values.map((p:any)=>p.y)).toEqual(expected);
      expect(series.values.map((p:any)=>p.mark.fields.quarter)).toEqual(Array(4).fill(series.name));
      expect(raster.series.find((s:any)=>s.name===series.name).data).toEqual(expected);
    }
  });
  it("sorts stacks by the total measure across groups", () => {
    const doc=input([{region:"A",revenue:1,group:"Q1"},{region:"A",revenue:100,group:"Q2"},{region:"B",revenue:10,group:"Q1"},{region:"B",revenue:20,group:"Q2"}] as any,false,"Stacked Bar Chart");
    doc.chart_spec.encodings.color={field:"group"};doc.chart_spec.chartProperties={sort:"value-desc"};
    compare(doc,["A","B"]);
  });
  it("keeps unrecognized categories in encounter order", () => {
    compare(input([{region:"Zebra",revenue:3},{region:"Apple",revenue:1},{region:"Mango",revenue:2}]),["Zebra","Apple","Mango"],[3,1,2]);
  });
  it("keeps unmatched categories after the recognized sequence in both renderers", () => {
    compare(input([{region:"North",revenue:1},{region:"Central",revenue:2},{region:"East",revenue:3}]), ["North","East","Central"], [1,3,2]);
  });
  it("reverses only the explicit order when descending", () => {
    const doc=input();doc.chart_spec.encodings.x.sortBy=JSON.stringify(["West","North"]);doc.chart_spec.encodings.x.sortOrder="descending";
    compare(doc,["North","West","South","East"],[100.5,73.5,81.6,121.1]);
  });
  it("keeps tied measure totals in encounter order", () => {
    const doc=input([{region:"Zebra",revenue:3},{region:"Apple",revenue:3},{region:"Mango",revenue:2}]);doc.chart_spec.chartProperties={sort:"value-desc"};
    compare(doc,["Zebra","Apple","Mango"],[3,3,2]);
  });
  it("places categories outside a supplied ordinal sequence last without dropping them", () => {
    expect(orderCategoryLabels(["North","Central","East","Elsewhere"],["North","East","South","West"])).toEqual(["North","East","Central","Elsewhere"]);
  });
  it("orders lollipop categories through the shared bar template", () => {
    compare(input(compass,false,"Lollipop Chart"),["North","East","South","West"]);
  });
  for (const sort of ["value-asc", "value-desc"]) it(`sorts a null category by its own total (${sort})`, () => {
    const doc = input([{region:"North",revenue:5},{region:null,revenue:50},{region:"South",revenue:20}] as any);
    doc.chart_spec.chartProperties = { sort };
    const text = JSON.parse(compileToNtSpec(JSON.stringify(doc))).spec;
    const expected = sort === "value-desc" ? [50,20,5] : [5,20,50];
    expect(text.data.series[0].values.map((p: any) => p.y)).toEqual(expected);
    expect(text.x_axis.labels).toEqual(sort === "value-desc" ? ["null","South","North"] : ["North","South","null"]);
  });
});
