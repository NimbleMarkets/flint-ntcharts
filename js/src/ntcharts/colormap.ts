// Scheme-name → concrete colors. flint's ChannelSemantics.colorScheme carries
// Vega / Flint scheme NAMES; concrete palette selection is each backend's job.
//
// The set of names must cover everything flint-chart's recommender
// (core getRecommendedColorScheme) and explicit scheme tables can return;
// test/colormap.test.ts drives the recommender across the whole semantic-type
// registry (including cyclic and diverging hints) and fails on any missing name.
import { normalizeAnnotation, type ChannelSemantics, type SemanticAnnotation } from "flint-chart/core";

const CATEGORICAL: Record<string, string[]> = {
  tableau10: ["#4e79a7", "#f28e2c", "#e15759", "#76b7b2", "#59a14f",
              "#edc949", "#af7aa1", "#ff9da7", "#9c755f", "#bab0ab"],
  tableau20: ["#4e79a7", "#a0cbe8", "#f28e2c", "#ffbe7d", "#59a14f",
              "#8cd17d", "#b6992d", "#f1ce63", "#499894", "#86bcb6",
              "#e15759", "#ff9d9a", "#79706e", "#bab0ab", "#d37295",
              "#fabfd2", "#b07aa1", "#d4a6c8", "#9d7660", "#d7b5a6"],
  category10: ["#1f77b4", "#ff7f0e", "#2ca02c", "#d62728", "#9467bd",
               "#8c564b", "#e377c2", "#7f7f7f", "#bcbd22", "#17becf"],
  category20: ["#1f77b4", "#aec7e8", "#ff7f0e", "#ffbb78", "#2ca02c",
               "#98df8a", "#d62728", "#ff9896", "#9467bd", "#c5b0d5",
               "#8c564b", "#c49c94", "#e377c2", "#f7b6d2", "#7f7f7f",
               "#c7c7c7", "#bcbd22", "#dbdb8d", "#17becf", "#9edae5"],
  observable10: ["#4269d0", "#efb118", "#ff725c", "#6cc5b0", "#3ca951",
                 "#ff8ab7", "#a463f2", "#97bbf5", "#9c6b4e", "#9498a0"],
  set1: ["#e41a1c", "#377eb8", "#4daf4a", "#984ea3", "#ff7f00",
         "#ffff33", "#a65628", "#f781bf", "#999999"],
  set2: ["#66c2a5", "#fc8d62", "#8da0cb", "#e78ac3", "#a6d854",
         "#ffd92f", "#e5c494", "#b3b3b3"],
  set3: ["#8dd3c7", "#ffffb3", "#bebada", "#fb8072", "#80b1d3",
         "#fdb462", "#b3de69", "#fccde5", "#d9d9d9", "#bc80bd",
         "#ccebc5", "#ffed6f"],
  pastel1: ["#fbb4ae", "#b3cde3", "#ccebc5", "#decbe4", "#fed9a6",
            "#ffffcc", "#e5d8bd", "#fddaec", "#f2f2f2"],
  pastel2: ["#b3e2cd", "#fdcdac", "#cbd5e8", "#f4cae4", "#e6f5c9",
            "#fff2ae", "#f1e2cc", "#cccccc"],
  accent: ["#7fc97f", "#beaed4", "#fdc086", "#ffff99", "#386cb0",
           "#f0027f", "#bf5b17", "#666666"],
  paired: ["#a6cee3", "#1f78b4", "#b2df8a", "#33a02c", "#fb9a99",
           "#e31a1c", "#fdbf6f", "#ff7f00", "#cab2d6", "#6a3d9a",
           "#ffff99", "#b15928"],
  dark2: ["#1b9e77", "#d95f02", "#7570b3", "#e7298a", "#66a61e",
          "#e6ab02", "#a6761d", "#666666"],
};

