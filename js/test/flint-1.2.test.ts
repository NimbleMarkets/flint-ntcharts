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

  it("supports encoding-level colors, inline scheme stops, reverse, domain, bins, and skewed diverging classes", () => {
    // Encoding-local colors + reverse
    const bars = assembleNtcharts({
      data: {
        values: [
          { q: "Q1", res: "Win", n: 10 },
          { q: "Q1", res: "Loss", n: 4 },
        ],
      },
      chart_spec: {
        chartType: "Stacked Bar Chart",
        encodings: {
          x: "q",
          y: "n",
          color: { field: "res", colors: { Win: "#2a9d8f" }, scheme: ["#111111", "#eeeeee"], reverse: true },
        },
      },
    } as any);
    const byName = Object.fromEntries(bars.data.series.map((s) => [s.name, s.color]));
    expect(byName.Win).toBe("#2a9d8f");
    expect(byName.Loss).toBe("#eeeeee");

    // Stepped heatmap with explicit bins & domain
    const stepped = assembleNtcharts({
      data: {
        values: [
          { r: "A", c: "1", z: 5 },
          { r: "A", c: "2", z: 25 },
          { r: "A", c: "3", z: 45 },
          { r: "A", c: "4", z: 85 },
        ],
      },
      chart_spec: {
        chartType: "Heatmap",
        encodings: {
          x: "c",
          y: "r",
          color: { field: "z", scheme: ["#003366", "#ffcc00"], domain: [0, 100], bins: 4 },
        },
      },
    } as any);
    expect(stepped.heat?.min_value).toBe(0);
    expect(stepped.heat?.max_value).toBe(100);
    expect(stepped.heat?.breaks).toHaveLength(3);
    expect(stepped.theme?.gradient).toHaveLength(4);

    // Auto-classed badly skewed diverging heatmap (> 3x 95th percentile outlier)
    const skewedRows = [
      ...Array.from({ length: 19 }, (_, i) => ({ r: "A", c: String(i), d: (i % 5) - 2 })),
      { r: "A", c: "19", d: 120 },
    ];
    const skewed = assembleNtcharts({
      data: { values: skewedRows },
      chart_spec: {
        chartType: "Heatmap",
        encodings: { x: "c", y: "r", color: { field: "d", scheme: "redblue", mid: 0 } },
      },
    } as any);
    expect(skewed.heat?.breaks?.length).toBeGreaterThanOrEqual(2);
  });

  it("applies field_display_names, encoding title/axis/labels overrides, and options.locale", () => {
    const out = assembleNtcharts({
      data: {
        values: [
          { mon: "Okt", rev_usd: 30 },
          { mon: "Jan", rev_usd: 10 },
          { mon: "Mär", rev_usd: 20 },
        ],
      },
      semantic_types: { mon: "Month", rev_usd: "Revenue" },
      field_display_names: { rev_usd: "Revenue (USD)" },
      options: { locale: "de-DE" },
      chart_spec: {
        chartType: "Bar Chart",
        encodings: {
          x: { field: "mon", title: null, labels: false },
          y: { field: "rev_usd" },
        },
      },
    } as any);
    expect(out.x_axis?.labels).toEqual(["Jan", "Mär", "Okt"]);
    expect(out.x_axis?.title).toBeUndefined();
    expect(out.x_axis?.show_labels).toBe(false);
    expect(out.y_axis?.title).toBe("Revenue (USD)");
  });

  it("grounds Flint 1.2 house themes, editorial label/source chrome, and declarative updates", () => {
    const line = assembleNtcharts({
      data: {
        values: [
          { yr: "2022", s: "Alpha", v: 12 },
          { yr: "2023", s: "Alpha", v: 18 },
          { yr: "2022", s: "Beta", v: 15 },
          { yr: "2023", s: "Beta", v: 11 },
        ],
      },
      theme_spec: "nyt",
      chart_spec: {
        chartType: "Line Chart",
        title: "Alpha overtakes Beta",
        label: "Figure 2",
        source: "Source: Annual Survey",
        encodings: { x: "yr", y: "v", color: "s" },
      },
      updates: [
        { id: "goal-line", ops: [{ op: "annotate-reference", value: { axis: "y", value: 16, text: "Target" } }] },
        { id: "note-1", ops: [{ op: "annotate-text", targets: [], value: { text: "Peak" } }] },
      ],
    } as any);
    expect(line.options?.legend_position).toBe("series-end");
    expect(line.references).toEqual([{ axis: "y", value: 16, label: "Target" }]);
    expect(line._frame).toEqual({ label: "Figure 2", source: "Source: Annual Survey" });
    expect((line._warnings ?? []).map((w) => w.code)).toContain("updates-not-compiled");

    // Initial set-style emphasis compiles to highlight_ids
    const bars = assembleNtcharts({
      data: { values: [{ country: "Japan", gdp: 4.2 }, { country: "Germany", gdp: 4.5 }] },
      theme_spec: "bbc",
      chart_spec: {
        chartType: "Bar Chart",
        encodings: { x: "country", y: "gdp" },
      },
      updates: [
        {
          id: "focus-jp",
          ops: [{ op: "set-style", targets: [{ select: { key: { country: "Japan" } } }], value: { state: "emphasized" } }],
        },
      ],
    } as any);
    expect(bars._frame?.bottom_rule).toBe(true);
    expect(bars._frame?.highlight_ids).toHaveLength(1);
    expect(bars._frame?.highlight_ids?.[0]).toBe(bars.data.series[0].values?.[0].mark?.id);
  });

  it("compiles Bump, Waterfall, Gantt, Boxplot, Bullet, Bar Table, and dumbbell Ranged Dot Plot", () => {
    const bump = assembleNtcharts({
      data: {
        values: [
          { yr: "2023", team: "A", rank: 2 },
          { yr: "2024", team: "A", rank: 1 },
          { yr: "2023", team: "B", rank: 1 },
          { yr: "2024", team: "B", rank: 2 },
        ],
      },
      semantic_types: { rank: "Rank" },
      chart_spec: { chartType: "Bump Chart", encodings: { x: "yr", y: "rank", color: "team" } },
    } as any);
    expect(bump.type).toBe("line");
    expect(bump.y_axis?.reverse).toBe(true);
    expect(bump.options?.nice_ticks).toBe(true);
    expect([bump.y_axis?.min, bump.y_axis?.max]).toEqual([1, 2]);

    const wf = assembleNtcharts({
      data: {
        values: [
          { step: "Start", amt: 100 },
          { step: "Product", amt: 40 },
          { step: "Churn", amt: -15 },
          { step: "End", amt: 125 },
        ],
      },
      chart_spec: { chartType: "Waterfall Chart", encodings: { x: "step", y: "amt" } },
    } as any);
    expect(wf.type).toBe("bar");
    expect(wf.data.series.map((s) => s.name).sort()).toEqual(["Decrease", "Increase", "Total"]);

    const gantt = assembleNtcharts({
      data: {
        values: [
          { task: "Design", start: "2026-01-01", end: "2026-01-15", phase: "Plan" },
          { task: "Build", start: "2026-01-10", end: "2026-02-05", phase: "Exec" },
        ],
      },
      chart_spec: { chartType: "Gantt Chart", encodings: { y: "task", x: "start", x2: "end", color: "phase" } },
    } as any);
    expect(gantt.type).toBe("bar");
    expect(gantt.options?.orientation).toBe("horizontal");
    expect(gantt.y_axis?.format?.kind).toBe("time");

    const box = assembleNtcharts({
      data: {
        values: [10, 12, 15, 18, 22, 30].map((v) => ({ grp: "G1", val: v })),
      },
      chart_spec: { chartType: "Boxplot", encodings: { x: "grp", y: "val" } },
    } as any);
    const bp = box.data.series[0].values?.[0];
    expect(bp?.low).toBe(10);
    expect(bp?.high).toBe(30);
    expect(bp?.y0).toBeLessThan(bp!.mid!);
    expect(bp?.mid).toBeLessThan(bp!.y);

    const bullet = assembleNtcharts({
      data: {
        values: [
          { kpi: "Revenue", actual: 275, target: 250 },
          { kpi: "Profit", actual: 85, target: 100 },
        ],
      },
      chart_spec: { chartType: "Bullet Chart", encodings: { y: "kpi", x: "actual", goal: "target" } },
    } as any);
    expect(bullet.options?.orientation).toBe("horizontal");
    expect(bullet.references).toEqual([
      { axis: "y", category: "Revenue", value: 250 },
      { axis: "y", category: "Profit", value: 100 },
    ]);

    const barTable = assembleNtcharts({
      data: {
        values: ["A", "B", "C", "D", "E", "F"].map((c, i) => ({ cat: c, rev: (6 - i) * 10 })),
      },
      semantic_types: { rev: "Revenue" },
      chart_spec: {
        chartType: "Bar Table",
        encodings: { y: "cat", x: "rev" },
        chartProperties: { maxRows: 4 },
      },
    } as any);
    expect(barTable.x_axis?.labels).toEqual(["A", "B", "C", "Others"]);
    expect(barTable.data.series[0].values?.map((p) => p.y)).toEqual([60, 50, 40, 60]);

    const bumpQuad = assembleNtcharts({
      data: {
        values: [2012, 2016, 2020, 2024].flatMap((yr, i) => [
          { yr, country: "US", rank: 1 },
          { yr, country: "UK", rank: i + 2 },
        ]),
      },
      semantic_types: { yr: "Year", country: "Country", rank: "Rank" },
      chart_spec: { chartType: "Bump Chart", encodings: { x: "yr", y: "rank", color: "country" } },
    } as any);
    expect(bumpQuad.x_axis?.tick_labels).toEqual(["2012", "2016", "2020", "2024"]);

    const barTableMany = assembleNtcharts({
      data: {
        values: Array.from({ length: 40 }, (_, i) => ({ emp: `E${i + 1}`, sales: 100 - i })),
      },
      semantic_types: { sales: "Amount" },
      chart_spec: { chartType: "Bar Table", encodings: { y: "emp", x: "sales" } },
    } as any);
    expect(barTableMany.x_axis?.labels?.slice(-1)[0]).toBe("Others");
    expect((barTableMany._warnings ?? []).map((w) => w.code)).not.toContain("overflow");

    const rangedDot = assembleNtcharts({
      data: {
        values: [
          { dept: "Eng", yr: "2020", score: 62 },
          { dept: "Eng", yr: "2025", score: 88 },
        ],
      },
      chart_spec: { chartType: "Ranged Dot Plot", encodings: { y: "dept", x: "score", color: "yr" } },
    } as any);
    expect(rangedDot.options?.orientation).toBe("horizontal");
    expect(rangedDot.data.series[0].values?.[0]).toMatchObject({
      y0: 62,
      y: 88,
      start_symbol: "○",
      end_symbol: "•",
      mark: { fields: { dept: "Eng", "2020": 62, "2025": 88 } },
    });
    expect((rangedDot._warnings ?? []).map((w) => w.code)).not.toContain("chart-type-approximated");
  });
});

