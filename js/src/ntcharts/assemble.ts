import { markResolver } from "./marks.js";
import {
  resolveChannelSemantics, computeZeroDecision, convertTemporalData,
  computeChannelBudgets, filterOverflow, computeLayout, computePaddedDomain,
  applyTransform, applyEncodingOverrides, normalizeStaticSeries, normalizeEncodingShorthand,
  resolveThemeSpec, withChrome,
} from "flint-chart/core";
import type {
  ChartAssemblyInput, ChartTemplateDef, ChannelSemantics, ChartWarning,
  LayoutResult, AssembleOptions, LayoutDeclaration,
} from "flint-chart/core";
import { ntGetTemplateDef, ntSupportedChartTypes } from "./templates/index.js";
import { resolveBaseSizeShim, deriveStretchCapsShim, applyAggregationShim, aggregationGroupFields, aggregateFieldMap } from "./shims.js";
import { finiteNumber } from "./numbers.js";
import { formatSpecToNt, d3TimeToGoLayout } from "./format.js";
import type { NtSpec, NtSpecOut, NtFormat, NtMark, NtFrameMeta, NtReference } from "./types.js";
import { withThemeInks, withEncodingColorAnnotations, type ThemeInks } from "./colormap.js";
import { pinFittedXDomain, pinZeroBaselineX } from "./domain.js";

// maxStretch: 1 — terminal charts must not exceed the requested base size
// (terminal cells are a fixed budget, not a freely growable canvas like
// pixels); pass a `canvasSize` larger than `baseSize` in the chart spec to
// explicitly allow growth beyond the base.
//
// minSubplotSize: flint floors the plot size it budgets for at this value
// (default 60, a pixel number). Left at 60, a 20-cell-wide chart would be
// budgeted as if it were 60 wide and keep 60 categories. 4 is the smallest
// plot this backend emits (see the Math.max floors on emit.width/height).
const TERMINAL_OPTIONS: AssembleOptions = {
  minStep: 1, defaultBandSize: 3, stepPadding: 0.2, maxStretch: 1, minSubplotSize: 4,
};

// Fitted-domain padding used when `includeZero_y: false` overrides a decision
// that carried none (flint pads only decisions that already excluded zero).
// 0.05 is the fraction flint's own non-zero decisions use.
const OVERRIDE_DOMAIN_PAD = 0.05;

export interface NtInstantiateContext {
  channelSemantics: Record<string, ChannelSemantics>;
  layout: LayoutResult;
  table: Record<string, unknown>[];
  fullTable: Record<string, unknown>[];
  encodings: Record<string, any>;
  chartProperties?: Record<string, unknown>;
  canvasSize: { width: number; height: number };
  chartType: string;
  emit: NtSpec;               // template fills this in
  warn: (w: ChartWarning) => void;
  semanticTypes: ChartAssemblyInput["semantic_types"];
  mark: (row: Record<string, unknown>) => NtMark | undefined;
  ntFormatX?: NtFormat;       // pre-translated axis formats
  ntFormatY?: NtFormat;
  wantsMarks?: boolean;
}

function checkLocaleOption(rawLocale: string | undefined, warn: (w: ChartWarning) => void): string | undefined {
  if (!rawLocale || typeof rawLocale !== "string") return undefined;
  const trimmed = rawLocale.trim();
  if (!trimmed || /^en(-|$)/i.test(trimmed)) return undefined;
  if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(trimmed)) {
    warn({
      severity: "warning",
      code: "unknown-locale",
      message: `options.locale ${JSON.stringify(rawLocale)} is not a valid BCP 47 language tag; using English calendar names.`,
    } as ChartWarning);
    return undefined;
  }
  if (typeof Intl === "undefined" || typeof Intl.DateTimeFormat !== "function") {
    warn({
      severity: "info",
      code: "locale-names-unavailable",
      message: `runtime lacks Intl.DateTimeFormat for locale ${JSON.stringify(trimmed)}; using English calendar names.`,
    } as ChartWarning);
    return undefined;
  }
  try {
    const supported = Intl.DateTimeFormat.supportedLocalesOf([trimmed]);
    if (!supported.length) {
      warn({
        severity: "info",
        code: "locale-names-unavailable",
        message: `runtime has no date names for locale ${JSON.stringify(trimmed)}; using English calendar names.`,
      } as ChartWarning);
      return undefined;
    }
    const fmt = new Intl.DateTimeFormat(trimmed, { month: "long", timeZone: "UTC" });
    const jan = fmt.format(new Date(Date.UTC(2026, 0, 15)));
    if (!jan || /^\d+$/.test(jan)) {
      warn({
        severity: "info",
        code: "locale-names-unavailable",
        message: `runtime gives numeric months for locale ${JSON.stringify(trimmed)}; using English calendar names.`,
      } as ChartWarning);
      return undefined;
    }
    return trimmed;
  } catch {
    warn({
      severity: "warning",
      code: "unknown-locale",
      message: `options.locale ${JSON.stringify(rawLocale)} is not recognized by Intl; using English calendar names.`,
    } as ChartWarning);
    return undefined;
  }
}

