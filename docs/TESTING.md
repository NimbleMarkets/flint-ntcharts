# flint → ntcharts — test & verify runbook

A step-by-step runbook to confirm every part works. Split into **automated checks** (copy-paste,
compare output) and two **interactive checks** that need a real terminal / browser.

All commands and expected counts below reflect the post-`v0.4.0` tree (verified 2026-12-20 against
`flint-chart` `1.2.2`, `ntcharts` `v2.12.0`, `ntshim` `v0.7.0`, and `booba` `v0.15.0`).

**Paths assumed** (adjust if yours differ):

| repo | path | branch |
|---|---|---|
| flint-ntcharts (hub) | `~/projects/flint-ntcharts` | `main` |
| ntcharts (renderer; optional checkout) | `~/projects/ntcharts` | `main` |
| ntshim (browser shims; optional checkout) | `~/projects/ntshim` | `main` |

> Both `flint-ntcharts` and `demo/` resolve `ntcharts` (`v2.12.0`), `ntshim` (`v0.7.0`), and
> `booba` (`v0.15.0`) from their published Go modules, so sibling checkouts are only needed to run
> those repos' own suites (steps 5–6) or to develop against an unreleased checkout
> (`go work init . ../ntcharts`).

---

## 0 · One-shot: is everything green?

Run the hub's Go, TypeScript, and browser-demo checks back to back. If every step succeeds, you're
done — sections 1–6 break down what this covered.

```bash
cd ~/projects/flint-ntcharts
go test ./... -count=1
(cd js && npx tsc --noEmit && npx vitest run)
task provenance
task site-smoke-dev
```

*(Optional tri-repo sweep if you also have `../ntcharts` and `../ntshim` checked out: `task verify`.)*

---

## 1 · The hub — native compile & render path (`flint-ntcharts`)

```bash
cd ~/projects/flint-ntcharts
go test ./... -count=1
```

**Expect:**

```
?   github.com/NimbleMarkets/flint-ntcharts/cmd/flint-edit    [no test files]
ok  github.com/NimbleMarkets/flint-ntcharts/cmd/flint-tui     0.2s
ok  github.com/NimbleMarkets/flint-ntcharts/compile           6.4s
ok  github.com/NimbleMarkets/flint-ntcharts/envelope          0.2s
ok  github.com/NimbleMarkets/flint-ntcharts/internal/editor  11.1s
ok  github.com/NimbleMarkets/flint-ntcharts/internal/gallery  1.2s
ok  github.com/NimbleMarkets/flint-ntcharts/raster            0.4s
ok  github.com/NimbleMarkets/flint-ntcharts/speccheck         7.3s
ok  github.com/NimbleMarkets/flint-ntcharts/tui              15.0s
```

What each package proves:

- **compile** — the embedded WASM compiler runs under wazero and its output is **byte-identical to
  Node** across all **27 fixtures** (5 pixel-scale under `testdata/fixtures/` + 22 terminal-scale
  under `testdata/fixtures-terminal/`). See the parity subtests explicitly:
  ```bash
  go test ./compile/ -run TestParityWithNode -v -count=1 | grep -c -- '--- PASS'   # → 28  (27 fixtures + parent)
  ```
- **speccheck** — every emitted golden spec is fed through the **real ntcharts renderer**
  (`spec.Validate` + `spec.Build` + `View()`) and must produce a non-empty chart. This is the
  cross-repo gate — a wrong-but-valid spec fails here:
  ```bash
  go test ./speccheck/ -run TestGoldens -v -count=1 | grep -c -- '--- PASS'        # → 28  (27 goldens + parent)
  ```
- **envelope** — the `{spec, warnings, size[, frame]}`, `{echarts, warnings, size}`, and
  `{error:{message}}` contracts parse and reject empty/malformed envelopes cleanly.
- **raster** — the opt-in ECharts → `go-analyze/charts` image renderer and sanitizer handle line,
  scatter, bar, pie, candlestick, range-area, and streamgraph options while reporting `ErrBlank` /
  `ErrUnsupported` for text fallback.
- **tui** — the live-window model, interactive mark inspection/selection, `FramedViewWithMeta`
  chrome, full Flint corpus rendering, file/stdin/socket sources (32 MiB cap, non-socket unlink
  guard), and per-render cancellation.
- **internal/editor** — the `flint-edit` split-pane playground model, renderer/image toggles,
  per-render cancellation, and compilation of all **36 built-in examples**.
