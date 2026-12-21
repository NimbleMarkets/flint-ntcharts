package tui

import (
	"context"
	"os"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
	"github.com/NimbleMarkets/flint-ntcharts/compile"
	"github.com/NimbleMarkets/ntcharts/v2/spec"
)

func TestInteractiveCompilerFrameAndResize(t *testing.T) {
	c, err := compile.New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(context.Background())
	for _, name := range []string{"bar-currency", "scatter", "heatmap"} {
		t.Run(name, func(t *testing.T) {
			raw, err := os.ReadFile("../testdata/fixtures-terminal/" + name + ".json")
			if err != nil {
				t.Fatal(err)
			}
			f, err := RenderFrame(c, raw, 64, 20, FrameOptions{Interactive: true})
			if err != nil {
				t.Fatal(err)
			}
			if f.Interactive == nil || len(f.Interactive.Marks()) == 0 {
				t.Fatal("missing interaction model")
			}
			marks := f.Interactive.Marks()
			if len(marks[0].Fields) == 0 {
				t.Fatal("compiler discarded source fields")
			}
			cmd := f.Interactive.Update(tea.KeyPressMsg{Code: tea.KeyTab})
			inspected := cmd().(spec.InspectionMsg)
			if inspected.Mark.ID != marks[0].ID {
				t.Fatal("wrong focus")
			}
			selection := f.Interactive.Update(tea.KeyPressMsg{Code: tea.KeyEnter})().(spec.SelectionMsg)
			if len(selection.Marks) != 1 || len(selection.Marks[0].Fields) == 0 {
				t.Fatal("missing selection fields")
			}
			pane := NewPane()
			pane.Apply(f)
			resized, err := RenderFrame(c, raw, 80, 24, FrameOptions{Interactive: true})
			if err != nil {
				t.Fatal(err)
			}
			pane.Apply(resized)
			if got := pane.interactive.Selection(); len(got.Marks) != 1 || got.Marks[0].ID != marks[0].ID {
				t.Fatal("resize lost selection", got)
			}
			if focused, ok := pane.interactive.Focused(); !ok || focused.ID != marks[0].ID {
				t.Fatal("resize lost inspection")
			}
			pane.Apply(Frame{Text: "static"})
			if pane.interactive != nil || pane.View() != "static" {
				t.Fatal("static replacement retained interaction")
			}
		})
	}
}

// A spec whose marks cannot be selected still draws; it just is not
// interactive, and the frame says why.
func TestInteractiveFallsBackToStaticChart(t *testing.T) {
	raw := []byte(`{"type":"bar","width":40,"height":10,"x_axis":{"type":"category","labels":["a","b"]},
		"data":{"series":[{"name":"v","values":[
			{"y":1,"mark":{"id":"same","fields":{"k":"a"}}},
			{"y":2,"mark":{"id":"same","fields":{"k":"b"}}}]}]}}`)
	f, err := RenderFrame(nil, raw, 40, 10, FrameOptions{Interactive: true})
	if err != nil {
		t.Fatalf("duplicate mark IDs failed the render: %v", err)
	}
	if f.Interactive != nil || f.Text == "" {
		t.Fatalf("want a static text chart, got interactive=%v text=%q", f.Interactive != nil, f.Text)
	}
	if len(f.Warnings) != 1 || f.Warnings[0].Code != "interaction-unavailable" {
		t.Fatalf("warnings %v", f.Warnings)
	}
}

// The mouse is captured only while a selectable chart is on screen, so the
// terminal's own text selection works everywhere else.
func TestMouseCapturedOnlyForInteractiveCharts(t *testing.T) {
	bar := []byte(`{"type":"bar","width":40,"height":10,"x_axis":{"type":"category","labels":["a","b"]},
		"data":{"series":[{"name":"v","values":[
			{"y":1,"mark":{"id":"a","fields":{"k":"a"}}},
			{"y":2,"mark":{"id":"b","fields":{"k":"b"}}}]}]}}`)
	line := []byte(`{"type":"line","width":40,"height":10,"data":{"series":[{"name":"v","values":[{"x":1,"y":1},{"x":2,"y":2}]}]}}`)

	m := New(nil)
	if got := m.View().MouseMode; got != tea.MouseModeNone {
		t.Fatalf("waiting: mouse mode %v", got)
	}
	show := func(raw []byte) Model {
		t.Helper()
		f, err := RenderFrame(nil, raw, 40, 10, FrameOptions{Interactive: true})
		if err != nil {
			t.Fatal(err)
		}
		next := m
		next.waiting = false
		next.pane.Apply(f)
		return next
	}
	if got := show(bar).View().MouseMode; got != tea.MouseModeCellMotion {
		t.Errorf("bar chart: mouse mode %v, want cell motion", got)
	}
	if got := show(line).View().MouseMode; got != tea.MouseModeNone {
		t.Errorf("line chart: mouse mode %v, want none", got)
	}
}