function resolveSemanticsSafe(
  encodings: Record<string, any>,
  data: Record<string, unknown>[],
  semanticTypes: ChartAssemblyInput["semantic_types"],
  convertedData: Record<string, unknown>[],
  chartType: string,
  locale: string | undefined,
): Record<string, ChannelSemantics> {
  if (locale) {
    try {
      return (resolveChannelSemantics as any)(encodings, data, semanticTypes, convertedData, { chartType, locale });
    } catch {
      // Fallback to default English resolution if QuickJS Intl lacks full support.
    }
  }
  return (resolveChannelSemantics as any)(encodings, data, semanticTypes, convertedData, { chartType });
}

function sameVersionValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a instanceof Date || b instanceof Date) {
    const ta = a instanceof Date ? a.getTime() : Date.parse(String(a));
    const tb = b instanceof Date ? b.getTime() : Date.parse(String(b));
    return Number.isFinite(ta) && ta === tb;
  }
  return a != null && b != null && String(a) === String(b);
}

// Terminal charts have no filter-controls switcher for options.versionFields.
// When an unencoded version field has multiple distinct values in the data,
// narrow to its first non-null value (matching upstream filterControls'
// default values[0] selection) so versions are never mixed or re-aggregated
// across charts, while preserving the field in aggregated mark identities.
function narrowVersionFields(
  encodings: Record<string, any>,
  rows: Record<string, unknown>[],
  versionFields: readonly string[],
  warn: (w: ChartWarning) => void,
): Record<string, unknown>[] {
  if (!versionFields.length || !rows.length) return rows;
  const encoded = new Set<string>();
  for (const enc of Object.values(encodings)) {
    const list = Array.isArray(enc) ? enc : [enc];
    for (const entry of list) {
      const f = typeof entry === "string" ? entry : entry?.field;
      if (f) encoded.add(f);
    }
  }
  let current = rows;
  const seenFields = new Set<string>();
  for (const field of versionFields) {
    if (!field || seenFields.has(field) || encoded.has(field)) continue;
    seenFields.add(field);
    const distinct: unknown[] = [];
    let hasNull = false;
    for (const row of current) {
      const v = row[field];
      if (v == null) {
        hasNull = true;
        continue;
      }
      if (!distinct.some((d) => sameVersionValue(d, v))) distinct.push(v);
    }
    if (distinct.length === 0) continue;
    if (distinct.length === 1 && !hasNull) continue;
    const chosen = distinct[0];
    const totalVersions = distinct.length + (hasNull ? 1 : 0);
    current = current.filter((row) => sameVersionValue(row[field], chosen));
    warn({
      severity: "warning",
      code: "version-filtered",
      field,
      message: `showing ${field} = ${String(chosen)} (1 of ${totalVersions} versions); terminal charts cannot switch options.versionFields`,
    } as ChartWarning);
  }
  return current;
}

