package tui

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"

	"charm.land/lipgloss/v2"
	"github.com/charmbracelet/x/ansi"

	"github.com/NimbleMarkets/flint-ntcharts/envelope"
	"github.com/NimbleMarkets/ntcharts/v2/canvas"
	"github.com/NimbleMarkets/ntcharts/v2/spec"
)

// FramedView draws a chart the way a reader needs it in a terminal: its title,
// the names of its colours, and what its axes measure, around the plot.
// ntcharts' spec.Build draws the plot alone, so the frame takes the rows it
// needs from the height and builds the plot in the rest:
//
//	Title · subtitle                       (when the spec has a title)
//	revenue              ■ USA ■ China     (Y axis title; legend on top)
//	<plot>
//	                              device   (X axis title, with room)
//
// The legend names each series in its colour (■ for bars and areas, ─ for
// lines, the series' symbol for points) or, for a heatmap, shows the ramp
// from its lowest value to its highest. Options.LegendPosition moves it
// below the plot, places it at series ends, or turns it off.
func FramedView(s spec.Spec, w, h int) (string, error) {
	return FramedViewWithMeta(s, nil, w, h)
}

// FramedViewWithMeta renders FramedView with optional Flint 1.2 editorial
// chrome (kicker label, source attribution, header/footer rules) and
// series-end direct labels.
func FramedViewWithMeta(s spec.Spec, meta *envelope.FrameMeta, w, h int) (string, error) {
	top, bottom, plotW, plotH, useSeriesEnd, err := frameLayout(s, meta, w, h)
	if err != nil {
		return "", err
	}
	s.Width, s.Height = plotW, plotH
	model, err := spec.Build(s)
	if err != nil {
		return "", err
	}
	v, ok := model.(interface{ View() string })
	if !ok {
		return "", fmt.Errorf("chart model %T has no View", model)
	}
	plotText := v.View()
	if useSeriesEnd {
		right := seriesEndRows(s, model, w-plotW, plotH)
		plotText = joinPlotRight(plotText, right, plotW)
	}
	rows := append(append(top, plotText), bottom...)
	return strings.Join(rows, "\n"), nil
}

func frameChrome(s spec.Spec, w, h int) (top, bottom []string, plot int, err error) {
	top, bottom, _, plot, _, err = frameLayout(s, nil, w, h)
	return top, bottom, plot, err
}

func seriesEndReserve(s spec.Spec, w int) (rightW int, ok bool) {
	if s.Options.LegendPosition != spec.LegendSeriesEnd {
		return 0, false
	}
	if s.Type != spec.ChartTypeLine && s.Type != spec.ChartTypeTimeSeries {
		return 0, false
	}
	if len(s.Data.Series) < 2 || len(s.Data.Series) > 8 {
		return 0, false
	}
	maxName := 0
	count := 0
	for _, ser := range s.Data.Series {
		if ser.Name == "" || strings.HasPrefix(ser.Name, "__") || len(ser.Values) == 0 {
			continue
		}
		count++
		maxName = max(maxName, ansi.StringWidth(ser.Name))
	}
	if count < 2 {
		return 0, false
	}
	capW := max(8, w/3)
	rightW = min(capW, maxName+3)
	if w-rightW < 22 {
		return 0, false
	}
	return rightW, true
}