func TestInteractiveFramedChromeAndGroupedBars(t *testing.T) {
	c, err := compile.New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(context.Background())

	grouped := []byte(`{
		"data": {"values": [
			{"region": "North", "channel": "Online", "sales": 30},
			{"region": "North", "channel": "Store", "sales": 20},
			{"region": "South", "channel": "Online", "sales": 40},
			{"region": "South", "channel": "Store", "sales": 25}
		]},
		"chart_spec": {
			"title": "Sales by Region",
			"chartType": "Grouped Bar Chart",
			"encodings": {"x": {"field": "region"}, "y": {"field": "sales"}, "group": {"field": "channel"}}
		}
	}`)
	f, err := RenderFrame(c, grouped, 64, 20, FrameOptions{Interactive: true})
	if err != nil {
		t.Fatal(err)
	}
	if f.Interactive == nil || len(f.Interactive.Marks()) != 4 {
		t.Fatalf("expected 4 interactive grouped-bar marks (spacers excluded), got %v", f.Interactive)
	}
	if len(f.top) == 0 {
		t.Fatal("expected framed title/legend rows above interactive plot")
	}

	pane := NewPane()
	defer func() { drivePane(t, &pane, pane.Close()) }()
	drivePane(t, &pane, pane.Apply(f))
	// Clicking in the title row above the plot must not select a mark.
	drivePane(t, &pane, pane.Update(tea.MouseClickMsg{X: 2, Y: 0, Button: tea.MouseLeft}))
	if got := len(pane.interactive.Selection().Marks); got != 0 {
		t.Fatalf("click in chrome selected %d marks", got)
	}
}

func TestDeclarativeHighlightsUpdateAcrossLiveEditsAndPreserveUserSelection(t *testing.T) {
	c, err := compile.New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(context.Background())

	makeDoc := func(emphasize string) []byte {
		updates := "[]"
		if emphasize != "" {
			updates = `[{"id":"hl","ops":[{"op":"set-style","targets":[{"select":{"key":{"cat":"` + emphasize + `"}}}],"value":{"state":"emphasized"}}]}]`
		}
		return []byte(`{
			"data": {"values": [{"cat":"A","v":10},{"cat":"B","v":20},{"cat":"C","v":15}]},
			"chart_spec": {"chartType": "Bar Chart", "encodings": {"x": "cat", "y": "v"}},
			"updates": ` + updates + `
		}`)
	}

	pane := NewPane()
	defer func() { drivePane(t, &pane, pane.Close()) }()

	// Stage 1: initial declarative emphasis on A.
	fA, err := RenderFrame(c, makeDoc("A"), 64, 20, FrameOptions{Interactive: true})
	if err != nil {
		t.Fatal(err)
	}
	drivePane(t, &pane, pane.Apply(fA))
	if got := pane.interactive.Selection().Marks; len(got) != 1 || got[0].Fields["cat"] != "A" {
		t.Fatalf("stage 1: got selection %+v, want A", got)
	}

	// Stage 2: live edit changes declarative emphasis from A to B.
	fB, err := RenderFrame(c, makeDoc("B"), 64, 20, FrameOptions{Interactive: true})
	if err != nil {
		t.Fatal(err)
	}
	drivePane(t, &pane, pane.Apply(fB))
	if got := pane.interactive.Selection().Marks; len(got) != 1 || got[0].Fields["cat"] != "B" {
		t.Fatalf("stage 2: got selection %+v, want B", got)
	}

	// Stage 3: user additionally selects A via keyboard, then resizes without changing declarative updates.
	drivePane(t, &pane, pane.Update(tea.KeyPressMsg{Code: tea.KeyTab}))
	drivePane(t, &pane, pane.Update(tea.KeyPressMsg{Code: tea.KeyEnter}))
	if got := len(pane.interactive.Selection().Marks); got != 2 {
		t.Fatalf("after user toggle: got %d selected marks, want 2", got)
	}
	fBResized, err := RenderFrame(c, makeDoc("B"), 80, 24, FrameOptions{Interactive: true})
	if err != nil {
		t.Fatal(err)
	}
	drivePane(t, &pane, pane.Apply(fBResized))
	if got := len(pane.interactive.Selection().Marks); got != 2 {
		t.Fatalf("after resize: got %d selected marks, want 2 preserved", got)
	}

	// Stage 4: live edit removes declarative emphasis altogether -> clears to empty.
	fNone, err := RenderFrame(c, makeDoc(""), 80, 24, FrameOptions{Interactive: true})
	if err != nil {
		t.Fatal(err)
	}
	drivePane(t, &pane, pane.Apply(fNone))
	if got := len(pane.interactive.Selection().Marks); got != 0 {
		t.Fatalf("stage 4: got %d selected marks after removing declarative updates, want 0", got)
	}
}

