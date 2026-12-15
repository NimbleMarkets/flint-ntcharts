import { ntSlopeChartDef } from "./slope.js";
import { ntStripPlotDef } from "./strip.js";
import { ntComboChartDef } from "./combo.js";
import type { ChartTemplateDef } from "flint-chart/core";
import { ntBarChartDef } from "./bar.js";
import { ntStackedBarChartDef } from "./stacked-bar.js";
import { ntLineChartDef } from "./line.js";
import { ntScatterPlotDef } from "./scatter.js";
import { ntHeatmapDef } from "./heatmap.js";
import { ntCandlestickChartDef } from "./candlestick.js";
import { ntSparklineDef } from "./sparkline.js";
import { ntEcdfPlotDef } from "./ecdf.js";
import { ntConnectedScatterDef } from "./connected-scatter.js";
import { ntBubbleChartDef } from "./bubble.js";
import { ntHistogramDef } from "./histogram.js";
import { ntAreaChartDef } from "./area.js";
import { ntLollipopChartDef } from "./lollipop.js";
import { ntCalendarHeatmapDef } from "./calendar-heatmap.js";
import { ntGroupedBarChartDef } from "./grouped-bar.js";
import { ntPyramidChartDef } from "./pyramid.js";
import { ntDensityPlotDef } from "./density.js";
import { ntRangeAreaChartDef } from "./range-area.js";
import { ntStreamgraphDef } from "./streamgraph.js";
import { ntRangedDotPlotDef } from "./ranged-dot.js";
import { ntRegressionDef } from "./regression.js";
import { ntBumpChartDef } from "./bump.js";
import { ntWaterfallChartDef } from "./waterfall.js";
import { ntGanttChartDef } from "./gantt.js";
import { ntBoxplotDef } from "./boxplot.js";
import { ntBulletChartDef } from "./bullet.js";
import { ntBarTableDef } from "./bar-table.js";

const defs: ChartTemplateDef[] = [];

export function ntAllTemplateDefs(): ChartTemplateDef[] { return defs; }
export function ntGetTemplateDef(chart: string): ChartTemplateDef | undefined {
  return defs.find((d) => d.chart === chart);
}
export function ntSupportedChartTypes(): string[] { return defs.map((d) => d.chart); }
export function ntRegister(def: ChartTemplateDef): void { defs.push(def); }

ntRegister(ntBarChartDef);
ntRegister(ntStackedBarChartDef);
ntRegister(ntLineChartDef);
ntRegister(ntScatterPlotDef);
ntRegister(ntHeatmapDef);
ntRegister(ntCandlestickChartDef);
ntRegister(ntSparklineDef);
ntRegister(ntEcdfPlotDef);
ntRegister(ntConnectedScatterDef);
ntRegister(ntBubbleChartDef);
ntRegister(ntHistogramDef);
ntRegister(ntAreaChartDef);
ntRegister(ntLollipopChartDef);
ntRegister(ntCalendarHeatmapDef);

ntRegister(ntComboChartDef);

ntRegister(ntSlopeChartDef);
ntRegister(ntStripPlotDef);

ntRegister(ntGroupedBarChartDef);
ntRegister(ntPyramidChartDef);
ntRegister(ntDensityPlotDef);
ntRegister(ntRangeAreaChartDef);
ntRegister(ntStreamgraphDef);
ntRegister(ntRangedDotPlotDef);
ntRegister(ntRegressionDef);
ntRegister(ntBumpChartDef);
ntRegister(ntWaterfallChartDef);
ntRegister(ntGanttChartDef);
ntRegister(ntBoxplotDef);
ntRegister(ntBulletChartDef);
ntRegister(ntBarTableDef);