export function assembleNtcharts(input: ChartAssemblyInput): NtSpecOut {
  const warnings: ChartWarning[] = [];
  const warn = (w: ChartWarning) => warnings.push(w);
  const chartType = input.chart_spec.chartType;
  let template: ChartTemplateDef | undefined = ntGetTemplateDef(chartType);
  if (!template) {
    throw new Error(`Unknown chart type "${chartType}". Supported: ${ntSupportedChartTypes().join(", ")}. ` +
      `To draw other chart types as an image, add "renderer": "raster" to the input.`);
  }
  const rawEncs = normalizeEncodingShorthand(input.chart_spec.encodings ?? {});
  if (template.chart === "Bullet Chart" && rawEncs.target) {
    rawEncs.goal ??= rawEncs.target;
    delete rawEncs.target;
  }
  const semanticTypes = withEncodingColorAnnotations(input.semantic_types ?? {}, rawEncs as Record<string, any>);
  const rawData: Record<string, unknown>[] = (input.data as any).values ?? [];
  const versionFields = input.options?.versionFields ?? [];
  const locale = checkLocaleOption(input.options?.locale, warn);

  // Sizes: interpreted in CELLS throughout.
  const ceiling = input.chart_spec.canvasSize;
  const baseSize = resolveBaseSizeShim(input.chart_spec.baseSize, ceiling);
  const caps = deriveStretchCapsShim(baseSize, ceiling, TERMINAL_OPTIONS.maxStretch);

  // PRE-PHASE
  const normalized = normalizeStaticSeries(rawEncs, rawData, semanticTypes, chartType);
  let data = narrowVersionFields(normalized.encodings, normalized.data, versionFields, warn);

  // Preliminary typing so transform/overrides see resolved types.
  const prelimConverted = convertTemporalData(data, semanticTypes);
  const prelim = resolveSemanticsSafe(normalized.encodings, data, semanticTypes, prelimConverted, template.chart, locale);
  const typedEncodings: Record<string, any> = {};
  for (const [ch, enc] of Object.entries(normalized.encodings)) {
    if (!enc) continue;
    typedEncodings[ch] = { ...(enc as object), type: (enc as any).type ?? prelim[ch]?.type };
  }

  // Transform (two-axis chartType + arrange model, plus legacy pivot compatibility).
  const transformed = applyTransform(template, typedEncodings, data, input.chart_spec.chartProperties, ntGetTemplateDef);
  if (transformed.chartType && transformed.chartType !== template.chart) {
    const next = ntGetTemplateDef(transformed.chartType);
    if (next) template = next;
  }
  const composed = applyEncodingOverrides(template, transformed.encodings, input.chart_spec.chartProperties);
  // A third argument lets a terminal template say what it changed.
  const encodings = (template.normalizeEncodings as any)?.(composed, data, warn) ?? composed;
  const aggFields = aggregateFieldMap(encodings, versionFields);
  data = applyAggregationShim(encodings, data, versionFields);

  // PHASE 0: semantics + zero.
  const convertedData = convertTemporalData(data, semanticTypes);
  const semEncodings: Record<string, any> = {};
  const semTypes: Record<string, any> = { ...semanticTypes };
  for (const [ch, enc] of Object.entries(encodings)) {
    if (!enc) continue;
    const derived = aggFields[ch];
    if (derived) {
      semEncodings[ch] = { ...(enc as object), field: derived };
      if ((enc as any).aggregate === "count") {
        semTypes[derived] ??= { semanticType: "Count" };
      } else if ((enc as any).field && semanticTypes[(enc as any).field] && !semTypes[derived]) {
        semTypes[derived] = semanticTypes[(enc as any).field];
      }
    } else {
      semEncodings[ch] = enc;
    }
  }
  const channelSemantics = resolveSemanticsSafe(semEncodings, data, semTypes, convertedData, template.chart, locale);
  for (const [channel, derived] of Object.entries(aggFields)) {
    if (channelSemantics[channel]) {
      channelSemantics[channel].field = derived;
    }
  }
  const markType = (template.template as any)?.mark ?? "point";
  for (const axis of ["x", "y"] as const) {
    const cs = channelSemantics[axis];
    if (cs?.type === "quantitative") {
      const nums = convertedData.map((r: any) => finiteNumber(r[cs.field])).filter(Number.isFinite);
      cs.zero = computeZeroDecision(cs.semanticAnnotation.semanticType, axis, markType, nums);
    }
  }
  applyAxisProperties(template, channelSemantics, input.chart_spec.chartProperties, warn);

  // STEP 0a/0c + PHASE 1: layout.
  const declaration: LayoutDeclaration =
    template.declareLayoutMode?.(channelSemantics, data, input.chart_spec.chartProperties) ?? {};
  const options: AssembleOptions = { ...TERMINAL_OPTIONS, ...declaration.paramOverrides, ...caps };
  const budgets = computeChannelBudgets(channelSemantics, declaration, convertedData, baseSize, options);
  // NOTE (signature delta): filterOverflow's last parameter is a Set<string>
  // of mark types (per node_modules/flint-chart/dist/core/index.d.ts), not an
  // array as the task brief's transcription suggested.
  const overflow = filterOverflow(channelSemantics, declaration, encodings, convertedData, budgets, new Set([markType]));
  // `truncations` restates every entry of `warnings` with layout bookkeeping
  // (keptValues, placeholder) attached; surfacing both would report each
  // overflow twice. Bar Table rolls full pre-overflow data into "Others" (or
  // emits its own omission count when rollup is disabled), so Phase 1's
  // category-budget truncation warning does not apply to it.
  if (template.chart !== "Bar Table") {
    warnings.push(...overflow.warnings);
  }
  // NOTE (signature delta): OverflowResult exposes the post-overflow rows as
  // `filteredData`, not `values` (the brief's field name was wrong).
  const layout = computeLayout(channelSemantics, declaration, overflow.filteredData, baseSize, options, budgets.facetGrid);

  // Axis formats (translated once; templates place them).
  const ntFormatX = axisFormat(channelSemantics.x, warn);
  const ntFormatY = axisFormat(channelSemantics.y, warn);

  // PHASE 2: instantiate into an NtSpec.
  //
  // The plot fills the cells it was asked for. For a chart whose X axis is
  // continuous (line, scatter, sparkline, a heatmap with numeric-looking
  // columns) flint's layout shrinks the plot — it runs a mark-density and
  // aspect-ratio-banking calculation designed for pixel canvases, and returns
  // about 45% of the requested width. A terminal window is the budget, so an
  // unused column is wasted; take the larger of flint's size and the request.
  // Banded charts already fill the request, and where a canvasSize ceiling
  // allows growth flint's larger size still wins. Without a ceiling the
  // stretch cap of 1 keeps flint's size at or below the request.
  const emit: NtSpec = {
    type: "bar", // template overwrites
    width: Math.max(8, Math.round(layout.subplotWidth), baseSize.width),
    height: Math.max(4, Math.round(layout.subplotHeight), baseSize.height),
    data: { series: [] },
  };
  if (input.chart_spec.title) emit.title = input.chart_spec.title;
  if (input.chart_spec.subtitle) emit.subtitle = input.chart_spec.subtitle;
  const ctx: NtInstantiateContext = {
    channelSemantics, layout, table: overflow.filteredData, fullTable: convertedData, encodings,
    chartProperties: input.chart_spec.chartProperties, canvasSize: baseSize,
    chartType: template.chart, emit, warn, ntFormatX, ntFormatY, semanticTypes,
    // An aggregated mark is identified by what it groups, not by its value.
    mark: markResolver(data, convertedData, aggregationGroupFields(encodings, versionFields)),
    wantsMarks: Boolean((input as any).interaction_spec || input.updates?.length),
  };
  const themeProfile = resolveThemeProfile((input as any).theme_spec, input.chart_spec.chrome, warn);
  withThemeInks(themeProfile?.inks, () => template!.instantiate(emit as any, ctx as any));
  applyReversedAxes(emit, channelSemantics);
  applyChannelDisplayAndAxes(emit, encodings, channelSemantics, input.field_display_names);
  terminalStyle(emit, input.chart_spec.chartProperties, themeProfile);
  applyLogScale(emit, input.chart_spec.chartProperties, channelSemantics, warn);
  fitNumericXAxis(emit, input.chart_spec.chartProperties, channelSemantics, overflow.filteredData);
  const frame = applyEditorialAndUpdates(emit, input, themeProfile, warn);

  const result: NtSpecOut = { ...emit };
  if (warnings.length) result._warnings = warnings;
  if (frame && Object.keys(frame).length > 0) result._frame = frame;
  result._width = emit.width;
  result._height = emit.height;
  return result;
}