// Closed-loop cyclic schemes introduced in Flint 1.2 (`stops[0] === stops[last]`).
const CYCLIC: Record<string, string[]> = {
  horizon: [
    "#2b4c7e", "#3b73a8", "#569ec4", "#88b7bd",
    "#d4a656", "#d97a4a", "#c25468", "#7c4d84",
    "#2b4c7e",
  ],
  wheel: [
    "#4c78a8", "#4e9a9b", "#54a24b", "#a5aa3f",
    "#e5a035", "#e46a45", "#d65778", "#9467bd",
    "#4c78a8",
  ],
  romao: [
    "#725b91", "#5a67a1", "#467ba8", "#428e9b",
    "#4d9b81", "#6b9d63", "#90984c", "#b08f45",
    "#c27e4b", "#c26956", "#b75c65", "#a15678",
    "#895689", "#725b91",
  ],
  twilight: [
    "#e2d9e2", "#b9c4db", "#7fa1cb", "#5e79b9",
    "#57539e", "#522f78", "#3e1a4d", "#2f1436",
    "#4d1a3b", "#762844", "#9e434d", "#be695c",
    "#d1957e", "#dcc1ad", "#e2d9e2",
  ],
  twilightshifted: [
    "#2f1436", "#4d1a3b", "#762844", "#9e434d",
    "#be695c", "#d1957e", "#dcc1ad", "#e2d9e2",
    "#b9c4db", "#7fa1cb", "#5e79b9", "#57539e",
    "#522f78", "#3e1a4d", "#2f1436",
  ],
};

// Sequential and diverging schemes share one table: both are ordered stops
// from the low end of the domain to the high end. Diverging schemes pass
// through a neutral midpoint.
const SEQUENTIAL: Record<string, string[]> = {
  viridis: ["#440154", "#414487", "#2a788e", "#22a884", "#7ad151", "#fde725"],
  blues:   ["#f7fbff", "#c6dbef", "#6baed6", "#2171b5", "#08306b"],
  greens:  ["#f7fcf5", "#c7e9c0", "#74c476", "#238b45", "#00441b"],
  reds:    ["#fff5f0", "#fcbba1", "#fb6a4a", "#cb181d", "#67000d"],
  oranges: ["#fff5eb", "#fdd0a2", "#fd8d3c", "#d94801", "#7f2704"],
  purples: ["#fcfbfd", "#dadaeb", "#9e9ac8", "#6a51a3", "#3f007d"],
  yelloworangebrown: ["#ffffe5", "#fee391", "#fe9929", "#cc4c02", "#662506"],
  goldgreen: ["#f4d166", "#c8c463", "#9bb968", "#71ac6c", "#4c9c6e", "#2f8b6e", "#0e6960"],
  // diverging: cool/warm poles through a neutral midpoint
  redblue:         ["#67001f", "#d6604d", "#f7f7f7", "#4393c3", "#053061"],
  blueorange:      ["#134b73", "#4f97cc", "#b7d9ef", "#f7f7f7", "#f8d1a6", "#e08214", "#8c4109"],
  brownbluegreen:  ["#704108", "#a0651a", "#c79548", "#e3c78a", "#f3e6c6", "#eef1ea", "#c9e9e4", "#8ed1c7", "#4da79e", "#187a72", "#025147"],
  purplegreen:     ["#5b1667", "#834792", "#a67fb6", "#c9aed3", "#e6d6e8", "#eff0ef", "#d9efd5", "#aedda9", "#71bb75", "#368e49", "#0e5e29"],
  purpleorange:    ["#411469", "#664796", "#8f83b7", "#b9b4d6", "#dadbeb", "#f3eeea", "#fce0ba", "#fbbf74", "#e8932f", "#c5690d", "#994a07"],
  redgrey:         ["#8c0d25", "#bf363a", "#df745e", "#f4ae91", "#fcdccb", "#faf4f1", "#e2e2e2", "#c0c0c0", "#969696", "#646464", "#343434"],
  redyellowblue:   ["#a50026", "#d4322c", "#f16e43", "#fcac64", "#fedd90", "#faf8c1", "#dcf1ec", "#abd6e8", "#75abd0", "#4a74b4", "#313695"],
  redyellowgreen:  ["#a50026", "#d4322c", "#f16e43", "#fcac63", "#fedd8d", "#f9f7ae", "#d7ee8e", "#a4d86e", "#64bc61", "#22964f", "#006837"],
  pinkyellowgreen: ["#8e0152", "#c0267e", "#dd72ad", "#f0b3d6", "#fadded", "#f5f3ef", "#e1f2ca", "#b6de87", "#80bb47", "#4f9125", "#276419"],
  spectral:        ["#9e0142", "#d13c4b", "#f0704a", "#fcac63", "#fedd8d", "#fbf8b0", "#e0f3a1", "#a9dda2", "#69bda9", "#4288b5", "#5e4fa2"],
};