func TestBumpShorthandRasterFallsBackToText(t *testing.T) {
	c, err := compile.New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(context.Background())

	shorthandBump := []byte(`{
		"renderer": "raster",
		"data": {"values": [
			{"Games": "2016", "Country": "USA", "Rank": 1},
			{"Games": "2020", "Country": "USA", "Rank": 1},
			{"Games": "2016", "Country": "GBR", "Rank": 2},
			{"Games": "2020", "Country": "GBR", "Rank": 4}
		]},
		"semantic_types": {"Games": {"semanticType": "Year"}, "Rank": {"semanticType": "Rank"}},
		"chart_spec": {
			"chartType": "Bump Chart",
			"encodings": {"x": "Games", "y": "Rank", "color": "Country"}
		}
	}`)
	f, err := RenderFrame(c, shorthandBump, 64, 20, FrameOptions{CellW: 8, CellH: 16})
	if err != nil {
		t.Fatal(err)
	}
	if f.Image != nil || f.Text == "" {
		t.Fatalf("expected shorthand Bump Chart raster to fall back to text, got image=%v textLen=%d", f.Image != nil, len(f.Text))
	}
	foundFallback := false
	for _, w := range f.Warnings {
		if w.Code == "raster-fallback" {
			foundFallback = true
		}
	}
	if !foundFallback {
		t.Fatalf("expected raster-fallback warning, got %+v", f.Warnings)
	}
}