// applyAxisProperties handles the per-axis chart properties upstream backends
// honour after the zero decision: `includeZero_<axis>` and `logScale_<axis>`.
//
// includeZero mirrors upstream (assemble: "markCognitiveChannel === position"
// charts only): an explicit true/false replaces the decision's `zero`. This
// backend can act on it for the Y axis of position charts, where templates
// pin y_axis.min/max; anywhere else it says so instead of ignoring the
// request — the X axis is never pinned, and bar charts keep a zero baseline
// because the terminal bar model always draws from zero.
//
// logScale is applied after the template has filled the spec; see applyLogScale.
function applyAxisProperties(
  template: ChartTemplateDef,
  channelSemantics: Record<string, ChannelSemantics>,
  chartProperties: Record<string, unknown> | undefined,
  warn: (w: ChartWarning) => void,
): void {
  if (!chartProperties) return;
  const positional = template.markCognitiveChannel === "position";
  for (const axis of ["x", "y"] as const) {
    const cs = channelSemantics[axis];
    const zeroChoice = chartProperties[`includeZero_${axis}`];
    if (zeroChoice === true || zeroChoice === false) {
      if (positional && cs?.type === "quantitative" && cs.zero) {
        cs.zero = {
          ...cs.zero,
          zero: zeroChoice,
          domainPadFraction: zeroChoice ? cs.zero.domainPadFraction : cs.zero.domainPadFraction || OVERRIDE_DOMAIN_PAD,
        };
      } else {
        warn({
          severity: "info",
          code: "chart-property-unsupported",
          message: `includeZero_${axis} has no effect on a terminal ${template.chart}` +
            (axis === "x" ? ": its X axis is not a numeric value axis." : ": its value axis always starts at zero."),
          channel: axis,
          field: cs?.field,
        } as ChartWarning);
      }
    }
  }
}

// applyLogScale turns `logScale_x` / `logScale_y` into ntcharts-spec axis
// scales. A log axis is only emitted where ntcharts can draw one and the data
// can sit on it; otherwise the chart stays linear and a warning says why,
// rather than silently ignoring the request.
//
//   - Y: line, scatter, timeseries and OHLC charts. X: line and scatter
//     (numeric X). Bars, heatmaps and sparklines have no log axis, and a time
//     axis cannot be logarithmic.
//   - Every value on the axis must be greater than zero. flint switches to a
//     symlog scale when the data contains zeros; ntcharts has no symlog.
//
// Upstream's zero-baseline and fitted-domain pins are linear-axis decisions
// (a log axis has no zero), so on a log Y axis they are dropped and ntcharts
// widens the range to whole decades around the data.
function applyLogScale(
  emit: NtSpec,
  chartProperties: Record<string, unknown> | undefined,
  channelSemantics: Record<string, ChannelSemantics>,
  warn: (w: ChartWarning) => void,
): void {
  if (!chartProperties) return;
  for (const axis of ["x", "y"] as const) {
    if (chartProperties[`logScale_${axis}`] !== true) continue;
    const reason = logScaleBlocker(emit, axis);
    if (reason) {
      warn({
        severity: "warning",
        code: "log-scale-unsupported",
        message: `logScale_${axis} was requested but ${reason}; drawn on a linear scale.`,
        channel: axis,
        field: channelSemantics[axis]?.field,
      } as ChartWarning);
      continue;
    }
    const target = axis === "x" ? (emit.x_axis ??= {}) : (emit.y_axis ??= {});
    target.scale = "log";
    delete target.reverse;
    if (axis === "y" && emit.y_axis) {
      delete emit.y_axis.min;
      delete emit.y_axis.max;
    }
    if (axis === "x" && emit.x_axis) {
      delete emit.x_axis.min;
      delete emit.x_axis.max;
    }
  }
}