describe("terminal chart semantics", () => {
  const make = (chartType: string, values: object[], encodings: object, chartProperties = {}, updates: object[] = []) =>
    assembleNtcharts({ data: { values }, semantic_types: { v: "Amount" }, chart_spec: { chartType, encodings, chartProperties }, updates } as any);

  it("treats typed waterfall steps as authoritative", () => {
    const out = make("Waterfall Chart", [
      { step: "A", v: 100, kind: "start" },
      { step: "B", v: -20, kind: "delta" },
      { step: "C", v: 999, kind: "subtotal" },
      { step: "D", v: 45, kind: "absolute" },
      { step: "E", v: 5, kind: "delta" },
      { step: "F", v: 0, kind: "end" },
    ], { x: "step", y: "v", color: "kind" }, { totals: "none" });
    expect(Object.fromEntries(out.data.series.flatMap(s => s.values!.map(p => [p.x, [p.y0, p.y]]))))
      .toEqual({ A: [0, 100], B: [100, 80], C: [0, 80], D: [0, 45], E: [45, 50], F: [0, 50] });
  });

  it("does not infer a closing total for an explicit delta", () => {
    const out = make("Waterfall Chart", [{ k: "A", v: 20, type: "start" }, { k: "B", v: 20, type: "delta" }],
      { x: "k", y: "v" });
    expect(out.data.series.flatMap(s => s.values!).find(p => p.x === "B")).toMatchObject({ y0: 20, y: 40 });
  });

  it("gives the goal binding precedence and reports unsupported targeted rules", () => {
    const out = make("Bullet Chart", [{ k: "A", v: 10, g: 11, t: 12 }], { y: "k", x: "v", goal: "g", target: "t" },
      {}, [{ op: "annotate-reference", targets: [{ select: { key: { k: "A" } } }], value: { x: 15 } }]);
    expect(out.references).toEqual([{ axis: "y", category: "A", value: 11 }]);
    expect(out._warnings?.some(w => w.code === "updates-not-compiled")).toBe(true);
  });

  it("preserves per-row targets across named reference replacement and clearing", () => {
    const ref = (name: string, value: unknown) => ({ op: "annotate-reference", name, value });
    const out = make("Bullet Chart", [{ k: "A", v: 10, t: 15 }, { k: "B", v: 13, t: null }],
      { y: "k", x: "v", target: "t" }, {}, [
        ref("limit", { x: 11 }), ref("remove", { x: 8 }), ref("limit", { x: 12, text: "Goal" }), ref("remove", null),
      ]);
    expect(out.references).toEqual([{ axis: "y", category: "A", value: 15 }, { axis: "y", value: 12, label: "Goal" }]);
  });

  it.each(["Bullet Chart", "Bar Table", "Waterfall Chart"])("%s selects combined measures", chart => {
    const values = [{ k: "A", v: 20, t: 23 }, { k: "A", v: 30, t: 31 }, { k: "B", v: 80, t: 55 }];
    const enc = chart === "Waterfall Chart" ? { x: "k", y: "v" } : { y: "k", x: "v", ...(chart === "Bullet Chart" ? { goal: "t" } : {}) };
    const point = () => make(chart, values, enc).data.series.flatMap(s => s.values!).find(p => p.x === "A" && p.mark)!;
    const first = point();
    expect(first.mark?.fields).toEqual({ k: "A", v: 50, ...(chart === "Bullet Chart" ? { t: 54 } : {}) });
    values[0].v++;
    expect(point().mark?.id).toBe(first.mark?.id);
  });

  it("uses the aggregated value field for both bars and selection", () => {
    const values = [{ k: "A", v: 10 }, { k: "B", v: 20 }, { k: "A", v: 30 }];
    const out = make("Bar Table", values, { y: "k", x: { field: "v", aggregate: "sum" } });
    expect(out.data.series[0].values![0]).toMatchObject({ y: 40, mark: { fields: { k: "A", v_sum: 40 } } });
    const count = make("Bar Table", values, { y: "k", x: { aggregate: "count" } });
    expect(count.data.series[0].values![0]).toMatchObject({ y: 2, mark: { fields: { k: "A", _count: 2 } } });
  });

  it("retains pre-aggregated counts when ranking table rows", () => {
    const out = make("Bar Table", [{ k: "A", v: 1 }, { k: "B", v: 2 }, { k: "A", v: 3 }],
      { y: "k", x: { field: "v", aggregate: "count" } });
    expect(out.x_axis?.tick_labels).toEqual(["A (67%)", "B (33%)"]);
    expect(out.data.series[0].values![0]).toMatchObject({ y: 2, mark: { fields: { k: "A", v_count: 2 } } });
  });

  it("preserves category identities when counting the grouping field itself", () => {
    const values = [{ k: "A" }, { k: "A" }, { k: "B" }, { k: "C" }];
    const out = make("Bar Table", values, { y: "k", x: { field: "k", aggregate: "count" } });
    expect(out.x_axis?.labels).toEqual(["A", "B", "C"]);
    expect(out.x_axis?.tick_labels).toEqual(["A (50%)", "B (25%)", "C (25%)"]);
    const pts = out.data.series[0].values!;
    expect(pts.map(p => ({ x: p.x, y: p.y }))).toEqual([
      { x: "A", y: 2 },
      { x: "B", y: 1 },
      { x: "C", y: 1 },
    ]);
    const ids = pts.map(p => p.mark?.id);
    expect(new Set(ids).size).toBe(3);
  });

  it("keeps distinct aggregates on the same source field independent of encoding key order", () => {
    const values = [{ k: "A", v: 10 }, { k: "A", v: 30 }, { k: "B", v: 20 }];
    const out1 = make("Bullet Chart", values, {
      y: "k",
      x: { field: "v", aggregate: "sum" },
      goal: { field: "v", aggregate: "mean" },
    });
    const out2 = make("Bullet Chart", values, {
      goal: { field: "v", aggregate: "mean" },
      x: { field: "v", aggregate: "sum" },
      y: "k",
    });
    expect(JSON.stringify(out1)).toBe(JSON.stringify(out2));
    expect(out1.references).toEqual([
      { axis: "y", category: "A", value: 20 },
      { axis: "y", category: "B", value: 20 },
    ]);
    const barValues = new Map(
      out1.data.series.flatMap(s => s.values!).filter(p => p.y > 0).map(p => [p.x, p.y]),
    );
    expect(barValues.get("A")).toBe(40);
    expect(barValues.get("B")).toBe(20);
  });

  it("does not fabricate zero measurements or attained goals from missing values", () => {
    // Bullet: missing target gets neutral status, never green Meets target.
    const bullet = make(
      "Bullet Chart",
      [{ metric: "Quota", sales: 10, target: 15 }, { metric: "Sales", sales: 13, target: null }],
      { y: "metric", x: "sales", target: "target" },
    );
    const seriesByName = new Map(bullet.data.series.map(s => [s.name, s]));
    expect(seriesByName.has("Meets target")).toBe(false);
    expect(seriesByName.get("Below target")?.values?.find(p => p.x === "Quota")?.y).toBe(10);
    expect(seriesByName.get("No target")?.color).toBe("#7f8c8d");
    expect(seriesByName.get("No target")?.values?.find(p => p.x === "Sales")?.y).toBe(13);

    // Ranged Dot: null Women value is omitted rather than coerced to 0, and a sole Men value draws ○.
    const rangedNull = make(
      "Ranged Dot Plot",
      [
        { role: "Complete", group: "Men", pay: 40 },
        { role: "Complete", group: "Women", pay: 35 },
        { role: "NullSecond", group: "Men", pay: 30 },
        { role: "NullSecond", group: "Women", pay: null },
        { role: "OnlyFirst", group: "Men", pay: 15 },
      ],
      { y: "role", x: "pay", color: "group" },
    );
    const pts = new Map(rangedNull.data.series[0].values!.map(p => [p.x, p]));
    expect(pts.get("NullSecond")).toMatchObject({
      y0: 30,
      y: 30,
      start_symbol: "○",
      end_symbol: "○",
      mark: { fields: { role: "NullSecond", Men: 30 } },
    });
    expect(pts.get("OnlyFirst")).toMatchObject({
      y0: 15,
      y: 15,
      start_symbol: "○",
      end_symbol: "○",
      mark: { fields: { role: "OnlyFirst", Men: 15 } },
    });

    // Boxplot: [10, 20, 30, null] ignores null and computes median 20.
    const box = make(
      "Boxplot",
      [{ g: "A", v: 10 }, { g: "A", v: 20 }, { g: "A", v: 30 }, { g: "A", v: null }, { g: "A", v: "" }],
      { x: "g", y: "v" },
    );
    expect(box.data.series[0].values![0]).toMatchObject({
      x: "A",
      low: 10,
      y0: 15,
      mid: 20,
      y: 25,
      high: 30,
    });
  });

  it("preserves per-color-group contributions in Bar Table and declines non-additive mixed groups", () => {
    const values = [
      { Category: "A", Region: "East", Value: 10 },
      { Category: "A", Region: "West", Value: 90 },
      { Category: "B", Region: "West", Value: 20 },
    ];
    const out = assembleNtcharts({
      data: { values },
      semantic_types: { Value: "Amount" },
      chart_spec: {
        chartType: "Bar Table",
        encodings: { y: "Category", x: "Value", color: "Region" } as any,
      },
    });
    expect(out.options?.stacked).toBe(true);
    expect(out.x_axis?.labels).toEqual(["A", "B"]);
    expect(out.x_axis?.tick_labels).toEqual(["A (83%)", "B (17%)"]);
    const east = out.data.series.find(s => s.name === "East")!;
    const west = out.data.series.find(s => s.name === "West")!;
    expect(east.values!.map(p => ({ x: p.x, y: p.y }))).toEqual([
      { x: "A", y: 10 },
      { x: "B", y: 0 },
    ]);
    expect(west.values!.map(p => ({ x: p.x, y: p.y }))).toEqual([
      { x: "A", y: 90 },
      { x: "B", y: 20 },
    ]);

    // Also works when Value is untyped Number (one row per Category × Region).
    const untyped = make("Bar Table", values, { y: "Category", x: "Value", color: "Region" });
    expect(untyped.options?.stacked).toBe(true);
    expect(untyped.data.series.find(s => s.name === "East")!.values![0].y).toBe(10);
    expect(untyped.data.series.find(s => s.name === "West")!.values![0].y).toBe(90);

    expect(() =>
      assembleNtcharts({
        data: { values },
        semantic_types: { Value: { semanticType: "Temperature", unit: "C" } },
        chart_spec: {
          chartType: "Bar Table",
          encodings: { y: { field: "Category" }, x: { field: "Value" }, color: { field: "Region" } },
        },
      }),
    ).toThrow(/non-additive/);
  });

  it("preserves per-color-group contributions in Bullet Chart and declines non-additive mixed groups", () => {
    const values = [
      { Category: "A", Region: "East", Sales: 10, Goal: 5 },
      { Category: "A", Region: "West", Sales: 90, Goal: 50 },
      { Category: "B", Region: "West", Sales: 15, Goal: 12 },
    ];
    const out = assembleNtcharts({
      data: { values },
      semantic_types: { Sales: "Amount", Goal: "Amount" } as any,
      chart_spec: {
        chartType: "Bullet Chart",
        encodings: { y: "Category", x: "Sales", goal: "Goal", color: "Region" } as any,
      },
    });
    expect(out.options?.stacked).toBe(true);
    expect(out.references).toEqual([
      { axis: "y", category: "A", value: 55 },
      { axis: "y", category: "B", value: 12 },
    ]);
    const east = out.data.series.find(s => s.name === "East")!;
    const west = out.data.series.find(s => s.name === "West")!;
    expect(east.values!.map(p => ({ x: p.x, y: p.y }))).toEqual([
      { x: "A", y: 10 },
      { x: "B", y: 0 },
    ]);
    expect(west.values!.map(p => ({ x: p.x, y: p.y }))).toEqual([
      { x: "A", y: 90 },
      { x: "B", y: 15 },
    ]);

    expect(() =>
      assembleNtcharts({
        data: { values },
        semantic_types: { Sales: { semanticType: "Temperature", unit: "C" } },
        chart_spec: {
          chartType: "Bullet Chart",
          encodings: { y: "Category", x: "Sales", goal: "Goal", color: "Region" } as any,
        },
      }),
    ).toThrow(/non-additive/);
  });

  it("skips missing non-restating Waterfall steps with a warning while keeping missing-value end/subtotal steps", () => {
    const out = make(
      "Waterfall Chart",
      [
        { k: "A", v: 100, type: "start" },
        { k: "B", v: null, type: "absolute" },
        { k: "C", v: 10, type: "delta" },
        { k: "S", v: null, type: "subtotal" },
        { k: "E", v: null, type: "delta" },
        { k: "D", v: null, type: "end" },
      ],
      { x: "k", y: "v", color: "type" },
    );
    expect(out.x_axis?.labels).toEqual(["A", "C", "S", "D"]);
    const spans = Object.fromEntries(out.data.series.flatMap(s => s.values!.map(p => [p.x, [p.y0, p.y]])));
    expect(spans).toEqual({
      A: [0, 100],
      C: [100, 110],
      S: [0, 110],
      D: [0, 110],
    });
    expect(out._warnings?.some(w => w.code === "missing-waterfall-value")).toBe(true);
  });

  it.each(["max", "min", "median"] as const)(
    "does not sum omitted categories into Others or print percentage shares for non-additive %s Bar Table",
    agg => {
      const values = [
        { k: "B", v: 50 },
        { k: "E", v: 25 },
        { k: "A", v: 20 },
        { k: "C", v: 10 },
      ];
      const out = make("Bar Table", values, { y: "k", x: { field: "v", aggregate: agg } }, { maxRows: 2 });
      expect(out.x_axis?.labels).toEqual(["B", "E"]);
      expect(out.x_axis?.labels).not.toContain("Others");
      expect(out.x_axis?.tick_labels).toBeUndefined();
      expect(out.data.series[0].values!.map(p => ({ x: p.x, y: p.y }))).toEqual([
        { x: "B", y: 50 },
        { x: "E", y: 25 },
      ]);
      expect(out._warnings?.some(w => w.code === "overflow")).toBe(true);
    },
  );

  it("unpins y_axis.min when a mixed-sign Bullet category has negative and positive color segments", () => {
    const out = assembleNtcharts({
      data: {
        values: [
          { Category: "A", Region: "East", Sales: -10, Goal: 70 },
          { Category: "A", Region: "West", Sales: 90, Goal: 0 },
        ],
      },
      semantic_types: { Sales: "Amount", Goal: "Amount" } as any,
      chart_spec: {
        chartType: "Bullet Chart",
        encodings: { y: "Category", x: "Sales", goal: "Goal", color: "Region" } as any,
      },
    });
    expect(out.y_axis?.min).toBeUndefined();
    expect(out.data.series.find(s => s.name === "East")?.values?.[0].y).toBe(-10);
    expect(out.data.series.find(s => s.name === "West")?.values?.[0].y).toBe(90);
  });

  it("preserves Waterfall step types across explicit aggregation for both implicit type columns and explicit bindings", () => {
    const rows = [
      { Step: "A", Type: "start", Value: 60 },
      { Step: "A", Type: "start", Value: 40 },
      { Step: "B", Type: "absolute", Value: 20 },
      { Step: "B", Type: "absolute", Value: 25 },
      { Step: "C", Type: "delta", Value: 10 },
      { Step: "D", Type: "end", Value: 0 },
    ];
    const implicitOut = assembleNtcharts({
      data: { values: rows },
      semantic_types: { Value: "Amount" } as any,
      chart_spec: {
        chartType: "Waterfall Chart",
        encodings: { x: "Step", y: { field: "Value", aggregate: "sum" } } as any,
      },
    });
    const colorBoundOut = assembleNtcharts({
      data: { values: rows },
      semantic_types: { Value: "Amount" } as any,
      chart_spec: {
        chartType: "Waterfall Chart",
        encodings: { x: "Step", y: { field: "Value", aggregate: "sum" }, color: "Type" } as any,
      },
    });
    const spansOf = (spec: typeof implicitOut) =>
      Object.fromEntries(spec.data.series.flatMap(s => s.values!.map(p => [p.x, [p.y0, p.y]])));
    expect(spansOf(implicitOut)).toEqual({
      A: [0, 100],
      B: [0, 45],
      C: [45, 55],
      D: [0, 55],
    });
    expect(spansOf(colorBoundOut)).toEqual(spansOf(implicitOut));
  });

  it("keeps omitted rows in the share denominator", () => {
    const values = [{ k: "A", v: 50 }, { k: "B", v: 30 }, { k: "C", v: 20 }];
    const table = (props: object) => make("Bar Table", values, { y: "k", x: "v" }, { maxRows: 2, ...props });
    expect(table({ othersRollup: false }).x_axis?.tick_labels).toEqual(["A (50%)", "B (30%)"]);
    expect(table({}).x_axis?.tick_labels).toEqual(["A (50%)", "Others (50%)"]);
    expect(table({ showPercent: false }).x_axis?.tick_labels).toBeUndefined();
  });

  it("requires an end date for temporal tasks and preserves numeric durations", () => {
    const task = (start: unknown) => make("Gantt Chart", [{ task: "A", start }], { y: "task", x: "start" });
    expect(() => task("2026-01-01")).toThrow(/end date/);
    expect(task(5).data.series[0].values![0]).toMatchObject({ y0: 0, y: 5 });
  });

  it.each([2, 4, 6, 7])("uses exactly %i bins with skewed diverging data", bins => {
    const values = Array.from({ length: 20 }, (_, i) => ({ r: String(i % 4), c: String(Math.floor(i / 4)), z: i === 19 ? 120 : i % 5 - 2 }));
    const out = make("Heatmap", values, { x: "c", y: "r", color: { field: "z", scheme: "redblue", mid: 0, bins } });
    const heat = out.heat!;
    expect(out.theme?.gradient).toHaveLength(bins);
    expect(heat.breaks).toHaveLength(bins - 1);
    expect(heat.breaks).toContain(0);
    expect(heat.breaks!.every((v, i, a) => i === 0 || v > a[i - 1])).toBe(true);
  });
});