func TestWasmPrePushRegressions(t *testing.T) {
	c, err := compile.New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(context.Background())

	// Finding 2a: Bar Table counting its own grouping field preserves A, B, C and distinct mark IDs.
	selfCount := []byte(`{
		"data": {"values": [{"k":"A"},{"k":"A"},{"k":"B"},{"k":"C"}]},
		"chart_spec": {
			"chartType": "Bar Table",
			"encodings": {"y": "k", "x": {"field": "k", "aggregate": "count"}}
		}
	}`)
	fCount, err := RenderFrame(c, selfCount, 64, 16, FrameOptions{Interactive: true})
	if err != nil {
		t.Fatal(err)
	}
	if fCount.Interactive == nil || len(fCount.Interactive.Marks()) != 3 {
		t.Fatalf("expected 3 distinct marks for A, B, C, got %+v", fCount.Interactive)
	}
	for _, want := range []string{"A (50%)", "B (25%)", "C (25%)"} {
		if !containsPlain(fCount.Text, want) {
			t.Fatalf("expected %q in rendered Bar Table:\n%s", want, fCount.Text)
		}
	}

	// Finding 2b: Bullet Chart with sum(v) and mean(v) on the same source field is order-independent.
	bulletOrder1 := []byte(`{
		"data": {"values": [{"k":"A","v":10},{"k":"A","v":30},{"k":"B","v":20}]},
		"chart_spec": {
			"chartType": "Bullet Chart",
			"encodings": {"y": "k", "x": {"field": "v", "aggregate": "sum"}, "goal": {"field": "v", "aggregate": "mean"}}
		}
	}`)
	bulletOrder2 := []byte(`{
		"data": {"values": [{"k":"A","v":10},{"k":"A","v":30},{"k":"B","v":20}]},
		"chart_spec": {
			"chartType": "Bullet Chart",
			"encodings": {"goal": {"field": "v", "aggregate": "mean"}, "x": {"field": "v", "aggregate": "sum"}, "y": "k"}
		}
	}`)
	s1, _, err := c.Compile(context.Background(), bulletOrder1)
	if err != nil {
		t.Fatal(err)
	}
	s2, _, err := c.Compile(context.Background(), bulletOrder2)
	if err != nil {
		t.Fatal(err)
	}
	if len(s1.References) != 2 || s1.References[0].Value != 20 || s2.References[0].Value != 20 {
		t.Fatalf("expected mean goal 20 in both orders, got %+v vs %+v", s1.References, s2.References)
	}

	// Finding 3: Missing values in Bullet, Ranged Dot, and Boxplot through embedded WASM.
	missingBullet := []byte(`{
		"data": {"values": [{"m":"Quota","sales":10,"target":15},{"m":"Sales","sales":13,"target":null}]},
		"chart_spec": {"chartType": "Bullet Chart", "encodings": {"y":"m","x":"sales","target":"target"}}
	}`)
	sb, _, err := c.Compile(context.Background(), missingBullet)
	if err != nil {
		t.Fatal(err)
	}
	for _, ser := range sb.Data.Series {
		if ser.Name == "Meets target" {
			t.Fatalf("null target falsely produced Meets target series: %+v", sb.Data.Series)
		}
	}

	missingRanged := []byte(`{
		"data": {"values": [
			{"role":"Both","sex":"Men","pay":40},
			{"role":"Both","sex":"Women","pay":35},
			{"role":"NullWomen","sex":"Men","pay":30},
			{"role":"NullWomen","sex":"Women","pay":null},
			{"role":"OnlyMen","sex":"Men","pay":15}
		]},
		"chart_spec": {"chartType": "Ranged Dot Plot", "encodings": {"y":"role","x":"pay","color":"sex"}}
	}`)
	sr, _, err := c.Compile(context.Background(), missingRanged)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range sr.Data.Series[0].Values {
		switch p.X {
		case "NullWomen":
			if p.Y0 == nil || *p.Y0 != 30 || p.Y != 30 || p.StartSymbol != "○" || p.EndSymbol != "○" {
				t.Fatalf("NullWomen fabricated range or wrong symbol: %+v (y0=%v)", p, p.Y0)
			}
		case "OnlyMen":
			if p.Y0 == nil || *p.Y0 != 15 || p.Y != 15 || p.StartSymbol != "○" || p.EndSymbol != "○" {
				t.Fatalf("OnlyMen wrong endpoint or symbol: %+v (y0=%v)", p, p.Y0)
			}
		}
	}

	missingBox := []byte(`{
		"data": {"values": [{"g":"A","v":10},{"g":"A","v":20},{"g":"A","v":30},{"g":"A","v":null}]},
		"chart_spec": {"chartType": "Boxplot", "encodings": {"x":"g","y":"v"}}
	}`)
	sbox, _, err := c.Compile(context.Background(), missingBox)
	if err != nil {
		t.Fatal(err)
	}
	if got := sbox.Data.Series[0].Values[0].Mid; got == nil || *got != 20 {
		t.Fatalf("Boxplot [10,20,30,null] median = %v, want 20", got)
	}

	// Finding 5: Bar Table with additive color groups preserves per-group contributions.
	coloredTable := []byte(`{
		"data": {"values": [
			{"Category":"A","Region":"East","Value":10},
			{"Category":"A","Region":"West","Value":90},
			{"Category":"B","Region":"West","Value":20}
		]},
		"semantic_types": {"Value": {"semanticType": "Amount"}},
		"chart_spec": {"chartType": "Bar Table", "encodings": {"y":"Category","x":"Value","color":"Region"}}
	}`)
	st, _, err := c.Compile(context.Background(), coloredTable)
	if err != nil {
		t.Fatal(err)
	}
	if len(st.Data.Series) != 2 || !st.Options.Stacked {
		t.Fatalf("expected 2 stacked color series in Bar Table, got %+v (stacked=%v)", st.Data.Series, st.Options.Stacked)
	}
	if st.Data.Series[0].Values[0].Y != 10 || st.Data.Series[1].Values[0].Y != 90 {
		t.Fatalf("expected East=10 and West=90 on Category A, got %+v and %+v", st.Data.Series[0].Values, st.Data.Series[1].Values)
	}
}

