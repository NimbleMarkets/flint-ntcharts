# CHANGELOG

## Unreleased

 * Fix bar, stacked-bar and lollipop category order to match Flint's raster output: semantic sequences (including compass points and months), explicit category lists and ascending/descending measure sorts now apply to vertical and horizontal bars. Values and mark metadata stay attached to their labels. Rebuild the embedded WASM compiler.

 * Add mark identities and original field metadata to bar, scatter and heatmap specs. `flint-tui` supports keyboard inspection, click selection, highlight/clear state and source-field events through the new ntcharts interaction API. Mark IDs are short digests of the row. An aggregated mark carries only its encoded fields and is identified by the fields it groups, so it keeps its ID when its rows are reordered or its total changes. A chart whose marks cannot be made selectable is drawn without selection, with an `interaction-unavailable` warning. `flint-tui` captures the mouse only while a selectable chart is on screen.

 * Update flint-chart to 1.0.1 and rebuild the embedded compiler with Javy 9.1.0. The upstream upgrade alone leaves all 332 supported terminal/pixel corpus outputs unchanged from 0.5.1. Upstream browser interaction APIs are not exposed by the terminal compiler.
 * Update the editor, browser demo dependencies and JavaScript development tools.
 * Update go-analyze/charts to v0.6.4 and report ECharts conversion errors, including unsupported stack configurations.
 * Update ntcharts to v2.10.0, which includes the interaction API (`spec.BuildInteractive`), categorical line and scatter rendering, declarative styling support, and stacked-bar and block-candlestick rendering fixes.
 * Migrate terminal image rendering in `tui.Pane` from `ntcharts/v2/picture` to `nimbleterminal.dev/ntpicture` v0.3.1 (`ntpicture.Picture`), adding Sixel and iTerm2 overlay support through Bubble Tea v2.3's `tea.View.Images` alongside Kitty graphics and half-block glyphs. `NT_KITTY` is the primary Kitty override (`NTCHARTS_KITTY` and `FLINT_KITTY` remain as compatibility aliases).
 * Migrate the browser demo to `nimbleterminal.dev/booba` v0.14.0, `nimbleterminal.dev/ntshim` v0.6.1 (`globalThis.ntshim.flintchart`, keeping `globalThis.boobaShim.flintchart` as an alias), and upstream `charm.land/bubbletea/v2` v2.3.0, retiring the `neomantra/bubbletea/v2` WASM fork replacement.
 * Fix raster bar, line and scatter charts not starting their value axis at zero. ECharts includes zero on a value axis unless it sets `scale: true`, but go-analyze fits the axis to the data, so a bar at the data's minimum drew as nothing. `raster.Sanitize` now gives such an axis `min: 0` when its data are all non-negative, or `max: 0` when they are all non-positive. Axes with `scale: true`, a `min` or a `max` are unchanged.
 * Fix raster line and scatter charts over dates drawing the timestamps as values (and dropping series). go-analyze has no time axis, so `raster.Sanitize` turns a `time` x axis into categories of the series' dates, in order and evenly spaced, with each series one value per slot. Where a series has no point at a time, a line gets the value its segment passes through there (go-analyze cannot connect across nulls) and other series get null. Repeated timestamps receive separate slots so every observation is preserved. Points wrapped in an object (`{"value": [...]}`) are read like bare ones, and a point whose time cannot be parsed is dropped.
 * Fix a measure sort (`value-asc`, `value-desc`) placing a bar whose category is null as if its total were zero.

 * Fix raster candlestick charts drawing every candle flat at its open, or, when the candle count was a multiple of four, regrouping the opens into false candles. The raster renderer builds each candle from the ECharts `[open, close, low, high]` data itself: a tuple of any other length is an error, not a flat candle, a `null` candle or a `"-"` value is a gap, and a leading date or category string is ignored. go-analyze v0.6.4 converts full tuples too, but draws short ones flat.