// logScaleBlocker returns why a log axis cannot be drawn on this spec, or
// undefined if it can.
function logScaleBlocker(emit: NtSpec, axis: "x" | "y"): string | undefined {
  const drawsLogY = ["line", "scatter", "timeseries", "ohlc"];
  const drawsLogX = ["line", "scatter"];
  if (axis === "x" && emit.x_axis?.type === "category") return "its X axis is categorical";
  if (!(axis === "y" ? drawsLogY : drawsLogX).includes(emit.type)) {
    if (axis === "x" && drawsLogY.includes(emit.type)) return "its X axis is time";
    return `a terminal ${emit.type} chart cannot draw a logarithmic axis`;
  }
  const values: number[] = [];
  for (const series of emit.data.series) {
    for (const p of series.values ?? []) values.push(axis === "y" ? p.y : (p.x as number));
    for (const p of series.ohlc ?? []) {
      if (axis === "y") values.push(p.o, p.h, p.l, p.c);
    }
  }
  if (values.some((v) => !(v > 0) || !Number.isFinite(v))) {
    return "the data has zero or negative values (flint would use a symlog scale, which terminal charts do not have)";
  }
  return undefined;
}

// Share of a numeric X axis the data may leave empty before the chart says so.
const UNFITTED_X_SHARE = 0.4;

// fitNumericXAxis pins numeric X min/max on line and scatter charts when
// `includeZero_x` was explicitly requested, or on a numeric line chart whose
// data sits far from 0 (leaving > 40% of a 0-anchored axis empty) while
// Flint's zero decision excludes 0.
function fitNumericXAxis(
  emit: NtSpec,
  chartProperties: Record<string, unknown> | undefined,
  channelSemantics: Record<string, ChannelSemantics>,
  table: Record<string, unknown>[],
): void {
  if ((emit.type !== "line" && emit.type !== "scatter") || emit.x_axis?.scale === "log") return;
  const isNumericX = emit.x_axis?.type === "value" || (emit.type === "scatter" && !emit.x_axis?.type);
  if (!isNumericX) return;

  const explicitZero = chartProperties?.includeZero_x;
  if (explicitZero === true) {
    pinZeroBaselineX(emit, channelSemantics, table);
    return;
  }
  if (explicitZero === false) {
    pinFittedXDomain(emit, channelSemantics, table);
    return;
  }
  if (emit.type !== "line") return;

  const xs = emit.data.series
    .flatMap((s) => (s.values ?? []).map((p) => p.x))
    .filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  if (!xs.length) return;
  const lo = Math.min(...xs), hi = Math.max(...xs);
  const cs = channelSemantics.x ?? Object.values(channelSemantics).find((c) => c?.field === emit.x_axis?.title);
  if (cs?.zero?.zero) return;
  const drawn = Math.max(1, hi) - Math.min(0, lo);
  if (drawn > 0 && 1 - (hi - lo) / drawn > UNFITTED_X_SHARE) {
    const pad = cs?.zero?.domainPadFraction || OVERRIDE_DOMAIN_PAD;
    const padded = computePaddedDomain(xs, pad);
    if (padded) {
      emit.x_axis ??= {};
      emit.x_axis.min = xs.every((v) => v >= 0) ? Math.max(0, padded[0]) : padded[0];
      emit.x_axis.max = xs.every((v) => v <= 0) ? Math.min(0, padded[1]) : padded[1];
    }
  }
}

function applyReversedAxes(emit: NtSpec, channelSemantics: Record<string, ChannelSemantics>): void {
  if (emit.type === "heatmap" || emit.type === "sparkline" || emit.type === "bar") return;
  if (channelSemantics.y?.reversed && emit.y_axis?.scale !== "log") {
    emit.y_axis = { ...emit.y_axis, reverse: true };
  }
  if (channelSemantics.x?.reversed && emit.x_axis?.scale !== "log" && emit.x_axis?.type !== "time") {
    emit.x_axis = { ...emit.x_axis, reverse: true };
  }
}