func frameLayout(s spec.Spec, meta *envelope.FrameMeta, w, h int) (top, bottom []string, plotW, plotH int, useSeriesEnd bool, err error) {
	if w < 1 || h < 1 {
		return nil, nil, 0, 0, false, fmt.Errorf("frame: bad size %dx%d", w, h)
	}
	faint := lipgloss.NewStyle().Faint(true)

	rightW, useSeriesEnd := seriesEndReserve(s, w)
	plotW = w - rightW

	var titleRows []string
	if s.Title != "" {
		title := lipgloss.NewStyle().Bold(true).Render(ansi.Truncate(s.Title, w, "…"))
		if s.Subtitle != "" && ansi.StringWidth(s.Title)+3 < w {
			title += faint.Render(ansi.Truncate(" · "+s.Subtitle, w-ansi.StringWidth(s.Title), "…"))
		}
		titleRows = append(titleRows, title)
	}

	var kickerRow, topRuleRow, sourceRow, bottomRuleRow string
	if meta != nil {
		if meta.TopRule {
			topRuleRow = faint.Render(strings.Repeat("─", w))
		}
		if meta.Label != "" {
			kickerRow = faint.Bold(true).Render(ansi.Truncate(strings.ToUpper(meta.Label), w, "…"))
		}
		if meta.Source != "" {
			sourceRow = faint.Render(ansi.Truncate(meta.Source, w, "…"))
		}
		if meta.BottomRule {
			bottomRuleRow = faint.Render(strings.Repeat("─", w))
		}
	}

	position := s.Options.LegendPosition
	if position == "" {
		position = spec.LegendTop
	}
	var legend []string
	if useSeriesEnd {
		legend = nil
	} else {
		if position == spec.LegendSeriesEnd {
			position = spec.LegendTop
		}
		legendSpec := s
		legendSpec.Options.LegendPosition = position
		legend = legendRows(legendSpec, w)
	}

	// What the axes measure. A horizontal bar chart measures across, so its
	// value title goes under the plot and its category title above.
	across, up := s.XAxis.Title, s.YAxis.Title
	if s.Type == spec.ChartTypeBar && s.Options.Orientation == spec.OrientationHorizontal {
		across, up = up, across
	}
	if s.Type == spec.ChartTypeSparkline || s.Type == spec.ChartTypeHeatmap {
		up = ""
	}

	// Rows the plot cannot do without: range bars share a value axis below the task rows.
	need := 4
	if s.Type == spec.ChartTypeBar && s.Options.Orientation == spec.OrientationHorizontal {
		n := len(s.XAxis.Labels)
		if n == 0 {
			n = len(spec.DeriveBarLabels(s.Data))
		}
		if spec.IsRangeBar(s) {
			axisRows := 0
			if s.YAxis.Show == nil || *s.YAxis.Show {
				axisRows++
				if s.YAxis.ShowLabels == nil || *s.YAxis.ShowLabels {
					axisRows++
				}
			}
			need = max(need, n+axisRows)
		} else {
			need = max(need, 2*n-1)
		}
	}

	// Lay the chrome out, then give it up a piece at a time until the plot
	// has the rows it needs.
	for drop := 0; ; drop++ {
		roomy := drop < 1
		top, bottom = nil, nil
		if drop < 2 && topRuleRow != "" {
			top = append(top, topRuleRow)
		}
		if drop < 3 && kickerRow != "" {
			top = append(top, kickerRow)
		}
		if drop < 4 {
			top = append(top, titleRows...)
		}
		upHere := up
		if drop >= 3 {
			upHere = ""
		}
		if drop < 5 && len(legend) > 0 {
			switch position {
			case spec.LegendTop:
				rows := rightAligned(legend, w)
				if !roomy && upHere != "" && ansi.StringWidth(upHere)+2+ansi.StringWidth(legend[0]) <= w {
					rows[0] = faint.Render(upHere) + strings.Repeat(" ", w-ansi.StringWidth(upHere)-ansi.StringWidth(legend[0])) + legend[0]
					upHere = ""
				}
				top = append(top, rows...)
				if roomy && upHere == "" {
					top = append(top, "")
				}
			case spec.LegendBottom:
				if roomy {
					bottom = append(bottom, "")
				}
				bottom = append(bottom, rightAligned(legend, w)...)
			}
		}
		if upHere != "" {
			top = append(top, faint.Render(ansi.Truncate(upHere, w, "…")))
		}
		if drop < 2 && sourceRow != "" {
			bottom = append(bottom, sourceRow)
		}
		if drop < 2 && bottomRuleRow != "" {
			bottom = append(bottom, bottomRuleRow)
		}
		plotH = h - len(top) - len(bottom)
		if drop < 2 && across != "" && s.Type != spec.ChartTypeSparkline && plotH-1 >= 10 {
			bottom = append([]string{strings.Repeat(" ", max(0, plotW-ansi.StringWidth(across))) + faint.Render(ansi.Truncate(across, plotW, "…"))}, bottom...)
		}
		plotH = h - len(top) - len(bottom)
		if roomy && len(legend) > 0 && plotH < max(need, 10) {
			continue // room around the legend only beside a roomy plot
		}
		if plotH >= need || drop >= 5 {
			break
		}
	}
	plotH = h - len(top) - len(bottom)
	if plotH < 4 { // too small for chrome: the plot alone
		top, bottom, plotW, plotH, useSeriesEnd = nil, nil, w, h, false
	}
	return top, bottom, plotW, plotH, useSeriesEnd, nil
}

