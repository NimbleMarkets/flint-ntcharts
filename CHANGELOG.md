# CHANGELOG

## Unreleased

 * Requires `flint-chart` 1.2.1 and `ntcharts` v2.10.0 (both Go modules), which includes the interaction API (`spec.BuildInteractive`), categorical line and scatter rendering, declarative styling support (`tick_labels`, `show_values`, `symbol`, `zero_line`, `nice_ticks`, `legend_position`), and stacked-bar and block-candlestick rendering fixes. Rebuild the embedded compiler with Javy 9.1.0.
 * Support Flint 1.2 capabilities: multi-period Slope Charts (`>= 2` periods), wrap-around cyclic color schemes (`horizon`, `wheel`, `romao`, `twilight`, `twilightshifted`) with half-open discrete sampling, full Vega/ColorBrewer diverging and categorical palettes, explicit `encoding.scheme` overrides, bound category colors (`semantic_types.<field>.colors`), and lopsided diverging heatmap ramps centered on `domainMid` (0 by default for zero-crossing domains).
 * Migrate terminal image rendering in `tui.Pane` from `ntcharts/v2/picture` to `nimbleterminal.dev/ntpicture` v0.3.1 (`ntpicture.Picture`), adding Sixel and iTerm2 overlay support through Bubble Tea v2.3's `tea.View.Images` alongside Kitty graphics and half-block glyphs. `NT_KITTY` is the primary Kitty override (`NTCHARTS_KITTY` and `FLINT_KITTY` remain as compatibility aliases).
 * Migrate the browser demo to `nimbleterminal.dev/booba` v0.14.0, `nimbleterminal.dev/ntshim` v0.6.1 (`globalThis.ntshim.flintchart`, keeping `globalThis.boobaShim.flintchart` as an alias), and upstream `charm.land/bubbletea/v2` v2.3.0, retiring the `neomantra/bubbletea/v2` WASM fork replacement.
 * Add mark identities and original field metadata to bar, grouped-bar, scatter and heatmap specs. `flint-tui` supports keyboard inspection, click selection, highlight/clear state and source-field events through `spec.BuildInteractive`, framed with title, legend and axis titles. Mark IDs are short digests of the row; aggregated or combined marks carry only their grouped/encoded fields and keep stable IDs across row reordering or value changes. A chart whose marks cannot be made selectable draws without selection with an `interaction-unavailable` warning, and `flint-tui` captures the mouse only while a selectable chart is on screen.
 * New chart types from flint 1.1 (24 supported types in all): Grouped Bar Chart (bar by bar, following flint's dodge plan), Pyramid Chart, Density Plot (flint's KDE), Range Area Chart (both edges), Streamgraph and Ranged Dot Plot (approximated), and Regression (flint's six fit methods, the fit drawn beneath the points). Approximations report an `info` warning (`chart-type-approximated`).
 * Terminal styling and framing: `tui.FramedView` draws titles, subtitles, coloured series legends or heatmap ramps, and axis titles around the plot, shedding chrome gracefully when rows are tight. Value axes use nice round ticks (`options.nice_ticks`); bars show value labels where they fit (`options.show_values` / `chartProperties.valueLabels`); multi-series scatter plots vary symbols; line and scatter plots draw a zero line when Y crosses zero; `theme_spec` applies Flint series inks; `chartProperties` adds `orientation`, `labelStride`, `valueLabels` and `legend`.
 * Bars follow flint 1.1's banded axes and category ordering: semantic sequences (compass points, months, weekdays), explicit JSON category lists, date order (`2021`, `2021-03`, `2021-03-14`), and ascending/descending measure sorts (including `null` categories) apply to vertical and horizontal bars. Duplicate rows on a bar combine by `resolvePivotAggregate` (sum, or average for intensive measures and `Number`) with `rows-combined`, facets merge with `facets-merged`, negative bars draw below zero, and long nominal names either ellipsize (`labels-shortened`) or switch to horizontal bars (`bars-horizontal`). Histogram bins are named compactly by their start edges.
 * Regular gapless date lines with room for every label draw on date slots so each label sits under its point; sparklines resample across the chart's width and draw multiple series as one line chart; numeric line charts far from zero report `x-axis-from-zero`; scatter plots transpose a categorical Y beside a quantitative X (`axes-transposed`) and draw temporal X on a time axis; flattened facets receive distinct colours.
 * **Behavior change:** unfaithful chart shapes are declined with a clear error naming the fields instead of drawing an empty or misleading chart: bars with no quantitative axis, a line chart whose Y is not a measure, a scatter plot on two categorical axes, and a faceted candlestick chart.
 * Update `go-analyze/charts` to v0.6.4 and overhaul `raster`: report ECharts conversion errors; reconstruct candlestick `[open, close, low, high]` tuples and gaps instead of drawing flat dashes; place numeric and time X series on up to 360 evenly spaced slots across round/fitted bounds without padding single-sign datasets across zero (preserving explicit `null` line gaps and wrapped points); unstack range-area lines with matching low/high edge styles and legend swatches; render `themeRiver` streamgraphs as lines; round fractional Flint 1.1 compact sizes; format sub-unit values to 3 significant digits; add plot padding, nice value ticks, non-colliding rightmost X date labels, horizontal top/bottom legends clear of the title, and zero baselines on unpinned value axes; and return `raster.ErrUnsupported` for category-Y points and non-monotonic connected-scatter paths so viewers fall back to text.
 * Expand `flint-edit` to 30 built-in examples (example 8 is now a raster Pie Chart, since Grouped Bars render natively in text). Examples may carry `info` notes.
 * Add `internal/gallery` (`task gallery`, `task gallery-all`, `task gallery-serve`), an HTML contact-sheet generator rendering `flint-edit` examples and Flint corpus cases cell-by-cell at `72×18` and `44×15` terminal sizes alongside interactive mark selection and `640×360` raster PNGs, with `-compare` baseline diffing.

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