const DIVERGING = new Set([
  "redblue", "blueorange", "brownbluegreen", "purplegreen", "purpleorange",
  "redgrey", "redyellowblue", "redyellowgreen", "pinkyellowgreen", "spectral",
]);

function normalizeSchemeKey(scheme: string | undefined): string {
  return (scheme ?? "").toLowerCase().replace(/[-_\s]/g, "");
}

function parseHex(hex: string): [number, number, number] | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return undefined;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((c) => c.toString(16).padStart(2, "0"))
      .join("")
  );
}

function sampleRampAt(stops: readonly string[], t: number): string {
  if (stops.length === 0) return "#4e79a7";
  if (stops.length === 1) return stops[0];
  const clamped = Math.max(0, Math.min(1, t));
  const pos = clamped * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(pos));
  const frac = pos - idx;
  const a = parseHex(stops[idx]);
  const b = parseHex(stops[idx + 1]);
  if (!a || !b) return stops[idx];
  return toHex(
    a[0] + (b[0] - a[0]) * frac,
    a[1] + (b[1] - a[1]) * frac,
    a[2] + (b[2] - a[2]) * frac,
  );
}

// Sample `count` evenly spaced colours over a half-open cycle `[0, 1)`:
// `t = i / count`, avoiding duplicating `stops[0] === stops[last]`.
export function sampleCyclicPalette(stops: readonly string[], count: number): string[] {
  if (count <= 0) return [];
  if (count === 1) return [stops[0]];
  return Array.from({ length: count }, (_, i) => {
    const wrapped = (((i / count) % 1) + 1) % 1;
    const pos = wrapped * (stops.length - 1);
    const idx = Math.min(stops.length - 2, Math.floor(pos));
    const frac = pos - idx;
    const a = parseHex(stops[idx]);
    const b = parseHex(stops[idx + 1]);
    if (!a || !b) return stops[idx];
    return toHex(
      a[0] + (b[0] - a[0]) * frac,
      a[1] + (b[1] - a[1]) * frac,
      a[2] + (b[2] - a[2]) * frac,
    );
  });
}

export function isKnownScheme(scheme: string): boolean {
  const key = normalizeSchemeKey(scheme);
  return key in CATEGORICAL || key in SEQUENTIAL || key in CYCLIC;
}

/** Series inks of a Flint theme (theme_spec), which replace the default schemes. */
export interface ThemeInks {
  categorical?: string[];
  single?: string;
  sequential?: string[];
  diverging?: string[];
}

let theme: ThemeInks | undefined;

/** Run `fn` with a Flint theme's inks in force, as assembly does for one chart. */
export function withThemeInks<T>(inks: ThemeInks | undefined, fn: () => T): T {
  const previous = theme;
  theme = inks;
  try {
    return fn();
  } finally {
    theme = previous;
  }
}

export function explicitSchemeName(encoding: Record<string, any> | undefined): string | undefined {
  const raw = encoding?.scheme ?? encoding?.scale?.scheme;
  if (Array.isArray(raw)) return undefined;
  const name = typeof raw === "string" ? raw : typeof raw?.name === "string" ? raw.name : undefined;
  if (!name || name.toLowerCase() === "default") return undefined;
  return name;
}

export function explicitSchemeStops(encoding: Record<string, any> | undefined): string[] | undefined {
  const raw = encoding?.scheme ?? encoding?.scale?.scheme;
  if (Array.isArray(raw) && raw.length >= 2 && raw.every((s) => typeof s === "string")) {
    return raw.map((s) => s.trim());
  }
  return undefined;
}

export function resampleRamp(stops: readonly string[], count: number): string[] {
  if (count <= 0 || stops.length === 0) return [];
  if (count === 1 || stops.length === 1) return [stops[0]];
  if (stops.length === count) return [...stops];
  return Array.from({ length: count }, (_, i) => sampleRampAt(stops, i / (count - 1)));
}

/**
 * Fold `encoding.colors` and `encoding.mid` on the `color` or `group` channel
 * into `semantic_types` so Phase 0 semantics see chart-local overrides.
 */