type lineRangeReader interface {
	ViewMinY() float64
	ViewMaxY() float64
	GraphHeight() int
	XStep() int
	Origin() canvas.Point
}

// seriesEndRows places collision-dodged coloured series labels in a right-hand
// margin of width rightW across plotH rows, aligned with each series' final Y.
func seriesEndRows(s spec.Spec, built any, rightW, plotH int) []string {
	rows := make([]string, max(1, plotH))
	if rightW < 4 || plotH < 1 {
		return rows
	}

	var minY, maxY float64
	graphH := max(1, plotH-2)
	botRow := graphH - 1
	if rr, ok := built.(lineRangeReader); ok && rr.GraphHeight() > 0 {
		minY, maxY = rr.ViewMinY(), rr.ViewMaxY()
		graphH = rr.GraphHeight()
		botRow = graphH - 1
		if rr.XStep() > 0 {
			botRow = min(botRow, rr.Origin().Y-1)
		}
	} else {
		minY, maxY = math.Inf(1), math.Inf(-1)
		for _, ser := range s.Data.Series {
			for _, p := range ser.Values {
				v := p.Y
				if s.YAxis.Reverse {
					v = -v
				}
				minY, maxY = math.Min(minY, v), math.Max(maxY, v)
			}
		}
		if s.YAxis.Min != nil {
			v := *s.YAxis.Min
			if s.YAxis.Reverse {
				maxY = -v
			} else {
				minY = v
			}
		}
		if s.YAxis.Max != nil {
			v := *s.YAxis.Max
			if s.YAxis.Reverse {
				minY = -v
			} else {
				maxY = v
			}
		}
	}
	botRow = max(0, min(plotH-1, botRow))

	type item struct {
		name   string
		colour string
		target int
		row    int
	}
	var items []item
	lastByName := map[string]int{}
	for i, ser := range s.Data.Series {
		lastByName[ser.Name] = i
	}
	for i, ser := range s.Data.Series {
		if ser.Name == "" || strings.HasPrefix(ser.Name, "__") || lastByName[ser.Name] != i || len(ser.Values) == 0 {
			continue
		}
		endY := ser.Values[len(ser.Values)-1].Y
		if s.YAxis.Reverse {
			endY = -endY
		}
		r := botRow / 2
		if maxY > minY {
			var frac float64
			if s.YAxis.Scale == spec.ScaleLog && endY > 0 && minY > 0 && maxY > minY {
				frac = (math.Log10(maxY) - math.Log10(endY)) / (math.Log10(maxY) - math.Log10(minY))
			} else {
				frac = (maxY - endY) / (maxY - minY)
			}
			frac = math.Max(0, math.Min(1, frac))
			r = int(math.Round(frac * float64(botRow)))
		}
		items = append(items, item{
			name:   ser.Name,
			colour: seriesColour(s, ser, i),
			target: max(0, min(botRow, r)),
		})
	}
	if len(items) == 0 {
		return rows
	}

	sort.SliceStable(items, func(a, b int) bool { return items[a].target < items[b].target })
	// Forward pass: push overlapping labels down by 1 row.
	for i := range items {
		r := items[i].target
		if i > 0 && r <= items[i-1].row {
			r = items[i-1].row + 1
		}
		items[i].row = r
	}
	// Backward pass: pull labels that overflowed botRow back up without crossing.
	maxRow := max(botRow, min(plotH-1, len(items)-1))
	if items[len(items)-1].row > maxRow {
		items[len(items)-1].row = maxRow
		for i := len(items) - 2; i >= 0; i-- {
			if items[i].row >= items[i+1].row {
				items[i].row = max(0, items[i+1].row-1)
			}
		}
	}

	nameBudget := max(1, rightW-3)
	for _, it := range items {
		if it.row < 0 || it.row >= len(rows) || rows[it.row] != "" {
			continue
		}
		st := lipgloss.NewStyle()
		if it.colour != "" {
			st = st.Foreground(lipgloss.Color(it.colour))
		}
		label := " " + st.Render("─") + " " + ansi.Truncate(it.name, nameBudget, "…")
		rows[it.row] = label
	}
	return rows
}