- **internal/gallery** — the HTML contact-sheet generator (`72×18`, `44×15`, interactive marks, and
  `640×360` raster PNGs).
- **cmd/flint-tui** — CLI flag parsing and a headless program smoke test (`cmd/flint-edit` is a thin
  entrypoint over `internal/editor`).

Run formatting, `go vet`, and the race detector (matching CI):

```bash
task vet
go test -race ./... -count=1
```

---

## 2 · Draw an actual chart from the Go API

The suites assert charts render; this lets you *see* one. Drop a tiny program in a folder inside the repo:

```bash
cd ~/projects/flint-ntcharts
mkdir -p render && cat > render/main.go <<'EOF'
package main

import (
	"context"
	"fmt"
	"log"

	"github.com/NimbleMarkets/flint-ntcharts/compile"
	"github.com/NimbleMarkets/ntcharts/v2/spec"
)

const in = `{"data":{"values":[
  {"m":"Jan","v":120},{"m":"Feb","v":180},{"m":"Mar","v":95},{"m":"Apr","v":210}
]},"chart_spec":{"chartType":"Bar Chart",
  "encodings":{"x":{"field":"m"},"y":{"field":"v"}}}}`

func main() {
	ctx := context.Background()
	r, err := compile.New(ctx)          // boots the embedded wasm compiler
	if err != nil { log.Fatal(err) }
	defer r.Close(ctx)

	s, warns, err := r.Compile(ctx, []byte(in), compile.WithBaseSize(44, 12))
	if err != nil { log.Fatal(err) }    // size is in terminal cells

	m, err := spec.Build(s)             // s.Type dispatches to the ntcharts model
	if err != nil { log.Fatal(err) }
	fmt.Println(m.(interface{ View() string }).View())
	fmt.Printf("compiled ok — %d warning(s)\n", len(warns))
}
EOF
go run ./render
rm -rf render     # clean up when done
```

**Expect** a bar chart in block runes (Apr tallest, Mar shortest), then `compiled ok — 0 warning(s)`:

```
                                 ██████████
           ▅▅▅▅▅▅▅▅▅▅            ██████████
           ██████████            ██████████
▆▆▆▆▆▆▆▆▆▆ ██████████            ██████████
██████████ ██████████ ▄▄▄▄▄▄▄▄▄▄ ██████████
██████████ ██████████ ██████████ ██████████
██████████ ██████████ ██████████ ██████████
──────────────────────────────────────────
Jan        Feb        Mar        Apr
```

Swap `"Bar Chart"` for `"Candlestick Chart"` / `"Sparkline"` / `"Heatmap"` / `"Waterfall Chart"` /
`"Combo Chart"` etc. to exercise any of the **30 supported terminal chart types**.

### …and visualize the same spec as a graphical web chart

The compiled `spec.Spec` also exposes `ToECharts()`, turning supported spec types into an
interactive Apache ECharts HTML page without recompiling:

```go
import "io"; import "os"   // add to the import block

// …after spec.Build/View above:
web, err := s.ToECharts()                       // the SAME compiled spec
if err != nil { log.Fatal(err) }
f, _ := os.Create("/tmp/flint-chart.html")
defer f.Close()
web.(interface{ Render(io.Writer) error }).Render(f)
fmt.Println(">> wrote /tmp/flint-chart.html")
```

Then:

```bash
go run ./render && open /tmp/flint-chart.html   # macOS; use xdg-open on Linux
```

> **Note:** `spec.Spec.ToECharts()` covers ntcharts' web-export subset (e.g. Bar and Timeseries),
> whereas the terminal surface (`spec.Build` / `spec.BuildInteractive`) covers all 30 Flint terminal
> chart types, and `runner.CompileResult(..., envelope.WithRenderer("raster"))` + `raster.RenderFlint`
> renders Flint's full ECharts output to PNG/RGBA images in the terminal.

---

## 3 · The JavaScript backend (`flint-ntcharts/js`)

```bash
cd ~/projects/flint-ntcharts/js
npx vitest run          # TS templates, shims, marks, colormap, Flint 1.2, upstream corpus, goldens
npx tsc --noEmit        # type-check
```

**Expect:** `Test Files 21 passed (21)` and `Tests 839 passed (839)` (including the 557-case
upstream `flint-chart/test-data` corpus guard in `test/corpus.test.ts`), then a clean `tsc` (no
output).