export function withEncodingColorAnnotations(
  semanticTypes: Record<string, string | SemanticAnnotation>,
  encodings: Record<string, any> | undefined,
): Record<string, string | SemanticAnnotation> {
  const enc = encodings?.color?.field ? encodings.color : encodings?.group?.field ? encodings.group : undefined;
  if (!enc || typeof enc !== "object" || Array.isArray(enc) || !enc.field) return semanticTypes;
  if (enc.colors === undefined && enc.mid === undefined) return semanticTypes;
  const base = normalizeAnnotation(semanticTypes[enc.field]);
  const folded: SemanticAnnotation = {
    ...base,
    semanticType: base.semanticType === "Unknown" ? "" : base.semanticType,
    ...(typeof enc.mid === "number" && Number.isFinite(enc.mid) ? { divergingMidpoint: enc.mid } : {}),
    ...(enc.colors && typeof enc.colors === "object"
      ? { colors: { ...(base.colors ?? {}), ...enc.colors } }
      : {}),
  };
  return { ...semanticTypes, [enc.field]: folded };
}

export function paletteForScheme(scheme: string | undefined, count?: number, explicit = false): string[] {
  const key = normalizeSchemeKey(scheme);
  if (key in CYCLIC) {
    const stops = CYCLIC[key];
    return sampleCyclicPalette(stops, count && count > 0 ? count : stops.length - 1);
  }
  if (explicit && key in SEQUENTIAL) {
    return resampleRamp(SEQUENTIAL[key], Math.max(2, count && count > 0 ? count : 6));
  }
  if (explicit && key in CATEGORICAL) {
    return CATEGORICAL[key];
  }
  if (theme?.categorical?.length) return theme.categorical;
  if (key in SEQUENTIAL) {
    return resampleRamp(SEQUENTIAL[key], Math.max(2, count && count > 0 ? count : 6));
  }
  return CATEGORICAL[key] ?? CATEGORICAL.tableau10;
}

/**
 * Resolve discrete series colors for `categories`, honoring Flint 1.2's explicit
 * `encoding.scheme` (name or inline stops), `encoding.reverse`, cyclic wrap-around
 * palettes, and bound `semanticAnnotation.colors` / `encoding.colors`.
 */
export function colorsForCategories(
  categories: readonly string[],
  cs: ChannelSemantics | undefined,
  encoding?: Record<string, any>,
): string[] {
  const inlineStops = explicitSchemeStops(encoding);
  const explicitName = explicitSchemeName(encoding);
  const scheme = explicitName ?? cs?.colorScheme?.scheme;
  let base = inlineStops
    ? resampleRamp(inlineStops, Math.max(2, categories.length))
    : paletteForScheme(scheme, categories.length, Boolean(explicitName));
  if (encoding?.reverse === true) {
    base = [...base].reverse();
  }
  const mergedBound = {
    ...((cs?.semanticAnnotation as { colors?: Record<string, string> } | undefined)?.colors ?? {}),
    ...(encoding?.colors && typeof encoding.colors === "object" ? encoding.colors : {}),
  };
  const bound = new Map<string, string>();
  for (const [k, v] of Object.entries(mergedBound)) {
    if (typeof v === "string" && v.trim()) {
      bound.set(k.trim().toLowerCase(), v.trim());
    }
  }
  if (bound.size === 0) {
    return categories.map((_, i) => base[i % base.length]);
  }
  const reserved = new Set<string>();
  for (const cat of categories) {
    const hit = bound.get(cat.trim().toLowerCase());
    if (hit) reserved.add(hit.toLowerCase());
  }
  const free = base.filter((c) => !reserved.has(c.toLowerCase()));
  const pool = free.length > 0 ? free : base;
  let freeIdx = 0;
  return categories.map((cat) => {
    const hit = bound.get(cat.trim().toLowerCase());
    if (hit) return hit;
    return pool[freeIdx++ % pool.length];
  });
}

export function gradientForScheme(scheme: string | undefined, explicit = false): string[] {
  const key = normalizeSchemeKey(scheme);
  if (key in CYCLIC) return CYCLIC[key];
  if (explicit && key in SEQUENTIAL) return SEQUENTIAL[key];
  const themed = DIVERGING.has(key) ? theme?.diverging : theme?.sequential;
  if (themed?.length) return themed;
  return SEQUENTIAL[key] ?? SEQUENTIAL.viridis;
}

export interface HeatmapScaleResolution {
  gradient: string[];
  min_value?: number;
  max_value?: number;
  breaks?: number[];
}

const ROUND_STEPS = [1, 5, 2, 2.5];