function applyChannelDisplayAndAxes(
  emit: NtSpec,
  encodings: Record<string, any>,
  channelSemantics: Record<string, ChannelSemantics>,
  displayNames: Record<string, string> | undefined,
): void {
  const horizontalBar = emit.type === "bar" && emit.options?.orientation === "horizontal";
  // On horizontal bars, ntcharts keeps category labels on x_axis and value measure on y_axis,
  // while Flint encodings put category on y and measure on x.
  const xEnc = horizontalBar ? encodings?.y : encodings?.x;
  const yEnc = horizontalBar ? encodings?.x : encodings?.y;
  const xCS = horizontalBar ? channelSemantics?.y : channelSemantics?.x;
  const yCS = horizontalBar ? channelSemantics?.x : channelSemantics?.y;

  if (displayNames) {
    if (emit.x_axis?.title && displayNames[emit.x_axis.title]) {
      emit.x_axis.title = displayNames[emit.x_axis.title];
    }
    if (emit.y_axis?.title && displayNames[emit.y_axis.title]) {
      emit.y_axis.title = displayNames[emit.y_axis.title];
    }
    if (emit.y2_axis?.title && displayNames[emit.y2_axis.title]) {
      emit.y2_axis.title = displayNames[emit.y2_axis.title];
    }
    for (const s of emit.data.series) {
      if (s.name && displayNames[s.name]) {
        s.name = displayNames[s.name];
      }
    }
  }

  if (xEnc && typeof xEnc === "object" && !Array.isArray(xEnc)) {
    if (xEnc.title === null) {
      if (emit.x_axis) delete emit.x_axis.title;
    } else if (typeof xEnc.title === "string") {
      emit.x_axis = { ...emit.x_axis, title: xEnc.title };
    }
    if (xEnc.axis === false) {
      emit.x_axis = { ...emit.x_axis, show: false };
      delete emit.x_axis.title;
    } else if (xEnc.labels === false) {
      emit.x_axis = { ...emit.x_axis, show_labels: false };
    }
  } else if (xCS && displayNames?.[xCS.field] && emit.x_axis?.title === xCS.field) {
    emit.x_axis.title = displayNames[xCS.field];
  }

  if (yEnc && typeof yEnc === "object" && !Array.isArray(yEnc)) {
    if (yEnc.title === null) {
      if (emit.y_axis) delete emit.y_axis.title;
    } else if (typeof yEnc.title === "string") {
      emit.y_axis = { ...emit.y_axis, title: yEnc.title };
    }
    if (yEnc.axis === false) {
      emit.y_axis = { ...emit.y_axis, show: false };
      delete emit.y_axis.title;
    } else if (yEnc.labels === false) {
      emit.y_axis = { ...emit.y_axis, show_labels: false };
    }
  } else if (yCS && displayNames?.[yCS.field] && emit.y_axis?.title === yCS.field) {
    emit.y_axis.title = displayNames[yCS.field];
  }
}

function axisFormat(cs: ChannelSemantics | undefined, warn: (w: ChartWarning) => void): NtFormat | undefined {
  if (!cs) return undefined;
  if (cs.type === "temporal" && cs.temporalFormat) {
    return { kind: "time", layout: d3TimeToGoLayout(cs.temporalFormat, warn) };
  }
  return formatSpecToNt(cs.format, warn);
}

interface ThemeProfile {
  inks?: ThemeInks;
  legendPlacement?: "top" | "bottom" | "none" | "series-end";
  dataLabelsShow?: "always" | "whenTheyFit" | "never";
  linePoints?: boolean;
  topRule?: boolean;
  bottomRule?: boolean;
}

// resolveThemeProfile grounds a Flint theme (`theme_spec`: a preset name or a
// ThemeSpec) into terminal-compatible series inks, legend placement, bar
// value-label policy, line vertex markers, and editorial header/footer rules.
function resolveThemeProfile(themeSpec: unknown, chrome: unknown, warn: (w: ChartWarning) => void): ThemeProfile | undefined {
  if (themeSpec == null) return undefined;
  let spec: any;
  try {
    spec = resolveThemeSpec(themeSpec as any);
  } catch {
    spec = undefined;
  }
  if (!spec) {
    warn({ severity: "info", code: "theme-unknown", message: `theme ${JSON.stringify(themeSpec)} has no series inks the terminal can use` } as ChartWarning);
    return undefined;
  }
  const chromed = withChrome(spec, chrome as any) ?? spec;
  const series = spec?.ink?.series;
  const inks: ThemeInks | undefined = series
    ? {
        categorical: series.categorical,
        single: series.single,
        sequential: series.sequential?.stops,
        diverging: series.diverging?.stops,
      }
    : undefined;
  if (!inks) {
    warn({ severity: "info", code: "theme-unknown", message: `theme ${JSON.stringify(themeSpec)} has no series inks the terminal can use` } as ChartWarning);
  }

  const rawPlacements: string[] = Array.isArray(spec?.legend?.placement)
    ? spec.legend.placement
    : typeof spec?.legend?.placement === "string"
      ? [spec.legend.placement]
      : [];
  let legendPlacement: ThemeProfile["legendPlacement"];
  for (const p of rawPlacements) {
    if (p === "seriesEnd" || p === "series-end") { legendPlacement = "series-end"; break; }
    if (p === "bottom") { legendPlacement = "bottom"; break; }
    if (p === "none") { legendPlacement = "none"; break; }
    if (p === "top") { legendPlacement = "top"; break; }
  }

  const dataLabelsShow = spec?.dataLabels?.show;
  const linePoints = spec?.geometry?.line?.points === true;
  const furniture: any[] = Array.isArray(chromed?.furniture) ? chromed.furniture : [];
  const topRule = furniture.some((f) => f?.kind === "headerRule" || f?.kind === "tab" || (f?.kind === "rule" && f?.edge === "top"));
  const bottomRule = furniture.some((f) => f?.kind === "footerRule" || (f?.kind === "rule" && f?.edge === "bottom"));

  return { inks, legendPlacement, dataLabelsShow, linePoints, topRule, bottomRule };
}