func TestWasmAdversarialRegressions(t *testing.T) {
	c, err := compile.New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(context.Background())

	// 1. Bullet Chart mixed-color categories preserve per-group stacked contributions and combined goal.
	mixedBullet := []byte(`{
		"data": {"values": [
			{"Category":"A","Region":"East","Sales":10,"Goal":5},
			{"Category":"A","Region":"West","Sales":90,"Goal":50},
			{"Category":"B","Region":"West","Sales":15,"Goal":12}
		]},
		"semantic_types": {"Sales":"Amount","Goal":"Amount"},
		"chart_spec": {"chartType":"Bullet Chart","encodings":{"y":"Category","x":"Sales","goal":"Goal","color":"Region"}}
	}`)
	sb, _, err := c.Compile(context.Background(), mixedBullet)
	if err != nil {
		t.Fatal(err)
	}
	if len(sb.Data.Series) != 2 || !sb.Options.Stacked {
		t.Fatalf("expected 2 stacked color series in Bullet Chart, got %+v (stacked=%v)", sb.Data.Series, sb.Options.Stacked)
	}
	if sb.Data.Series[0].Values[0].Y != 10 || sb.Data.Series[1].Values[0].Y != 90 {
		t.Fatalf("expected East=10 and West=90 on Bullet A, got %+v and %+v", sb.Data.Series[0].Values, sb.Data.Series[1].Values)
	}
	if len(sb.References) != 2 || sb.References[0].Value != 55 || sb.References[1].Value != 12 {
		t.Fatalf("expected Bullet goals 55 and 12, got %+v", sb.References)
	}

	// 2. Waterfall Chart skips missing absolute/start/delta measurements with a warning and closes at 110.
	wfMissing := []byte(`{
		"data": {"values": [
			{"k":"A","v":100,"type":"start"},
			{"k":"B","v":null,"type":"absolute"},
			{"k":"C","v":10,"type":"delta"},
			{"k":"D","v":null,"type":"end"}
		]},
		"chart_spec": {"chartType":"Waterfall Chart","encodings":{"x":"k","y":"v","color":"type"}}
	}`)
	swf, wfw, err := c.Compile(context.Background(), wfMissing)
	if err != nil {
		t.Fatal(err)
	}
	foundMissingWarn := false
	for _, w := range wfw {
		if w.Code == "missing-waterfall-value" {
			foundMissingWarn = true
		}
	}
	if !foundMissingWarn {
		t.Fatalf("expected missing-waterfall-value warning, got %+v", wfw)
	}
	foundEnd110 := false
	for _, ser := range swf.Data.Series {
		for _, p := range ser.Values {
			if p.X == "B" {
				t.Fatalf("missing absolute step B should have been skipped, got %+v", p)
			}
			if p.X == "D" && p.Y0 != nil && *p.Y0 == 0 && p.Y == 110 {
				foundEnd110 = true
			}
		}
	}
	if !foundEnd110 {
		t.Fatalf("expected closing step D to restate running balance 0..110, got %+v", swf.Data.Series)
	}

	// 3. Ranged Dot legend renders "○ Men → • Women" even when the first (or every) row is incomplete.
	for name, doc := range map[string]string{
		"first-incomplete": `{
			"data": {"values": [
				{"role":"First","sex":"Men","pay":15},
				{"role":"Second","sex":"Men","pay":40},
				{"role":"Second","sex":"Women","pay":35}
			]},
			"chart_spec": {"title":"Ranged","chartType":"Ranged Dot Plot","encodings":{"y":"role","x":"pay","color":"sex"}}
		}`,
		"all-incomplete": `{
			"data": {"values": [
				{"role":"First","sex":"Men","pay":15},
				{"role":"Second","sex":"Women","pay":35}
			]},
			"chart_spec": {"title":"Ranged","chartType":"Ranged Dot Plot","encodings":{"y":"role","x":"pay","color":"sex"}}
		}`,
	} {
		fr, err := RenderFrame(c, []byte(doc), 64, 15, FrameOptions{Interactive: true})
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if !containsPlain(fr.Text, "○ Men → • Women") {
			t.Fatalf("%s: expected '○ Men → • Women' in rendered legend, got:\n%s", name, fr.Text)
		}
	}

	// 4. Bar Table does not sum omitted non-additive aggregates (min, max, median) into Others or print % shares.
	for _, agg := range []string{"max", "min", "median"} {
		btDoc := []byte(`{
			"data": {"values": [
				{"k":"B","v":50},
				{"k":"E","v":25},
				{"k":"A","v":20},
				{"k":"C","v":10}
			]},
			"semantic_types": {"v":"Amount"},
			"chart_spec": {
				"chartType":"Bar Table",
				"encodings":{"y":"k","x":{"field":"v","aggregate":"` + agg + `"}},
				"chartProperties":{"maxRows":2}
			}
		}`)
		fb, err := RenderFrame(c, btDoc, 64, 14, FrameOptions{Interactive: true})
		if err != nil {
			t.Fatalf("%s: %v", agg, err)
		}
		if containsPlain(fb.Text, "Others") || containsPlain(fb.Text, "%") {
			t.Fatalf("%s: unexpected Others rollup or %% share in non-additive Bar Table:\n%s", agg, fb.Text)
		}
	}

	// 5. Mixed-sign Bullet segments do not pin y_axis.min to 0, so negative contributions remain visible.
	mixedSignBullet := []byte(`{
		"data": {"values": [
			{"Category":"A","Region":"East","Sales":-10,"Goal":70},
			{"Category":"A","Region":"West","Sales":90,"Goal":0}
		]},
		"semantic_types": {"Sales":"Amount","Goal":"Amount"},
		"chart_spec": {"chartType":"Bullet Chart","encodings":{"y":"Category","x":"Sales","goal":"Goal","color":"Region"}}
	}`)
	sNeg, _, err := c.Compile(context.Background(), mixedSignBullet)
	if err != nil {
		t.Fatal(err)
	}
	if sNeg.YAxis.Min != nil {
		t.Fatalf("expected unpinned y_axis.min on mixed-sign Bullet, got %v", *sNeg.YAxis.Min)
	}
	fNeg, err := RenderFrame(c, mixedSignBullet, 64, 12, FrameOptions{Interactive: true})
	if err != nil {
		t.Fatal(err)
	}
	// Verify that colored bar cells appear to the left of the zero-axis line (│) on Category A.
	foundLeftOfZero := false
	for _, rawLine := range strings.Split(fNeg.Text, "\n") {
		plainLine := stripANSIForTest(rawLine)
		if !strings.HasPrefix(plainLine, "A ") {
			continue
		}
		leftPlain, rightPlain, hasZeroAxis := strings.Cut(plainLine, "│")
		leftANSI, _, _ := strings.Cut(rawLine, "│")
		if hasZeroAxis && strings.ContainsRune(leftPlain, '█') && strings.ContainsRune(rightPlain, '█') && strings.Contains(leftANSI, "\x1b[") {
			foundLeftOfZero = true
			break
		}
	}
	if !foundLeftOfZero {
		t.Fatalf("expected colored negative segment cells left of zero axis (│) on Category A:\n%s", fNeg.Text)
	}

	// 6. Explicit aggregation preserves Waterfall step types for both implicit type columns and color bindings.
	for name, enc := range map[string]string{
		"implicit-type": `{"x":"Step","y":{"field":"Value","aggregate":"sum"}}`,
		"color-bound":   `{"x":"Step","y":{"field":"Value","aggregate":"sum"},"color":"Type"}`,
	} {
		wfAgg := []byte(`{
			"data": {"values": [
				{"Step":"A","Type":"start","Value":100},
				{"Step":"B","Type":"absolute","Value":45},
				{"Step":"C","Type":"delta","Value":10},
				{"Step":"D","Type":"end","Value":0}
			]},
			"semantic_types": {"Value":"Amount"},
			"chart_spec": {"chartType":"Waterfall Chart","encodings":` + enc + `}
		}`)
		sw, _, err := c.Compile(context.Background(), wfAgg)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		got := map[string][2]float64{}
		for _, ser := range sw.Data.Series {
			for _, p := range ser.Values {
				y0 := 0.0
				if p.Y0 != nil {
					y0 = *p.Y0
				}
				if k, ok := p.X.(string); ok {
					got[k] = [2]float64{y0, p.Y}
				}
			}
		}
		want := map[string][2]float64{
			"A": {0, 100},
			"B": {0, 45},
			"C": {45, 55},
			"D": {0, 55},
		}
		for step, exp := range want {
			if got[step] != exp {
				t.Fatalf("%s step %s: got %v, want %v", name, step, got[step], exp)
			}
		}
	}
}