function roundBinBreaks(min: number, max: number, count: number): number[] | undefined {
  if (!(count >= 2) || !Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) return undefined;
  const raw = (max - min) / count;
  if (!Number.isFinite(raw) || raw <= 0) return undefined;
  let best: { edges: number[]; cost: number } | undefined;
  for (let exp = Math.floor(Math.log10(raw)) - 1; exp <= Math.floor(Math.log10(raw)) + 1; exp++) {
    for (const unit of ROUND_STEPS) {
      const step = unit * 10 ** exp;
      const first = Math.round(((min + max) / 2 - (step * (count - 2)) / 2) / step) * step;
      const edges = Array.from({ length: count - 1 }, (_, i) => Number((first + i * step).toPrecision(12)));
      if (edges[0] <= min || edges[edges.length - 1] >= max) continue;
      const cost = Math.abs(edges[0] - min - step) / step + Math.abs(max - edges[edges.length - 1] - step) / step;
      if (!best || cost < best.cost) best = { edges, cost };
    }
  }
  return best?.edges;
}

function quantileSorted(sorted: readonly number[], q: number): number {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (pos - lo);
}

function skewedDivergingClasses(
  values: readonly number[],
  pivot: number,
  classes = 7,
): { breaks: number[]; below: number; above: number; neutral: boolean } | undefined {
  if (!Number.isFinite(pivot)) return undefined;
  const distances = values.filter(Number.isFinite).map((v) => Math.abs(v - pivot)).sort((a, b) => a - b);
  if (distances.length < 10) return undefined;
  const p95 = quantileSorted(distances, 0.95);
  if (!(p95 > 0) || distances[distances.length - 1] <= 3 * p95) return undefined;
  const perSide = Math.max(1, Math.min(Math.floor(classes / 2), Math.max(2, Math.floor(Math.sqrt(distances.length) / 2))));
  const exact = Array.from({ length: perSide }, (_, i) => quantileSorted(distances, (0.95 * (i + 1)) / perSide));
  const apart = (steps: number[]) => steps.every((s, i) => s > 0 && (i === 0 || s > steps[i - 1]));
  const steps =
    [1, 2, 3].map((f) => exact.map((s) => Number(s.toPrecision(f)))).find(apart) ??
    exact.filter((s, i) => s > 0 && (i === 0 || s > exact[i - 1]));
  if (!steps.length) return undefined;
  const round = (v: number) => Number(v.toPrecision(12));
  return {
    breaks: [...steps.slice().reverse().map((s) => round(pivot - s)), ...steps.map((s) => round(pivot + s))],
    below: steps.length,
    above: steps.length,
    neutral: true,
  };
}

/**
 * Resolve heatmap gradient, explicit domain bounds, and Flint 1.2 stepped
 * color classes (`encoding.bins` or automatic skewed diverging classes).
 */
