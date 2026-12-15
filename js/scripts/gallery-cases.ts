// Emit Flint corpus ChartAssemblyInput cases as JSON sections on stdout for
// internal/gallery. By default it emits curated corpus cases across six
// thematic sections; pass --all to emit every case from supported chart types.
//
//   cd js && npx tsx scripts/gallery-cases.ts [--all]
import { TEST_GENERATORS } from "flint-chart/test-data";
import { ntSupportedChartTypes } from "../src/ntcharts/templates/index.js";
import { toAssemblyInput } from "../test/corpus-helpers.js";

interface UpstreamCase {
  title: string;
  chartType: string;
  data: Record<string, unknown>[];
  encodingMap: Record<string, { fieldID: string } | undefined>;
  chartProperties?: Record<string, unknown>;
  metadata: Record<string, { semanticType?: string } | undefined>;
}

interface GalleryCardInput {
  id: string;
  title: string;
  raw: string;
}

interface GallerySectionInput {
  id: string;
  title: string;
  desc: string;
  cards: GalleryCardInput[];
}

const CURATED: { id: string; title: string; desc: string; specs: string[] }[] = [
  {
    id: "flint12",
    title: "Flint 1.2 & range/rank chart types",
    desc: "Six newly compiled terminal chart types (Bump, Waterfall, Gantt, Boxplot, Bullet, Bar Table) alongside native dumbbell Ranged Dot Plots and multi-period Slope Charts.",
    specs: [
      "Bump Chart #0",
      "Bump Chart #6",
      "Waterfall Chart #0",
      "Waterfall Chart #2",
      "Gantt Chart #0",
      "Gantt Chart #1",
      "Boxplot #0",
      "Boxplot #10",
      "Bullet Chart #0",
      "Bullet Chart #2",
      "Bar Table #1",
      "Bar Table #6",
      "Bar Table #19",
    ],
  },
  {
    id: "new",
    title: "Flint 1.1 chart types",
    desc: "Seven Flint 1.1 chart types drawn natively in the terminal (Grouped Bar, Pyramid, Density, Range Area, Streamgraph, Ranged Dot, Regression).",
    specs: [
      "Grouped Bar Chart #0",
      "Grouped Bar Chart #13",
      "Grouped Bar Chart #15",
      "Pyramid Chart #0",
      "Pyramid Chart #5",
      "Density Plot #1",
      "Density Plot #5",
      "Range Area Chart #1",
      "Range Area Chart #6",
      "Streamgraph #0",
      "Ranged Dot Plot #1",
      "Regression #0",
      "Regression #6",
      "Regression #9",
    ],
  },
  {
    id: "bars",
    title: "Bars and histograms",
    desc: "Calendar and stride tick labels, value labels, horizontal bars for long names, negative bars, merged facets, gapless stacks, and declined requests.",
    specs: [
      "Bar Chart #9",
      "Bar Chart #12",
      "Bar Chart #15",
      "Bar Chart #19",
      "Bar Chart #20",
      "Bar Chart #21",
      "Bar Chart #22",
      "Bar Chart #16",
      "Stacked Bar Chart #5",
      "Stacked Bar Chart #11",
      "Lollipop Chart #4",
      "Histogram #0",
      "Histogram #3",
    ],
  },
  {
    id: "lines",
    title: "Lines, areas and sparklines",
    desc: "Nice value ticks, date slots for regular series, legends and titles, and sparklines resampled across the chart width.",
    specs: [
      "Line Chart #18",
      "Line Chart #19",
      "Line Chart #20",
      "Area Chart #12",
      "Area Chart #13",
      "Sparkline #0",
      "Sparkline #7",
      "ECDF Plot #1",
      "Slope Chart #0",
      "Slope Chart #10",
      "Slope Chart #11",
    ],
  },
  {
    id: "points",
    title: "Scatter and point charts",
    desc: "Series symbols, zero lines, nice ticks, transposed categorical Y, declined N×N, and continuous raster X axes.",
    specs: [
      "Scatter Plot #26",
      "Scatter Plot #27",
      "Scatter Plot #19",
      "Scatter Plot #22",
      "Connected Scatter Plot #3",
      "Connected Scatter Plot #8",
      "Strip Plot #3",
    ],
  },
  {
    id: "grids",
    title: "Heatmaps, candlesticks and combo",
    desc: "Colour ramps, attached block candle wicks, nice ticks on both combo axes, and declined faceted candlesticks.",
    specs: [
      "Heatmap #9",
      "Calendar Heatmap #0",
      "Candlestick Chart #0",
      "Candlestick Chart #3",
      "Combo Chart #0",
    ],
  },
];

const generators = TEST_GENERATORS as Record<string, (() => UpstreamCase[]) | undefined>;

function lookupGenerator(chartType: string): (() => UpstreamCase[]) | undefined {
  return generators[chartType === "Combo Chart" ? "Chart.js: Combo *" : chartType];
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

const fullCorpus = process.argv.includes("--all");
const sections: GallerySectionInput[] = [];

if (fullCorpus) {
  for (const chartType of ntSupportedChartTypes()) {
    const gen = lookupGenerator(chartType);
    if (!gen) continue;
    const list = gen();
    const cards: GalleryCardInput[] = list.map((item, idx) => ({
      id: `${chartType} #${idx}`,
      title: `${chartType} #${idx} · ${item.title}`,
      raw: JSON.stringify(toAssemblyInput(item as never)),
    }));
    sections.push({
      id: `corpus-${slugify(chartType)}`,
      title: `${chartType} (${cards.length})`,
      desc: `All upstream Flint test-data cases for ${chartType}.`,
      cards,
    });
  }
} else {
  const cache = new Map<string, UpstreamCase[]>();
  for (const sec of CURATED) {
    const cards: GalleryCardInput[] = [];
    for (const spec of sec.specs) {
      const m = /^(.+) #(\d+)$/.exec(spec);
      if (!m) throw new Error(`invalid curated spec id: ${spec}`);
      const [, chartType, idxStr] = m;
      const idx = Number(idxStr);
      let list = cache.get(chartType);
      if (!list) {
        const gen = lookupGenerator(chartType);
        if (!gen) continue;
        list = gen();
        cache.set(chartType, list);
      }
      const item = list[idx];
      if (!item) continue;
      cards.push({
        id: spec,
        title: `${chartType} · ${item.title}`,
        raw: JSON.stringify(toAssemblyInput(item as never)),
      });
    }
    sections.push({
      id: sec.id,
      title: sec.title,
      desc: sec.desc,
      cards,
    });
  }
}

process.stdout.write(JSON.stringify(sections) + "\n");
