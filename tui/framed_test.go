package tui

import (
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"

	"github.com/NimbleMarkets/flint-ntcharts/envelope"
	"github.com/NimbleMarkets/ntcharts/v2/spec"
)

func framedLines(t *testing.T, s spec.Spec, w, h int) []string {
	t.Helper()
	v, err := FramedView(s, w, h)
	if err != nil {
		t.Fatal(err)
	}
	return strings.Split(ansi.Strip(v), "\n")
}

func stackedBars() spec.Spec {
	return spec.Spec{Type: spec.ChartTypeBar, Title: "Units by device", Subtitle: "2026",
		XAxis: spec.XAxis{Title: "device", Labels: []string{"Laptop", "Phone"}}, YAxis: spec.YAxis{Title: "units"},
		Options: spec.Options{Stacked: true, ShowLegend: true},
		Data: spec.Data{Series: []spec.Series{
			{Name: "USA", Color: "#4e79a7", Values: []spec.DataPoint{{Y: 3}, {Y: 5}}},
			{Name: "China", Color: "#f28e2c", Values: []spec.DataPoint{{Y: 2}, {Y: 4}}},
		}}}
}

func TestFramedViewNamesTitleLegendAndAxes(t *testing.T) {
	lines := framedLines(t, stackedBars(), 40, 16)
	if len(lines) != 16 {
		t.Fatalf("%d rows, want the 16 asked for", len(lines))
	}
	if lines[0] != "Units by device · 2026" {
		t.Fatalf("title row = %q", lines[0])
	}
	// With room, the legend ends where the plot does, on its own row, and
	// the Y title's row keeps it clear of the plot.
	if strings.TrimSpace(lines[1]) != "■ USA   ■ China" || ansi.StringWidth(lines[1]) != 40 {
		t.Fatalf("legend row = %q", lines[1])
	}
	if strings.TrimSpace(lines[2]) != "units" {
		t.Fatalf("Y title row = %q", lines[2])
	}
	if strings.TrimSpace(lines[15]) != "device" {
		t.Fatalf("X title row = %q", lines[15])
	}
}

func TestFramedViewSharesTheLegendRowWhenTight(t *testing.T) {
	lines := framedLines(t, stackedBars(), 40, 12)
	if !strings.HasPrefix(lines[1], "units") || !strings.HasSuffix(lines[1], "■ USA   ■ China") {
		t.Fatalf("Y title and legend row = %q", lines[1])
	}
}

func TestFramedViewLegendPosition(t *testing.T) {
	s := stackedBars()
	s.Options.LegendPosition = spec.LegendBottom
	lines := framedLines(t, s, 40, 16)
	if !strings.Contains(lines[len(lines)-1], "■ USA") {
		t.Fatalf("legend not at the bottom: %q", lines[len(lines)-1])
	}
	s.Options.LegendPosition = spec.LegendNone
	if v := strings.Join(framedLines(t, s, 40, 16), "\n"); strings.Contains(v, "■") {
		t.Fatalf("legend drawn with position none:\n%s", v)
	}
}

func TestFramedViewLeavesASmallPlotAlone(t *testing.T) {
	lines := framedLines(t, stackedBars(), 40, 5)
	if lines[0] == "Units by device · 2026" {
		t.Fatal("a 5-row plot must not give rows to chrome")
	}
}

func TestFramedViewShowsAHeatmapRamp(t *testing.T) {
	s := spec.Spec{Type: spec.ChartTypeHeatmap, Theme: spec.Theme{Gradient: []string{"#000000", "#ffffff"}},
		XAxis: spec.XAxis{Labels: []string{"a", "b"}}, YAxis: spec.YAxis{Labels: []string{"r"}},
		Heat: &spec.HeatData{Cells: []spec.HeatCell{{X: 0, Y: 0, Z: 12}, {X: 1, Y: 0, Z: 98}}}}
	lines := framedLines(t, s, 40, 12)
	if ramp := strings.TrimSpace(lines[0]); !strings.HasPrefix(ramp, "12 ■") || !strings.HasSuffix(lines[0], "■ 98") {
		t.Fatalf("ramp row = %q", lines[0])
	}
	if strings.TrimSpace(lines[1]) != "" {
		t.Fatalf("the ramp must keep a row clear of the plot: %q", lines[1])
	}
}