const SYMBOLS = ["•", "×", "+", "○", "◆", "□", "△", "◇"];

// terminalStyle applies the terminal's own styling once a template has
// filled the spec:
// - several scatter series also differ by symbol, so they read apart without colour;
// - a chart with a measured Y axis labels round values (nice ticks, as
//   Flint's quantitative scales do);
// - a line or scatter chart draws the zero line when its Y range crosses zero;
// - `chartProperties.legend` (top, bottom, none, series-end) or the theme's
//   placement tells a framing host where the legend goes;
// - a single series takes the theme's single ink.
function terminalStyle(emit: NtSpec, props: Record<string, unknown> | undefined, theme: ThemeProfile | undefined): void {
  const series = emit.data.series;
  if (emit.type === "scatter") {
    let k = 0;
    if (series.length > 1) for (const s of series) if (!s.symbol) s.symbol = SYMBOLS[k++ % SYMBOLS.length];
  }
  if (emit.type === "line" && theme?.linePoints) {
    for (const s of series) if (!s.symbol) s.symbol = "•";
  }
  const combo = emit.type === "bar" && series.some((s) => s.type === "line");
  const rangeBar = emit.type === "bar" && series.some((s) => (s.values ?? []).some((p) => p.y0 !== undefined || p.low !== undefined || p.high !== undefined));
  if (["line", "scatter", "timeseries", "ohlc"].includes(emit.type) || combo || rangeBar) {
    emit.options = { ...emit.options, nice_ticks: true };
  }
  if ((emit.type === "line" || emit.type === "scatter" || rangeBar) && emit.y_axis?.scale !== "log") {
    const ys = series.flatMap((s) => (s.values ?? []).flatMap((p) => [p.y, ...(p.y0 !== undefined ? [p.y0] : [])])).filter(Number.isFinite);
    if (ys.length) {
      const lo = emit.y_axis?.min ?? Math.min(...ys), hi = emit.y_axis?.max ?? Math.max(...ys);
      const margin = 0.05 * (hi - lo);
      if (lo < -margin && hi > margin) emit.options = { ...emit.options, zero_line: true };
    }
  }
  if (emit.type === "bar" && !combo && !rangeBar && props?.valueLabels === undefined) {
    if (theme?.dataLabelsShow === "always") {
      emit.options = { ...emit.options, show_values: true };
    } else if (theme?.dataLabelsShow === "never" && emit.options?.show_values) {
      delete emit.options.show_values;
    }
  }
  const legend = props?.legend;
  if (legend === "top" || legend === "bottom" || legend === "none" || legend === "series-end") {
    emit.options = { ...emit.options, legend_position: legend };
  } else if (theme?.legendPlacement) {
    if (theme.legendPlacement === "series-end") {
      if ((emit.type === "line" || emit.type === "timeseries") && series.length > 1 && series.length <= 8) {
        emit.options = { ...emit.options, legend_position: "series-end" };
      }
    } else {
      emit.options = { ...emit.options, legend_position: theme.legendPlacement };
    }
  }
  const inks = theme?.inks;
  if (inks?.single && series.length === 1 && !series[0].color && emit.type !== "heatmap") series[0].color = inks.single;
}

