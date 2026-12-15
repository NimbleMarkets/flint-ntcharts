import { compileToNtSpec } from "./compile.js";

// Injected by esbuild --define at build time (see package.json build:browser
// script). When this module is imported directly by source (vitest, tsx —
// no esbuild define pass applied), the identifier is left undefined by the
// bundler/runtime, so we fall back to a dev marker.
declare const __FLINTCHART_VERSION__: string;
const VERSION =
  typeof __FLINTCHART_VERSION__ !== "undefined" ? __FLINTCHART_VERSION__ : "dev";

// Registration contract for the Go bridge (ntshim vendors this bundle
// standalone — no bundler, no DOM). Must use globalThis, not window, so the
// bundle also loads in Node (vitest parity test, node-smoke.mjs). We also
// populate globalThis.boobaShim as a transitional alias for older booba-shim
// hosts loading a newer bundle.
declare global {
  // eslint-disable-next-line no-var
  var ntshim: Record<string, unknown> | undefined;
  // eslint-disable-next-line no-var
  var boobaShim: Record<string, unknown> | undefined;
}

// compile is synchronous: flint compilation is pure computation. It either
// returns an envelope string ({"spec"...} or {"error"...}) or throws only on
// catastrophic engine failure — compileToNtSpec already catches JS errors
// into the error envelope.
const bridge = {
  compile: (inputJSON: string): string => compileToNtSpec(inputJSON),
  version: `flint-ntcharts ${VERSION}`,
  ready: Promise.resolve(),
};

(globalThis.ntshim = globalThis.ntshim ?? {}).flintchart = bridge;
(globalThis.boobaShim = globalThis.boobaShim ?? {}).flintchart = bridge;