func TestInteractiveSeriesEndAndComboOHLCReferences(t *testing.T) {
	c, err := compile.New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(context.Background())

	bumpInteractive := []byte(`{
		"data": {"values": [
			{"games":"Rio","country":"USA","rank":1},
			{"games":"Tokyo","country":"USA","rank":1},
			{"games":"Rio","country":"GBR","rank":2},
			{"games":"Tokyo","country":"GBR","rank":3}
		]},
		"semantic_types": {"rank":{"semanticType":"Rank"}},
		"interaction_spec": {"select": "point"},
		"chart_spec": {
			"chartType": "Bump Chart",
			"encodings": {"x":"games","y":"rank","color":"country"},
			"chartProperties": {"legend":"series-end"}
		}
	}`)
	fb, err := RenderFrame(c, bumpInteractive, 64, 16, FrameOptions{Interactive: true})
	if err != nil {
		t.Fatal(err)
	}
	if fb.Interactive == nil || fb.Interactive.Model() == nil {
		t.Fatal("expected interactive series-end Bump Chart with exposed underlying model")
	}
	if !containsPlain(fb.Text, "─ USA") || !containsPlain(fb.Text, "─ GBR") {
		t.Fatalf("expected series-end labels in interactive Bump Chart:\n%s", fb.Text)
	}

	comboRef := []byte(`{
		"data": {"values": [
			{"m":"Q1","rev":40,"margin":0.2},
			{"m":"Q2","rev":60,"margin":0.3}
		]},
		"options": {"references": [80]},
		"chart_spec": {
			"chartType": "Combo Chart",
			"encodings": {"x":"m","y":"rev"},
			"chartProperties": {"lineField":"margin"}
		}
	}`)
	comboView, _, err := Render(c, comboRef, 64, 16)
	if err != nil {
		t.Fatal(err)
	}
	if !containsPlain(comboView, "┄") {
		t.Fatalf("expected reference rule on Combo Chart:\n%s", comboView)
	}

	ohlcRef := []byte(`{
		"data": {"values": [
			{"d":"2026-01-01","o":100,"h":108,"l":96,"c":104},
			{"d":"2026-01-02","o":104,"h":112,"l":101,"c":109}
		]},
		"semantic_types": {"d":"Date"},
		"updates": [{"id":"target","ops":[{"op":"annotate-reference","value":{"y":120,"text":"Goal"}}]}],
		"chart_spec": {
			"chartType": "Candlestick Chart",
			"encodings": {"x":"d","open":"o","high":"h","low":"l","close":"c"}
		}
	}`)
	ohlcView, _, err := Render(c, ohlcRef, 64, 16)
	if err != nil {
		t.Fatal(err)
	}
	if !containsPlain(ohlcView, "Goal") || !containsPlain(ohlcView, "┄") {
		t.Fatalf("expected Goal reference rule on Candlestick Chart:\n%s", ohlcView)
	}
}

func containsPlain(rendered, substr string) bool {
	return len(rendered) > 0 && strings.Contains(stripANSIForTest(rendered), substr)
}

func stripANSIForTest(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == 0x1b && i+1 < len(s) && s[i+1] == '[' {
			i += 2
			for i < len(s) && (s[i] < 0x40 || s[i] > 0x7e) {
				i++
			}
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}