**Integrity — the golden references are reproducible (no drift):**

```bash
npm run gen-expected
cd .. && git diff --exit-code testdata/expected testdata/expected-terminal && echo "no drift"
```

**Expect:** `no drift` (regenerating the Node references changes nothing).

---

## 4 · Provenance — the committed artifacts match their sources

`compile/flint.wasm.buildinfo` records both the pre-Javy esbuild `bundle-sha256` and the compiled
`wasm-sha256` (CI verifies both):

```bash
cd ~/projects/flint-ntcharts
task provenance
(cd js && npm run build)
test "$(shasum -a 256 js/dist/flint-javy.js | cut -d' ' -f1)" = \
     "$(grep '^bundle-sha256:' compile/flint.wasm.buildinfo | awk '{print $2}')" && echo "ok  bundle matches buildinfo"
```

**Expect:** `ok  flint.wasm matches buildinfo (...)` and `ok  bundle matches buildinfo`.

To rebuild and stamp the browser bundle (vendored into `ntshim` as `globalThis.ntshim.flintchart`):

```bash
task smoke-browser
```

**Expect:** `make browser-shim` writes `js/dist/flintchart-shim.mjs` and
`js/dist/flintchart-shim.PROVENANCE.txt` (`flint-chart: 1.2.2`), and `js/scripts/node-smoke.mjs`
compiles both `scatter.json` and `combo.json` through `globalThis.ntshim.flintchart` in Node.

> Optional full wasm rebuild (downloads pinned `JAVY_VERSION` `v9.1.0` to `bin/javy` via `gh` on
> first run): `make wasm`.

---

## 5 · The ntcharts renderer (optional `ntcharts` checkout)

```bash
cd ~/projects/ntcharts
go test ./spec/... -count=1
go vet ./spec/... && echo "vet clean"
```

**Expect:** `ok  github.com/NimbleMarkets/ntcharts/v2/spec`. This is where `spec.Build`,
`spec.BuildInteractive`, range/combo/categorical builders, and runnable `ExampleBuild_*` tests live.

---

## 6 · The browser leg (`demo/` + optional `ntshim` checkout)

**a. Headless end-to-end browser playground smoke test (in-repo, no browser needed):**

`demo/` compiles the real `flint-edit` model to `GOOS=js GOARCH=wasm` on top of
`nimbleterminal.dev/booba` and `nimbleterminal.dev/ntshim`. Drive the compiled `app.wasm` and
browser compiler bundle headlessly in Node:

```bash
cd ~/projects/flint-ntcharts
task site-smoke        # uses the published ntshim bundle from demo/go.mod
task site-smoke-dev    # uses this checkout's freshly built js/dist/flintchart-shim.mjs
```

**Expect:** `demo/smoke.mjs` verifies Node/browser parity across the Flint 1.2 terminal fixtures
(in `-dev` mode), boots `app.wasm`, renders the initial bar chart, steps with `ctrl+n` to the time
series and example 8 raster image (half-block glyphs), jumps with `alt+9` to the dual-axis Combo
Chart, verifies invalid-JSON error handling, and prints `smoke ok`.

**b. Optional `ntshim` repo check (if checked out at `~/projects/ntshim`):**

```bash
cd ~/projects/ntshim
go test ./... -count=1
go vet ./...
GOOS=js GOARCH=wasm go build ./...
```

---

## 7 · INTERACTIVE — the live TUI (needs a real terminal)

No automated harness has a real TTY, so this check takes ~1 minute by hand.

**Easiest: the split-pane playground.** Edit a spec (with JSON syntax highlighting) on the left,
watch it compile and render on the right on every keystroke:

```bash
task demo                   # or: go run ./cmd/flint-edit
task demo -- -example 8     # start directly on example 8 (Pie Chart, raster)
```

Type in the left pane (starts on example `1/36 · Bar Chart`), and the right pane redraws. Break the
JSON to see the error land on the status line while the last good chart stays up; resize the window
to watch it re-fit. `ctrl+c` quits.

- Press `ctrl+n`: steps through all **36 built-in examples** and wraps back to `1/36`. Works in
  every terminal.