func joinPlotRight(plotText string, right []string, plotW int) string {
	if len(right) == 0 {
		return plotText
	}
	lines := strings.Split(plotText, "\n")
	for i := range lines {
		if i < len(right) && right[i] != "" {
			pad := max(0, plotW-ansi.StringWidth(lines[i]))
			lines[i] = lines[i] + strings.Repeat(" ", pad) + right[i]
		}
	}
	return strings.Join(lines, "\n")
}

// rightAligned pads each row on the left to w columns, so the legend ends
// where the plot does.
func rightAligned(rows []string, w int) []string {
	out := make([]string, len(rows))
	for i, r := range rows {
		out[i] = strings.Repeat(" ", max(0, w-ansi.StringWidth(r))) + r
	}
	return out
}

// legendRows lays the legend out in at most two rows of w columns; entries
// that do not fit are counted in a final "+N".
func legendRows(s spec.Spec, w int) []string {
	if s.Options.LegendPosition == spec.LegendNone {
		return nil
	}
	if s.Type == spec.ChartTypeHeatmap {
		if ramp := heatRamp(s, w); ramp != "" {
			return []string{ramp}
		}
		return nil
	}
	series := s.Data.Series
	if len(series) < 2 && !s.Options.ShowLegend {
		return nil
	}
	// A name appears once, as its last series draws it (a regression's
	// points after its fitted curve).
	last := map[string]int{}
	for i, ser := range series {
		last[ser.Name] = i
	}
	var entries []string
	for i, ser := range series {
		if ser.Name == "" || strings.HasPrefix(ser.Name, "__") || last[ser.Name] != i {
			continue
		}
		if len(series) == 1 && len(ser.Values) > 0 && w >= 9 {
			from, to, paired := strings.Cut(ser.Name, " → ")
			if paired {
				var startSym, endSym string
				hasEndpoints := false
				for _, vp := range ser.Values {
					if vp.StartSymbol != "" && vp.EndSymbol != "" {
						hasEndpoints = true
						if vp.StartSymbol != vp.EndSymbol {
							startSym, endSym = vp.StartSymbol, vp.EndSymbol
							break
						}
					}
				}
				if startSym == "" && hasEndpoints {
					startSym, endSym = "○", "•"
				}
				if startSym != "" && endSym != "" {
					half := max(1, (w-7)/2)
					entries = append(entries, startSym+" "+ansi.Truncate(from, half, "…")+" → "+endSym+" "+ansi.Truncate(to, half, "…"))
					continue
				}
			}
		}
		mark := "■"
		switch {
		case s.Type == spec.ChartTypeScatter && ser.Symbol != "":
			mark = ser.Symbol
		case s.Type == spec.ChartTypeScatter:
			mark = "•"
		case ser.Type == "line" || s.Type == spec.ChartTypeLine || s.Type == spec.ChartTypeTimeSeries:
			mark = "─"
		}
		style := lipgloss.NewStyle()
		if c := seriesColour(s, ser, i); c != "" {
			style = style.Foreground(lipgloss.Color(c))
		}
		entries = append(entries, style.Render(mark)+" "+ansi.Truncate(ser.Name, max(4, w/3), "…"))
	}
	if len(entries) == 0 {
		return nil
	}
	var rows []string
	row := ""
	for i, e := range entries {
		if ansi.StringWidth(e) > w {
			e = ansi.Truncate(e, w, "…")
		}
		next := e
		if row != "" {
			next = row + "   " + e
		}
		if ansi.StringWidth(next) <= w {
			row = next
			continue
		}
		rows = append(rows, row)
		row = e
		if len(rows) == 2 {
			more := fmt.Sprintf("+%d", len(entries)-i)
			last := rows[1]
			for ansi.StringWidth(last)+3+len(more) > w && strings.Contains(last, "   ") {
				last = last[:strings.LastIndex(last, "   ")]
			}
			rows[1] = last + "   " + more
			return rows
		}
	}
	return append(rows, row)
}