export function resolveHeatmapColorScale(
  cs: ChannelSemantics | undefined,
  encoding?: Record<string, any>,
  values?: readonly number[],
): HeatmapScaleResolution {
  const inlineStops = explicitSchemeStops(encoding);
  const explicitName = explicitSchemeName(encoding);
  const scheme = explicitName ?? cs?.colorScheme?.scheme;
  let stops = inlineStops ?? gradientForScheme(scheme, Boolean(explicitName));
  if (encoding?.reverse === true) {
    stops = [...stops].reverse();
  }
  const key = normalizeSchemeKey(scheme);
  const isDiverging = DIVERGING.has(key) || cs?.colorScheme?.type === "diverging" || typeof encoding?.mid === "number";

  const explicitDomain =
    Array.isArray(encoding?.domain) &&
    encoding.domain.length === 2 &&
    encoding.domain.every((v: unknown) => typeof v === "number" && Number.isFinite(v))
      ? ([encoding.domain[0], encoding.domain[1]] as [number, number])
      : undefined;

  let min = explicitDomain ? explicitDomain[0] : Infinity;
  let max = explicitDomain ? explicitDomain[1] : -Infinity;
  if (!explicitDomain) {
    for (const v of values ?? []) {
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }

  const explicitMid =
    typeof encoding?.mid === "number" && Number.isFinite(encoding.mid)
      ? encoding.mid
      : typeof encoding?.scale?.domainMid === "number" && Number.isFinite(encoding.scale.domainMid)
        ? encoding.scale.domainMid
        : (cs?.colorScheme as { domainMid?: number } | undefined)?.domainMid;
  const pivot =
    typeof explicitMid === "number" && Number.isFinite(explicitMid)
      ? explicitMid
      : isDiverging && min < 0 && max > 0
        ? 0
        : undefined;

  const requestedBins =
    typeof encoding?.bins === "number" && Number.isInteger(encoding.bins) && (encoding.bins === 0 || encoding.bins >= 2)
      ? encoding.bins
      : undefined;

  // Stepped classes: explicit `bins >= 2`, or auto-classing badly skewed diverging fields.
  if (requestedBins !== 0 && min < max) {
    if (requestedBins && requestedBins >= 2) {
      if (requestedBins > 256) throw new Error("Terminal heatmaps support at most 256 color bins.");
      // An authored count is exact. Keep the pivot on a break, even for
      // skewed data where automatic quantiles would coalesce equal values.
      const span = max - min;
      const split = pivot !== undefined && min < pivot && pivot < max;
      const below = split ? Math.max(1, Math.min(requestedBins - 1, Math.round(requestedBins * ((pivot - min) / span)))) : 0;
      const above = requestedBins - below;
      const edges = split ? [
        ...Array.from({ length: below - 1 }, (_, i) => min + (pivot - min) * ((i + 1) / below)),
        pivot,
        ...Array.from({ length: above - 1 }, (_, i) => pivot + (max - pivot) * ((i + 1) / above)),
      ] : roundBinBreaks(min, max, requestedBins) ??
        Array.from({ length: requestedBins - 1 }, (_, i) => min + span * ((i + 1) / requestedBins));
      if (edges.some((e, i) => !Number.isFinite(e) || e >= max || e <= (i ? edges[i - 1] : min))) {
        throw new Error("Heatmap domain cannot represent the requested color bins.");
      }
      const gradient = split ? [
        ...Array.from({ length: below }, (_, i) => sampleRampAt(stops, 0.5 * i / below)),
        ...Array.from({ length: above }, (_, i) => sampleRampAt(stops, 0.5 + 0.5 * (i + 1) / above)),
      ] : resampleRamp(stops, requestedBins);
      return {
        gradient, breaks: edges,
        ...(explicitDomain ? { min_value: explicitDomain[0], max_value: explicitDomain[1] } : {}),
      };
    }
    if (requestedBins === undefined && isDiverging && pivot !== undefined && !explicitDomain) {
      const skewed = skewedDivergingClasses(values ?? [], pivot);
      if (skewed) {
        const side = Math.max(1, skewed.below, skewed.above);
        const gradient = [
          ...Array.from({ length: skewed.below }, (_, i) => sampleRampAt(stops, 0.5 - (0.5 * (skewed.below - i)) / side)),
          ...(skewed.neutral ? [sampleRampAt(stops, 0.5)] : []),
          ...Array.from({ length: skewed.above }, (_, i) => sampleRampAt(stops, 0.5 + (0.5 * (i + 1)) / side)),
        ];
        return { gradient, breaks: skewed.breaks };
      }
    }
  }

  // Continuous scale: center lopsided diverging domain around `pivot`.
  let gradient = stops;
  if (isDiverging && pivot !== undefined && min < pivot && pivot < max) {
    const side = Math.max(pivot - min, max - pivot);
    if (Math.abs(pivot - min - (max - pivot)) > 1e-6 * side) {
      const steps = Math.max(stops.length, 9);
      gradient = Array.from({ length: steps }, (_, i) => {
        const z = min + ((max - min) * i) / (steps - 1);
        const t = 0.5 + (z - pivot) / (2 * side);
        return sampleRampAt(stops, t);
      });
    }
  }
  return {
    gradient,
    ...(explicitDomain ? { min_value: explicitDomain[0], max_value: explicitDomain[1] } : {}),
  };
}

/**
 * Resolve a continuous gradient for `cs`, centering diverging schemes on
 * `colorScheme.domainMid` even when the observed values sit lopsidedly around
 * the pivot (e.g. `[-0.3 .. +1.6]` around `0`).
 */
export function gradientForChannel(
  cs: ChannelSemantics | undefined,
  encoding?: Record<string, any>,
  values?: readonly number[],
): string[] {
  return resolveHeatmapColorScale(cs, encoding, values).gradient;
}
