// Local stand-ins for flint-chart core utilities that exist upstream but are
// not exported from the npm package (applyAggregation, resolveBaseSize,
// deriveStretchCaps). Semantics documented from the upstream source; if an
// upstream release exports them, delete this module and import instead.
//
// Deviations (intentionally not shimmed / not implemented here):
//   - normalizeChartProperties is NOT shimmed: `chart_spec.chartProperties`
//     is not pre-validated or canonicalized through upstream's unexported
//     normalizer. Instead, `assembleNtcharts` (`applyAxisProperties` in
//     `assemble.ts`) and individual templates read the supported properties
//     directly (`includeZero_x`, `includeZero_y`, `logScale_x`, `logScale_y`,
//     `orientation`, `candleStyle`, `labelStride`, `valueLabels`, `legend`,
//     `lineField`, `binCount`, `bandwidth`, etc.) and emit warnings when an
//     axis or chart type cannot honor one.
//   - computeMinSubplotDimensions is out of scope (facet layout is not
//     supported by this terminal backend) and intentionally unimplemented.
//   - decideColorMaps is intentionally unimplemented; superseded here by
//     this package's own colormap.ts (gradientForScheme / palette
//     selection), which serves the terminal ntcharts-spec color needs.
import type { ChartEncoding } from "flint-chart/core";
import { finiteNumber } from "./numbers.js";

export interface Size { width: number; height: number; }

export const DEFAULT_TERMINAL_BASE: Size = { width: 64, height: 20 };

export function resolveBaseSizeShim(base: Size | undefined, ceiling: Size | undefined): Size {
  const b = { ...(base ?? DEFAULT_TERMINAL_BASE) };
  if (ceiling) {
    b.width = Math.min(b.width, ceiling.width);
    b.height = Math.min(b.height, ceiling.height);
  }
  return b;
}

export function deriveStretchCapsShim(
  base: Size, ceiling: Size | undefined, maxStretch = 1.5,
): { maxStretchX: number; maxStretchY: number } {
  if (!ceiling) return { maxStretchX: maxStretch, maxStretchY: maxStretch };
  return {
    maxStretchX: Math.max(1, ceiling.width / base.width),
    maxStretchY: Math.max(1, ceiling.height / base.height),
  };
}

type Row = Record<string, unknown>;
const averageFn = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const AGGS: Record<string, (vals: number[]) => number> = {
  sum: (v) => v.reduce((a, b) => a + b, 0),
  average: averageFn,
  mean: averageFn,
  count: (v) => v.length,
  min: (v) => Math.min(...v),
  max: (v) => Math.max(...v),
  median: (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; },
};

// applyAggregationShim mirrors upstream core/aggregate.ts behavior: when any
// encoding declares `aggregate`, group rows by every OTHER encoded field and
// each version field present in the data, then collapse each aggregate-encoded
// field with its function. Upstream ALSO
// builds a fresh output row per group (`out.push(aggregated)` over a new
// `{}`) rather than mutating the original row array, so that is not a
// divergence — the real differences are:
//
//   - Row contents: like upstream, an aggregated row holds only the encoded
//     and version fields: the grouping fields and the aggregates. An unencoded
//     field that is not a version varies within a group, so no single value of
//     it describes the aggregate.
//   - Derived-column contract: each aggregated channel writes into a distinct
//     derived column (`${field}_${op}`, or `_count` for fieldless `count`,
//     disambiguated with `_agg` if a grouping column already bears that name)
//     so aggregating a grouping field (e.g. `y: "k", x: count("k")`) or
//     applying multiple aggregates to one source field (`sum(v)` and `mean(v)`)
//     never overwrites grouping keys or sibling measures, independent of
//     encoding key order.
//   - Supported ops: this shim implements real `min`/`max`/`median`
//     reducers (see `AGGS` above). Upstream has no `min`/`max`/`median`
//     support at all — its `reduceOp` only handles `count`, `sum`, and the
//     `average`/`mean` synonym pair (arithmetic mean); any other `op` string
//     falls through its sum/mean branch rather than computing a min/max/
//     median. A caller relying on this shim's min/max/median has no upstream
//     equivalent to fall back to.
//
// This shim also has no special empty-bucket handling — every group here is
// built from at least one matching row (groups come from `Map` entries
// populated while iterating `rows`), so an empty bucket cannot occur;
// upstream's behavior for a genuinely empty aggregate bucket (e.g. a
// declared category with zero matching rows) is unverified against this
// implementation.
function sortedEncodingEntries(
  encodings: Record<string, ChartEncoding | undefined>,
): [string, ChartEncoding][] {
  return Object.keys(encodings)
    .sort()
    .map((ch) => [ch, encodings[ch]] as const)
    .filter((pair): pair is [string, ChartEncoding] => {
      const e = pair[1];
      return !!e && (!!(e as any).field || Boolean((e as any).aggregate));
    });
}

