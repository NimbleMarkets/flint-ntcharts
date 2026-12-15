// ntcharts-spec v1 wire types. Mirrors github.com/NimbleMarkets/ntcharts/v2/spec
// (branch `spec`). Field names are the Go structs' json tags. Optional fields
// use undefined (never null) so JSON.stringify omits them, matching omitzero.

export interface NtFormat {
  kind?: "number" | "percent" | "currency" | "si" | "time";
  precision?: number;
  currency?: string;
  layout?: string; // Go time layout
}

export interface NtXAxis {
  title?: string;
  type?: "category" | "time" | "value";
  labels?: string[];
  /** Text drawn under each category in place of `labels`; "" draws nothing. */
  tick_labels?: string[];
  format?: NtFormat;
  scale?: "linear" | "log";
  min?: number;
  max?: number;
  reverse?: boolean;
  show?: boolean;
  show_labels?: boolean;
}

export interface NtYAxis {
  title?: string;
  min?: number;
  max?: number;
  labels?: string[]; // added for heatmap row labels (Task 5)
  format?: NtFormat;
  scale?: "linear" | "log";
  reverse?: boolean;
  show?: boolean;
  show_labels?: boolean;
}

export interface NtMark { id: string; fields: Record<string, unknown>; }

export interface NtDataPoint {
  mark?: NtMark;
  x?: unknown; // string | number | RFC3339 string | ms-since-epoch
  y0?: number;
  y: number;
  low?: number;
  mid?: number;
  high?: number;
  start_symbol?: string;
  end_symbol?: string;
  size?: number;
}

export interface NtOHLCPoint { t: unknown; o: number; h: number; l: number; c: number; }

export interface NtSeries {
  name: string;
  type?: string;
  // Deliberate optionality exception: the Go struct's `Values []DataPoint`
  // field always serializes (Go's zero value for a nil slice marshals as
  // `null`/`[]`, never omitted), but this TS type marks `values` optional
  // so a series with no point data (e.g. an OHLC-only series, see `ohlc`
  // below) can omit the key entirely rather than emit `values: []`/`null`.
  // Producers that mean to emit an empty series should still set `[]`
  // explicitly; `undefined` here should be reserved for "not applicable".
  values?: NtDataPoint[];
  ohlc?: NtOHLCPoint[];
  color?: string;
  /** The one-cell rune a scatter series draws its points with. */
  symbol?: string;
  y_axis?: "left" | "right"; // local ntcharts dual-Y support
}

export interface NtHeatCell { x: number; y: number; z: number; mark?: NtMark; }
export interface NtHeatData {
  cells?: NtHeatCell[];
  matrix?: number[][];
  min_value?: number;
  max_value?: number;
  breaks?: number[];
}

export interface NtReference {
  axis?: "x" | "y";
  value: number;
  category?: string;
  label?: string;
  color?: string;
}

export interface NtOptions {
  show_legend?: boolean;
  show_grid?: boolean;
  orientation?: "vertical" | "horizontal";
  stacked?: boolean;
  /** Print each bar's value at its end. */
  show_values?: boolean;
  /** A dashed line at Y = 0 when the Y range crosses it. */
  zero_line?: boolean;
  /** Label linear value axes with round values and widen Y to whole ticks. */
  nice_ticks?: boolean;
  /** Where a framing host should put the legend. */
  legend_position?: "top" | "bottom" | "none" | "series-end";
  candle_style?: "line" | "block";
}

export interface NtTheme {
  background?: string;
  foreground?: string;
  palette?: string[];
  gradient?: string[];
}

export interface NtData { series: NtSeries[]; x_axis_data?: unknown[]; }

export interface NtSpec {
  type: "bar" | "line" | "timeseries" | "streamline" | "sparkline" | "heatmap" | "ohlc" | "scatter" | "canvas";
  title?: string;
  subtitle?: string;
  width: number;
  height: number;
  x_axis?: NtXAxis;
  y_axis?: NtYAxis;
  y2_axis?: NtYAxis; // optional independent right-hand Y axis
  data: NtData;
  heat?: NtHeatData;
  references?: NtReference[];
  options?: NtOptions;
  theme?: NtTheme;
}

export interface NtFrameMeta {
  label?: string;
  source?: string;
  top_rule?: boolean;
  bottom_rule?: boolean;
  highlight_ids?: string[];
}

import type { ChartWarning } from "flint-chart/core";
export type NtSpecOut = NtSpec & { _warnings?: ChartWarning[]; _width?: number; _height?: number; _frame?: NtFrameMeta };