function matchesSelectorTarget(target: any, fields: Record<string, unknown>): boolean {
  const sel = target?.select;
  if (!sel || typeof sel !== "object") return false;
  if (sel.key && typeof sel.key === "object") {
    return Object.entries(sel.key).every(([k, want]) => String(fields[k]) === String(want));
  }
  if (sel.where && typeof sel.where === "object") {
    return Object.entries(sel.where).every(([k, cond]: [string, any]) => {
      const actual = fields[k];
      if (cond && typeof cond === "object") {
        if (Array.isArray(cond.in)) return cond.in.some((v: unknown) => String(v) === String(actual));
        if (Array.isArray(cond.range) && cond.range.length === 2) {
          const n = finiteNumber(actual);
          return Number.isFinite(n) && n >= Number(cond.range[0]) && n <= Number(cond.range[1]);
        }
      }
      return String(actual) === String(cond);
    });
  }
  return false;
}
function applyEditorialAndUpdates(
  emit: NtSpec,
  input: ChartAssemblyInput,
  theme: ThemeProfile | undefined,
  warn: (w: ChartWarning) => void,
): NtFrameMeta | undefined {
  const frame: NtFrameMeta = {};
  const label = input.chart_spec.label?.trim();
  if (label && input.chart_spec.chrome !== false) frame.label = label;

  const rawSource = input.chart_spec.source;
  const sourceText = typeof rawSource === "string"
    ? rawSource.trim()
    : typeof rawSource?.text === "string"
      ? rawSource.text.trim()
      : "";
  if (sourceText) frame.source = sourceText;
  if (input.chart_spec.chrome !== false) {
    if (theme?.topRule) frame.top_rule = true;
    if (theme?.bottomRule) frame.bottom_rule = true;
  }

  const refs: NtReference[] = [...(emit.references ?? [])];
  for (const r of input.options?.references ?? []) {
    if (typeof r === "number" && Number.isFinite(r)) {
      refs.push({ axis: "y", value: r });
    }
  }

  const updates = input.updates ?? [];
  if (updates.length > 0) {
    const namedRefs = new Map<string, NtReference>();
    const highlighted = new Set<string>();
    const uncompiledIds: string[] = [];

    const collectMarks = (): NtMark[] => {
      const marks: NtMark[] = [];
      for (const s of emit.data.series) {
        for (const p of s.values ?? []) if (p.mark) marks.push(p.mark);
      }
      for (const c of emit.heat?.cells ?? []) if (c.mark) marks.push(c.mark);
      return marks;
    };
    let allMarks: NtMark[] | undefined;

    for (const u of updates as any[]) {
      const ops: any[] = Array.isArray(u?.ops) ? u.ops : u?.op ? [u] : [];
      let handledAllOps = ops.length > 0;
      for (const op of ops) {
        if (op?.op === "annotate-reference") {
          const v = op.value;
          const name = typeof op.name === "string" ? op.name : undefined;
          if (v === null && name !== undefined) {
            namedRefs.delete(name);
            continue;
          }
          // Flint 1.2 uses {x} or {y}. Keep accepting the older {axis, value}.
          const horizontal = emit.type === "bar" && emit.options?.orientation === "horizontal";
          const axis = v?.x !== undefined ? "x" : v?.y !== undefined ? "y" : v?.axis ?? (horizontal ? "x" : "y");
          const raw = v?.x ?? v?.y ?? v?.value ?? v;
          const val = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
          if (typeof val === "number" && Number.isFinite(val) && !(v?.x !== undefined && v?.y !== undefined)
              && (axis === "x" || axis === "y") && !op.targets?.length
              && (emit.type !== "bar" || axis === (horizontal ? "x" : "y"))) {
            const ref: NtReference = {
              axis: horizontal ? "y" : axis,
              value: val,
              ...(typeof v?.text === "string" ? { label: v.text } : {}),
              ...(typeof v?.color === "string" ? { color: v.color } : {}),
            };
            if (name === undefined) refs.push(ref);
            else namedRefs.set(name, ref);
            continue;
          }
        }
        if (op?.op === "set-style" && op?.value?.state === "emphasized" && Array.isArray(op?.targets)) {
          allMarks ??= collectMarks();
          let matchedAny = false;
          for (const target of op.targets) {
            if (target && typeof target === "object" && "select" in target) {
              for (const m of allMarks) {
                if (matchesSelectorTarget(target, m.fields)) {
                  highlighted.add(m.id);
                  matchedAny = true;
                }
              }
            }
          }
          if (matchedAny) continue;
        }
        handledAllOps = false;
      }
      if (!handledAllOps) {
        uncompiledIds.push(String(u?.id ?? "update"));
      }
    }

    refs.push(...namedRefs.values());
    if (highlighted.size > 0) {
      frame.highlight_ids = [...highlighted];
    }
    if (uncompiledIds.length > 0) {
      warn({
        severity: "info",
        code: "updates-not-compiled",
        message: `The spec's ${uncompiledIds.length} update${uncompiledIds.length === 1 ? "" : "s"} (${uncompiledIds.map((id) => `"${id}"`).join(", ")}) ` +
          "are applied by the interactive runtime once the chart is drawn; this output draws the chart without them.",
      } as ChartWarning);
    }
  }

  if (refs.length > 0) {
    emit.references = refs;
  }
  return Object.keys(frame).length > 0 ? frame : undefined;
}