// seriesColour is the colour ntcharts draws a series in: its own, else the
// theme palette's.
func seriesColour(s spec.Spec, ser spec.Series, i int) string {
	if ser.Color != "" {
		return ser.Color
	}
	if i < len(s.Theme.Palette) {
		return s.Theme.Palette[i]
	}
	return ""
}

// heatRamp shows a heatmap's colours from its lowest value to its highest:
// "12 ■■■■■■■■ 98", or stepped class intervals when Heat.Breaks is set.
func heatRamp(s spec.Spec, w int) string {
	stops := s.Theme.Gradient
	if len(stops) < 2 || s.Heat == nil {
		return ""
	}
	label := func(v float64) string { return strconv.FormatFloat(v, 'g', 3, 64) }
	if len(s.Heat.Breaks) > 0 && len(stops) >= len(s.Heat.Breaks)+1 {
		nClasses := len(s.Heat.Breaks) + 1
		var chips []string
		for i := 0; i < nClasses; i++ {
			sw := lipgloss.NewStyle().Foreground(lipgloss.Color(stops[i])).Render("■")
			var text string
			switch {
			case i == 0:
				text = "<" + label(s.Heat.Breaks[0])
			case i == nClasses-1:
				text = "≥" + label(s.Heat.Breaks[len(s.Heat.Breaks)-1])
			default:
				text = label(s.Heat.Breaks[i-1]) + "–" + label(s.Heat.Breaks[i])
			}
			chips = append(chips, sw+" "+text)
		}
		full := strings.Join(chips, "  ")
		if ansi.StringWidth(full) <= w {
			return full
		}
	}
	lo, hi := math.Inf(1), math.Inf(-1)
	for _, c := range s.Heat.Cells {
		lo, hi = math.Min(lo, c.Z), math.Max(hi, c.Z)
	}
	for _, row := range s.Heat.Matrix {
		for _, z := range row {
			lo, hi = math.Min(lo, z), math.Max(hi, z)
		}
	}
	if s.Heat.MinValue != nil {
		lo = *s.Heat.MinValue
	}
	if s.Heat.MaxValue != nil {
		hi = *s.Heat.MaxValue
	}
	if math.IsInf(lo, 0) || math.IsInf(hi, 0) {
		return ""
	}
	cells := min(16, w-ansi.StringWidth(label(lo))-ansi.StringWidth(label(hi))-2)
	if cells < 4 {
		return ""
	}
	var b strings.Builder
	b.WriteString(label(lo) + " ")
	for i := 0; i < cells; i++ {
		t := float64(i) / float64(cells-1)
		b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color(stops[int(math.Round(t*float64(len(stops)-1)))])).Render("■"))
	}
	b.WriteString(" " + label(hi))
	return b.String()
}
