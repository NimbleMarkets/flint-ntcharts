# CHANGELOG

## v0.4.0 (2026-12-16)

 * Requires `flint-chart` 1.2.1 and `ntcharts` v2.11.0 (both Go modules), adding range/floating/dumbbell/boxplot bars (`*spec.RangeBarModel`), linear X/Y axis reversal, numeric line X-axis pins (`x_axis.min` / `x_axis.max`), axis/tick hiding (`show` / `show_labels`), reference rules and per-category Bullet Chart target markers (`Spec.References`), stepped heatmap class breaks (`heat.breaks`), line vertex `Symbol`s, `legend_position: "series-end"`, and interactive mark inspection/selection across `line`, `timeseries`, `combo`, and `range` models alongside `bar`, `scatter`, and `heatmap`. Rebuild the embedded compiler with Javy 9.1.0.
 * Expand native terminal chart coverage to **30 supported chart types**: add **Bump Chart** (reversed rank Y axis, `•` rank vertices, `series-end` labels), **Waterfall Chart** (cumulative floating bridge bars colored by rise, fall, and total/subtotal), **Gantt Chart** (horizontal date/numeric interval bars colored by phase), **Boxplot** (5-number summary whiskers, IQR box, and median tick), **Bullet Chart** (horizontal bars with per-category `┃` target markers), and **Bar Table** (horizontal ranked bars with pre-overflow top-N + `"Others"` rollup and `%` share labels), and upgrade **Ranged Dot Plot** from an approximation to native dumbbell range spans (`○───•`) and **Slope Chart** to 2+ periods (marking intermediate vertices on 3+ period slopegraphs).
 * Support the full Flint 1.2 specification surface: wrap-around cyclic color schemes (`horizon`, `wheel`, `romao`, `twilight`, `twilightshifted`), full Vega/ColorBrewer diverging and categorical palettes, bound category colors (`semantic_types.<field>.colors` and `encoding.colors`), encoding-level color controls (`scheme` name or inline hex stop array, `reverse`, `domain`, `mid`, `bins`), automatic skewed stepped diverging heatmap classes (`heat.breaks` + class chip legend), encoding string shorthand and two-axis `transform` (`chartType` + `arrange` + legacy `pivot`), `options.locale` with QuickJS-safe `Intl` fallback warnings, `field_display_names` and per-channel `encoding.title` (`string | null`), `encoding.axis: false` / `encoding.labels: false`, reversed quantitative axes, grounding of all 14 Flint `theme_spec` presets (`series-end` collision-dodged right-margin labels, value-label policies, line points, editorial top/bottom house rules), editorial `chart_spec.label` kicker and `chart_spec.source` attribution rows in `tui.FramedViewWithMeta`, and declarative `updates` (`annotate-reference` rules/targets and `set-style` initial `highlight_ids`, emitting `updates-not-compiled` info notes for runtime-only ops).
 * Migrate terminal image rendering in `tui.Pane` from `ntcharts/v2/picture` to `nimbleterminal.dev/ntpicture` v0.3.1 (`ntpicture.Picture`), adding Sixel and iTerm2 overlay support through Bubble Tea v2.3's `tea.View.Images` alongside Kitty graphics and half-block glyphs. `NT_KITTY` is the primary Kitty override (`NTCHARTS_KITTY` and `FLINT_KITTY` remain as compatibility aliases).
 * Migrate the browser demo to `nimbleterminal.dev/booba` v0.14.0, `nimbleterminal.dev/ntshim` v0.6.1 (`globalThis.ntshim.flintchart`, keeping `globalThis.boobaShim.flintchart` as an alias), and upstream `charm.land/bubbletea/v2` v2.3.0, retiring the `neomantra/bubbletea/v2` WASM fork replacement.
 * Add mark identities and original field metadata to bar, grouped-bar, bullet, bar-table, waterfall, Gantt, boxplot, ranged-dot, scatter and heatmap specs (and to line, slope, bump, time-series and combo specs when `interaction_spec` or `updates` is present). `flint-tui` supports keyboard inspection, click selection, highlight/clear state and source-field events through `spec.BuildInteractive`, framed with title, legend and axis titles. Mark IDs are short digests of the row; aggregated or combined marks carry only their grouped/encoded fields and keep stable IDs across row reordering or value changes. `flint-tui` captures the mouse only while a mark-bearing selectable chart is on screen.
 * New chart types from flint 1.1: Grouped Bar Chart (bar by bar, following flint's dodge plan), Pyramid Chart, Density Plot (flint's KDE), Range Area Chart (both edges), Streamgraph (approximated), and Regression (flint's six fit methods, the fit drawn beneath the points). Approximations report an `info` warning (`chart-type-approximated`).
 * Terminal styling and framing: `tui.FramedView` and `tui.FramedViewWithMeta` draw kickers, titles, subtitles, coloured series legends (`top`, `bottom`, `series-end`) or heatmap ramps (continuous and stepped class chips), axis titles, source attributions, and house rules around the plot, shedding chrome gracefully when rows are tight. Value axes use nice round ticks (`options.nice_ticks`); bars show value labels where they fit (`options.show_values` / `chartProperties.valueLabels`); multi-series scatter plots vary symbols; line, scatter and range-bar plots draw a zero line when Y crosses zero; `chartProperties` adds `orientation`, `labelStride`, `valueLabels` and `legend`.
 * Bars follow flint 1.1's banded axes and category ordering: semantic sequences (compass points, months, weekdays), explicit JSON category lists, date order (`2021`, `2021-03`, `2021-03-14`), and ascending/descending measure sorts (including `null` categories) apply to vertical and horizontal bars. Duplicate rows on a bar combine by `resolvePivotAggregate` (sum, or average for intensive measures and `Number`) with `rows-combined`, facets merge with `facets-merged`, negative bars draw below zero, and long nominal names either ellipsize (`labels-shortened`) or switch to horizontal bars (`bars-horizontal`). Histogram bins are named compactly by their start edges.
 * Regular gapless date lines with room for every label draw on date slots so each label sits under its point; sparklines resample across the chart's width and draw multiple series as one line chart; numeric line charts far from zero fit `x_axis.min` / `x_axis.max` (`includeZero_x` overrides); scatter plots transpose a categorical Y beside a quantitative X (`axes-transposed`) and draw temporal X on a time axis; flattened facets receive distinct colours.
 * **Behavior change:** unfaithful chart shapes are declined with a clear error naming the fields instead of drawing an empty or misleading chart: bars with no quantitative axis, a line chart whose Y is not a measure, a scatter plot on two categorical axes, and a faceted candlestick chart.
 * Update `go-analyze/charts` to v0.6.4 and overhaul `raster`: report ECharts conversion errors; reconstruct candlestick `[open, close, low, high]` tuples and gaps instead of drawing flat dashes; place numeric and time X series on up to 360 evenly spaced slots across round/fitted bounds without padding single-sign datasets across zero (preserving explicit `null` line gaps and wrapped points); unstack range-area lines with matching low/high edge styles and legend swatches; render `themeRiver` streamgraphs as lines; round fractional Flint 1.1 compact sizes; format sub-unit values to 3 significant digits; add plot padding, nice value ticks, non-colliding rightmost X date labels, horizontal top/bottom legends clear of the title, and zero baselines on unpinned value axes; and return `raster.ErrUnsupported` for category-Y points and non-monotonic connected-scatter paths so viewers fall back to text.
 * Expand `flint-edit` to 36 built-in examples covering all new Flint 1.1 and 1.2 chart families (example 8 is a raster Pie Chart). Examples may carry `info` notes.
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