- Press `alt+1`‥`alt+9` (or `ctrl+1`‥`ctrl+9` in a kitty-protocol terminal): jumps straight to
  examples 1–9 (e.g. `alt+2` Timeseries Line, `alt+3` Candlestick, `alt+8` Pie Chart raster,
  `alt+9` Combo Chart). On macOS, `alt+digit` requires the terminal's "Option as Meta" setting.
- Press `ctrl+r` (or `alt+r`): flips the active example between the text and raster renderers.
- Press `ctrl+g`: switches a raster chart between terminal graphics (Kitty / Sixel / iTerm2) and
  half-block glyphs.
- `task gif` re-records `cmd/flint-edit/demo.gif` from `cmd/flint-edit/demo.tape`.

**`flint-tui` hosting path** (file, stdin, and unix socket sources):

```bash
cd ~/projects/flint-ntcharts
go build ./cmd/flint-tui

cat > /tmp/chart.json <<'EOF'
{"data":{"values":[{"m":"Jan","v":120},{"m":"Feb","v":180},{"m":"Mar","v":95},{"m":"Apr","v":210}]},
 "chart_spec":{"chartType":"Bar Chart","encodings":{"x":{"field":"m"},"y":{"field":"v"}}}}
EOF

./flint-tui /tmp/chart.json
```

**Check, in order:**

1. A bar chart fills the window with a status line at the bottom (`flint-tui · file:/tmp/chart.json · WxH`).
2. Use **Arrow keys / Tab** to inspect bars (field values appear on the status line) and **Enter**
   to toggle selection; press **Escape** to clear.
3. **Edit** `/tmp/chart.json` in another pane (change a value or `chartType` to `"Line Chart"`) and
   save — the chart **redraws within ~250 ms**.
4. **Resize** the terminal window — the chart **re-fits** to the new size.
5. Feed it a bad doc (`echo 'nonsense' > /tmp/chart.json`) — an **error appears on the status line
   and the last good chart stays on screen**.
6. Press **`q`** (or `ctrl+c`) — clean exit, terminal restored.

**Socket mode** (agents/scripts pushing updates), in two panes:

```bash
# pane A
./flint-tui --listen /tmp/flint.sock
# pane B
printf '%s' '{"type":"sparkline","width":40,"height":4,"data":{"series":[{"name":"cpu","values":[{"y":1},{"y":5},{"y":2},{"y":8},{"y":3},{"y":9}]}]}}' | nc -U /tmp/flint.sock
```

**Expect:** the sparkline appears in pane A immediately. (This also exercises the direct
`ntcharts-spec` input kind — top-level `"type"`, no `chart_spec`.)

---

## 8 · INTERACTIVE — the browser playground (needs a browser)

```bash
cd ~/projects/flint-ntcharts
task site-serve        # or `task site-serve-dev` to use this checkout's JS compiler bundle
```

Open **http://localhost:8000** and check:

- The full split-pane `flint-edit` playground loads client-side (`compiled ok` on `1/36 · Bar Chart`).
- Editing JSON on the left updates the chart on the right; `ctrl+n` cycles examples (including
  raster and dual-axis combo charts).

You can also inspect the static HTML visual contact sheet (all 36 examples + 61 curated corpus
cases at `72×18`, `44×15`, and `640×360` raster PNGs):

```bash
task gallery-serve     # serves gallery/dist/ at http://localhost:8001/
```

---

## What "all green" means

| Layer | Check | Section |
|---|---|---|
| Native compile → render | `flint-ntcharts` Go suite (`-race`) + `task vet` + render program | 1, 2 |
| WASM ↔ Node byte-parity | `TestParityWithNode` (27/27) | 1 |
| Spec → real renderer | `speccheck` `TestGoldens` (27/27) | 1 |
| TS backend + corpus guard | vitest (21 files / 839 tests) + `tsc --noEmit` + `gen-expected` no-drift | 3 |
| Artifact provenance | `bundle-sha256` + `wasm-sha256` (`task provenance`) + `task smoke-browser` | 4 |
| ntcharts `spec` builders | `ntcharts` `./spec/...` suite | 5 |
| Browser playground + bridge | `task site-smoke` / `task site-smoke-dev` (+ optional `ntshim` suite) | 6 |
| Live TUI | inspect / resize / edit / error / socket / quit | 7 |
| Browser end-to-end | `task site-serve` (`:8000`) & `task gallery-serve` (`:8001`) | 8 |

Sections 0–6 are fully automated. Sections 7–8 are the interactive terminal and browser checks.