func TestFramedViewSeriesEndEditorialChromeAndSteppedRamp(t *testing.T) {
	line := spec.Spec{
		Type:  spec.ChartTypeLine,
		Title: "Alpha overtakes Beta",
		XAxis: spec.XAxis{Type: spec.XAxisCategory, Labels: []string{"2023", "2024", "2025"}},
		Options: spec.Options{
			LegendPosition: spec.LegendSeriesEnd,
			NiceTicks:      true,
		},
		Data: spec.Data{Series: []spec.Series{
			{Name: "Alpha", Color: "#006ba2", Values: []spec.DataPoint{{X: "2023", Y: 10}, {X: "2024", Y: 25}, {X: "2025", Y: 42}}},
			{Name: "Beta", Color: "#3ebcd2", Values: []spec.DataPoint{{X: "2023", Y: 30}, {X: "2024", Y: 22}, {X: "2025", Y: 18}}},
		}},
	}
	meta := &envelope.FrameMeta{
		Label:      "Figure 2",
		Source:     "Source: Annual Survey",
		BottomRule: true,
	}
	out, err := FramedViewWithMeta(line, meta, 56, 16)
	if err != nil {
		t.Fatal(err)
	}
	plain := ansi.Strip(out)
	lines := strings.Split(plain, "\n")
	if len(lines) != 16 {
		t.Fatalf("got %d lines, want 16", len(lines))
	}
	if lines[0] != "FIGURE 2" {
		t.Fatalf("expected uppercase kicker on row 0, got %q", lines[0])
	}
	if !strings.Contains(plain, "─ Alpha") || !strings.Contains(plain, "─ Beta") {
		t.Fatalf("expected series-end direct labels in right margin:\n%s", plain)
	}
	if !strings.Contains(plain, "Source: Annual Survey") {
		t.Fatalf("expected source footer:\n%s", plain)
	}

	// Stepped heatmap breaks show class interval chips in legend.
	heat := spec.Spec{
		Type:  spec.ChartTypeHeatmap,
		Theme: spec.Theme{Gradient: []string{"#2166ac", "#f7f7f7", "#b2182b"}},
		Heat: &spec.HeatData{
			Breaks: []float64{0, 10},
			Cells:  []spec.HeatCell{{X: 0, Y: 0, Z: -3}, {X: 1, Y: 0, Z: 5}, {X: 2, Y: 0, Z: 20}},
		},
	}
	hLines := framedLines(t, heat, 48, 10)
	if !strings.Contains(hLines[0], "<0") || !strings.Contains(hLines[0], "0–10") || !strings.Contains(hLines[0], "≥10") {
		t.Fatalf("expected stepped heatmap class legend, got %q", hLines[0])
	}
}

func TestFrameReservesTaskRowsBeforeChrome(t *testing.T) {
	labels := []string{"First", "Second", "Third", "Fourth", "Fifth", "Sixth"}
	s := spec.Spec{Type: "bar", Width: 20, Height: 8, Title: "Schedule",
		XAxis:   spec.XAxis{Labels: labels, Title: "Task"},
		YAxis:   spec.YAxis{Title: "Days"},
		Options: spec.Options{Orientation: "horizontal", ShowLegend: true}}
	ser := spec.Series{Name: "Phase"}
	for i, label := range labels {
		start := float64(i)
		ser.Values = append(ser.Values, spec.DataPoint{X: label, Y0: &start, Y: start + 2})
	}
	s.Data.Series = []spec.Series{ser}
	view, err := FramedViewWithMeta(s, &envelope.FrameMeta{TopRule: true, Label: "Timeline", Source: "Source"}, 20, 8)
	if err != nil {
		t.Fatal(err)
	}
	rows := strings.Split(ansi.Strip(view), "\n")
	if len(rows) != 8 {
		t.Fatalf("got %d rows\n%s", len(rows), view)
	}
	for i, row := range rows {
		if ansi.StringWidth(row) > 20 || (i < len(labels) && !strings.Contains(row, labels[i])) {
			t.Fatalf("task layout row %d\n%s", i, view)
		}
	}
}

func TestRangeLegendIdentifiesBothEndpoints(t *testing.T) {
	s := spec.Spec{Type: "bar", Options: spec.Options{ShowLegend: true}, Data: spec.Data{Series: []spec.Series{{
		Name: "Men → Women", Values: []spec.DataPoint{{StartSymbol: "○", EndSymbol: "•"}},
	}}}}
	if got := ansi.Strip(strings.Join(legendRows(s, 44), "")); got != "○ Men → • Women" {
		t.Fatalf("legend %q", got)
	}
	for _, w := range []int{8, 6, 4} {
		for _, r := range legendRows(s, w) {
			if ansi.StringWidth(r) > w || r == "" {
				t.Fatalf("w=%d: legend row %q exceeded width or emitted empty row", w, r)
			}
		}
	}
}