## v0.3.1 (2026-10-10)

 * Requires ntcharts v2.8.0 in both the main module and browser demo.
 * Native ntcharts specs can render independent left and right Y axes on line, scatter and time-series charts using `y2_axis` and `"y_axis": "right"`. Includes examples and regression tests across terminal sizes. The Flint compiler does not yet emit dual-axis specs.
 * When `g` / `ctrl+g` cannot switch an image to Kitty graphics, the status line now gives ntcharts' reason (probe still pending, terminal not recognized, or probe unanswered), which names the `NTCHARTS_KITTY=supported` override. `FLINT_KITTY` still works as an alias and applies only when `NTCHARTS_KITTY` is not set.
 * The browser demo uses booba-shim v0.4.0, which includes the raster-capable compiler bundle.

## v0.3.0 (2026-10-02)

 * Opt-in raster renderer. Add `"renderer": "raster"` to the input (or pass `envelope.WithRenderer("raster")`) and the compiler returns flint's ECharts option; the new `raster` package draws it as an image with go-analyze. This covers chart types the text renderer cannot draw, such as grouped bars, pies and radars. Where go-analyze draws nothing, `raster.Render` returns `raster.ErrBlank`.
 * `flint-tui` and `flint-edit` show raster charts as Kitty graphics or half-block glyphs, and fall back to the text chart with a `raster-fallback` warning when raster cannot draw one. `FLINT_KITTY=1` forces Kitty graphics where detection misses.
 * Keys: `r` in `flint-tui`, `ctrl+r` in `flint-edit`, flips a chart between the text and raster renderers; `g` / `ctrl+g` switches an image between Kitty graphics and glyphs.
 * `flint-edit` gains a Grouped Bars (raster) example, a `-example N` flag, and the example number and chart type in the lower-right corner.
 * An unknown chart type now suggests the raster renderer in its error.
 * New API: `envelope.ParseResult`, `envelope.Result`, `envelope.WithRenderer`, `compile.Runner.CompileResult`, `tui.RenderFrame`, `tui.FrameOptions`, `tui.Frame`, `tui.Pane`, `tui.ResultCompiler`, `tui.ToggleRenderer`. `tui.Render` is unchanged.
 * Cost: the embedded compiler grows from 1.9 MB to 3.4 MB, and the main module now depends on go-analyze.

## v0.2.1 (2026-10-01)

 * `flint-edit` now runs in the browser: <https://nimblemarkets.github.io/flint-ntcharts/>. It is built from `demo/` and deployed to GitHub Pages on every push to `main`. `task site` builds it; `task site-serve` serves it locally.
 * No library or API changes since v0.2.0.

## v0.2.0 (2026-10-01)

 * Requires ntcharts v2.6.0.
 * New chart types: ECDF Plot, Connected Scatter Plot, Histogram, Calendar Heatmap, and three approximations that report an `info` warning: Bubble Chart (a scatter plot, size not shown), Area Chart (a line chart, no fill) and Lollipop Chart (a bar chart).
 * `logScale_x` / `logScale_y` draw a logarithmic axis on line, scatter, time-series and candlestick charts. Charts or data a log axis cannot show still warn and stay linear.
 * Line, scatter and sparkline charts, and heatmaps with numeric-looking column names, fill the size they are asked for instead of about 45% of the width. **Behavior change:** the compiled spec's `width` / `height` for those charts are larger.
 * Fix bar charts with many categories rendering as an empty axis: they are truncated to the bars the terminal can draw, with an `overflow` warning.
 * `includeZero_y` is honoured on line, time-series and scatter charts. Properties that cannot be honoured (`includeZero_x`, `includeZero_y` on bars) now produce a warning instead of being ignored silently.
 * `flint-edit` gains Log Scale, Heatmap, Histogram and Calendar Heatmap examples.

## v0.1.0 (2026-09-30)

First release.

 * Compile [flint-chart](https://github.com/microsoft/flint-chart) specs to [ntcharts](https://github.com/NimbleMarkets/ntcharts) terminal charts. The compiler is embedded as WebAssembly; no Node.js at run time.
 * Go API: `compile.New`, `Compile`, `CompileRaw`.
 * Chart types: bar, stacked bar, line, time series, scatter, heatmap, candlestick, sparkline.
 * `flint-tui`: live chart window fed by a file, stdin, or a unix socket.
 * `flint-edit`: split-pane playground — edit a spec, watch the chart update.
 * Browser build of the compiler for booba-shim.
 * Requires Go 1.26.8+. Built on flint-chart 0.5.1 and ntcharts v2.5.0.