// aggregateFieldMap maps each aggregate-bearing channel name to its distinct
// derived output column name, guaranteeing no collision with grouping or version
// columns and complete independence from encoding property order.
export function aggregateFieldMap(
  encodings: Record<string, ChartEncoding | undefined>,
  versionFields: readonly string[] = [],
): Record<string, string> {
  const entries = sortedEncodingEntries(encodings);
  const groupSet = new Set<string>(versionFields);
  for (const [, enc] of entries) {
    if (!(enc as any).aggregate && (enc as any).field) {
      groupSet.add((enc as any).field as string);
    }
  }
  const out: Record<string, string> = {};
  for (const [ch, enc] of entries) {
    const op = (enc as any).aggregate as string | undefined;
    if (!op) continue;
    const field = (enc as any).field as string | undefined;
    if (op !== "count" && !field) continue;
    let target = field ? `${field}_${op}` : "_count";
    while (groupSet.has(target)) {
      target = `${target}_agg`;
    }
    out[ch] = target;
  }
  return out;
}

// aggregationGroupFields returns the fields aggregated rows are grouped by,
// including filter-version fields, or undefined when no encoding aggregates.
// Each aggregated row has a distinct combination of them, so they identify it.
export function aggregationGroupFields(
  encodings: Record<string, ChartEncoding | undefined>, versionFields: readonly string[] = [],
): string[] | undefined {
  const aggMap = aggregateFieldMap(encodings, versionFields);
  if (Object.keys(aggMap).length === 0) return undefined;
  const entries = sortedEncodingEntries(encodings);
  return [...new Set([
    ...entries.filter(([, e]) => !(e as any).aggregate && (e as any).field).map(([, e]) => (e as any).field as string),
    ...versionFields,
  ])];
}

export function applyAggregationShim(
  encodings: Record<string, ChartEncoding | undefined>, rows: Row[], versionFields: readonly string[] = [],
): Row[] {
  const aggMap = aggregateFieldMap(encodings, versionFields);
  const aggChannels = Object.keys(aggMap);
  if (aggChannels.length === 0) return rows;
  const entries = sortedEncodingEntries(encodings);
  const groupFields = [...new Set(
    entries
      .filter(([, e]) => !(e as any).aggregate && (e as any).field)
      .map(([, e]) => (e as any).field as string),
  )];
  const seen = new Set(groupFields);
  for (const field of versionFields) {
    if (seen.has(field) || rows.length === 0 || !Object.prototype.hasOwnProperty.call(rows[0], field)) continue;
    seen.add(field);
    groupFields.push(field);
  }
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = JSON.stringify(groupFields.map((f) => row[f] ?? null));
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(row);
  }
  const specs: { target: string; field?: string; op: string }[] = [];
  const seenTargets = new Set<string>();
  for (const ch of aggChannels) {
    const target = aggMap[ch];
    if (seenTargets.has(target)) continue;
    seenTargets.add(target);
    const enc = encodings[ch]!;
    specs.push({
      target,
      field: (enc as any).field as string | undefined,
      op: (enc as any).aggregate as string,
    });
  }
  const out: Row[] = [];
  for (const bucket of groups.values()) {
    const merged: Row = {};
    for (const f of groupFields) if (f in bucket[0]) merged[f] = bucket[0][f];
    for (const spec of specs) {
      if (spec.op === "count") {
        merged[spec.target] = bucket.length;
      } else {
        const fn = AGGS[spec.op] ?? AGGS.sum;
        const nums = bucket.map((r) => finiteNumber(r[spec.field!])).filter(Number.isFinite);
        merged[spec.target] = nums.length > 0 ? fn(nums) : null;
      }
    }
    out.push(merged);
  }
  return out;
}
