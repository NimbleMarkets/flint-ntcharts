package editor

import (
	"context"
	"fmt"
	"image"
	"reflect"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
	"github.com/NimbleMarkets/ntcharts/v2/spec"
	"github.com/charmbracelet/x/ansi"
	"nimbleterminal.dev/ntpicture"

	"github.com/NimbleMarkets/flint-ntcharts/compile"
	"github.com/NimbleMarkets/flint-ntcharts/envelope"
	"github.com/NimbleMarkets/flint-ntcharts/tui"
)

func newTestModel(t *testing.T) model {
	t.Helper()
	r, err := compile.New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { r.Close(context.Background()) })
	return newModel(r)
}

// drainPaneCmd runs synchronous pane preparation commands without driving the
// editor's infinite cursor-blink ticks.
func drainPaneCmd(t *testing.T, m model, cmd tea.Cmd) model {
	t.Helper()
	var run func(tea.Cmd)
	run = func(c tea.Cmd) {
		if c == nil {
			return
		}
		msg := c()
		if msg == nil {
			return
		}
		v := reflect.ValueOf(msg)
		if v.Kind() == reflect.Slice {
			for i := 0; i < v.Len(); i++ {
				run(v.Index(i).Interface().(tea.Cmd))
			}
			return
		}
		run(m.pane.Update(msg))
	}
	run(cmd)
	return m
}

// renderNow runs the model's own render command synchronously and feeds the
// result back (including any pane image-preparation command). It deliberately
// does NOT drive the editor's commands (cursor blink etc.), which the real
// bubbletea program runs on its own goroutines.
func renderNow(t *testing.T, m model) model {
	t.Helper()
	cmd := m.renderCmd()
	if cmd == nil {
		t.Fatal("no render command (window not sized?)")
	}
	next, paneCmd := m.Update(cmd())
	return drainPaneCmd(t, next.(model), paneCmd)
}

func TestEditorRendersOnResize(t *testing.T) {
	m := newTestModel(t)

	next, _ := m.Update(tea.WindowSizeMsg{Width: 100, Height: 24})
	m = renderNow(t, next.(model))

	if strings.TrimSpace(m.pane.View()) == "" {
		t.Fatal("no chart after the initial render")
	}
	if m.state != 1 {
		t.Fatalf("expected ok state after a valid spec, got %d (%q)", m.state, m.msg)
	}
	wide := m.pane.View()

	next, _ = m.Update(tea.WindowSizeMsg{Width: 60, Height: 16})
	m = renderNow(t, next.(model))
	if m.pane.View() == wide {
		t.Fatal("resize did not re-render the chart at the new size")
	}
}

func TestViewHasBothPanes(t *testing.T) {
	m := newTestModel(t)
	next, _ := m.Update(tea.WindowSizeMsg{Width: 100, Height: 24})
	m = renderNow(t, next.(model))

	v := m.View()
	if !v.AltScreen {
		t.Fatal("View must request the alt screen")
	}
	if !strings.Contains(v.Content, "flint-edit") {
		t.Fatal("View is missing the title bar")
	}
	if !strings.Contains(v.Content, "compiled ok") {
		t.Fatal("View is missing the status line")
	}
	if !strings.Contains(v.Content, "│") {
		t.Fatal("View is missing the pane divider")
	}
	if !strings.Contains(v.Content, "ctrl+n next example") {
		t.Fatal("title bar is missing the example-switcher hint")
	}
}

// TestEditorHighlights confirms the JSON syntax highlighting is wired: the
// window-size tick is forwarded into the editor's Update, which lays out and
// paints colored tokens (goeditor emits truecolor even to a pipe, so this
// holds without a TTY).
func TestEditorHighlights(t *testing.T) {
	m := newTestModel(t)
	next, _ := m.Update(tea.WindowSizeMsg{Width: 100, Height: 24})
	m = next.(model)

	if !strings.Contains(m.ed.View(), "\x1b[38") {
		t.Fatal("editor pane has no syntax-highlight color — is WindowSizeMsg forwarded to the editor?")
	}
}

// TestExamplesCompile guards against a typo'd built-in example shipping
// broken: every example must compile through the real wasm compiler with a
// clean status (no warnings) and render a non-empty chart.
func TestExamplesCompile(t *testing.T) {
	m := newTestModel(t)
	next, _ := m.Update(tea.WindowSizeMsg{Width: 100, Height: 24})
	m = next.(model)

	names := []string{"Bar Chart", "Timeseries Line", "Candlestick", "Log Scale", "Heatmap", "Histogram", "Calendar Heatmap", "Pie Chart (raster)", "Combo Chart",
		"Grouped Bars", "Pyramid", "Density Plot", "Range Area", "Regression",
		"Stacked Bars", "Long Names", "Net Cash Flow", "Hourly Traffic", "Scatter Groups", "Theme (Economist)", "Streamgraph", "Slope Chart",
		"Strip Plot", "ECDF", "Lollipop", "Sparklines", "Connected Scatter", "Ranged Dots", "Area Chart", "Diverging Heatmap",
		"Bump Chart", "Waterfall", "Gantt Chart", "Boxplot", "Bullet Chart", "Bar Table"}
	if len(examples) != len(names) {
		t.Fatalf("expected %d examples, got %d", len(names), len(examples))
	}
	for i, want := range names {
		if examples[i].name != want {
			t.Fatalf("examples[%d].name = %q, want %q", i, examples[i].name, want)
		}
	}
	if m.src != examples[0].src {
		t.Fatal("startup buffer is not examples[0]")
	}
	for i, ex := range examples {
		m.src = ex.src
		m.gen++
		m = renderNow(t, m)
		// An example may carry info notes (a chart the terminal approximates
		// says so), never a warning about its data or spec.
		if m.state == 2 {
			_, warns, err := tui.Render(m.runner, []byte(ex.src), 80, 20)
			if err != nil {
				t.Fatalf("example %d (%s): %v", i+1, ex.name, err)
			}
			for _, w := range warns {
				if w.Severity != "info" {
					t.Fatalf("example %d (%s): %s warning %s: %s", i+1, ex.name, w.Severity, w.Code, w.Message)
				}
			}
		} else if m.state != 1 {
			t.Fatalf("example %d (%s): state %d, msg %q — want a clean compile",
				i+1, ex.name, m.state, m.msg)
		}
		if strings.TrimSpace(m.pane.View()) == "" {
			t.Fatalf("example %d (%s): empty chart", i+1, ex.name)
		}
	}
}

// TestExampleSwitching drives ctrl/alt+digit chords through Update and
// asserts the buffer, render pipeline, and out-of-range behavior.
func TestExampleSwitching(t *testing.T) {
	m := newTestModel(t)
	next, _ := m.Update(tea.WindowSizeMsg{Width: 100, Height: 24})
	m = next.(model)

	// alt+2 → example 2 in buffer and src, render fired and lands clean
	next, cmd := m.Update(tea.KeyPressMsg{Code: '2', Mod: tea.ModAlt})
	m = next.(model)
	if m.src != examples[1].src {
		t.Fatal("alt+2 did not switch src to example 2")
	}
	if m.ed.GetCurrentContent() != examples[1].src {
		t.Fatal("alt+2 did not replace the editor buffer")
	}
	if !strings.Contains(m.msg, examples[1].name) {
		t.Fatalf("status %q does not name the loaded example", m.msg)
	}
	if cmd == nil {
		t.Fatal("alt+2 did not fire a render")
	}
	// The returned command batches the render with the editor's own repaint
	// commands; run just the render (see renderNow) rather than the batch.
	m = renderNow(t, m)
	if m.state != 1 {
		t.Fatalf("example 2 render not clean: state %d, msg %q", m.state, m.msg)
	}

	// ctrl+3 → example 3 (same path, ctrl modifier)
	next, cmd = m.Update(tea.KeyPressMsg{Code: '3', Mod: tea.ModCtrl})
	m = next.(model)
	if m.src != examples[2].src || cmd == nil {
		t.Fatal("ctrl+3 did not switch to example 3 with a render")
	}

	// alt+0 → no example there; buffer untouched
	before := m.src
	next, _ = m.Update(tea.KeyPressMsg{Code: '0', Mod: tea.ModAlt})
	m = next.(model)
	if m.src != before {
		t.Fatal("alt+0 must not change the buffer")
	}
}

// TestExampleSwitchRepaintsEditor is the on-screen half of example switching:
// the buffer changing is not enough, the editor pane the user is looking at
// must show the new example straight away, without waiting for a keystroke.
func TestExampleSwitchRepaintsEditor(t *testing.T) {
	m := newTestModel(t)
	next, _ := m.Update(tea.WindowSizeMsg{Width: 120, Height: 40})
	m = next.(model)
	// Highlighting splits tokens with colour codes; compare the plain text.
	if !strings.Contains(ansi.Strip(m.ed.View()), "revenue") {
		t.Fatal("precondition: editor pane should show example 1 (field \"revenue\")")
	}

	next, _ = m.Update(tea.KeyPressMsg{Code: '3', Mod: tea.ModAlt})
	m = next.(model)
	pane := ansi.Strip(m.ed.View())
	if !strings.Contains(pane, "Candlestick") {
		t.Fatal("after alt+3 the editor pane does not show example 3 (\"Candlestick Chart\")")
	}
	if strings.Contains(pane, "revenue") {
		t.Fatal("after alt+3 the editor pane still shows example 1 (field \"revenue\")")
	}
}

// TestNextExampleCycles covers ctrl+n, the chord every terminal delivers
// (ctrl+digit needs the kitty keyboard protocol, alt+digit needs
// option-as-meta on macOS): it steps through the examples and wraps.
func TestNextExampleCycles(t *testing.T) {
	m := newTestModel(t)
	next, _ := m.Update(tea.WindowSizeMsg{Width: 120, Height: 40})
	m = next.(model)

	ctrlN := tea.KeyPressMsg{Code: 'n', Mod: tea.ModCtrl}
	var order []int
	for i := 1; i <= len(examples); i++ {
		order = append(order, i%len(examples))
	}
	for step, want := range append(order, 1) {
		next, cmd := m.Update(ctrlN)
		m = next.(model)
		if m.src != examples[want].src {
			t.Fatalf("ctrl+n step %d: expected example %d (%s)", step+1, want+1, examples[want].name)
		}
		if cmd == nil {
			t.Fatalf("ctrl+n step %d did not fire a render", step+1)
		}
		if !strings.Contains(m.msg, examples[want].name) {
			t.Fatalf("ctrl+n step %d: status %q does not name the example", step+1, m.msg)
		}
	}

	// A direct jump resets where ctrl+n continues from: after jumping to
	// example 9 (the last digit chord), ctrl+n goes on to example 10.
	next, _ = m.Update(tea.KeyPressMsg{Code: '9', Mod: tea.ModAlt})
	m = next.(model)
	if m.src != examples[8].src {
		t.Fatal("alt+9 did not load example 9")
	}
	next, _ = m.Update(ctrlN)
	m = next.(model)
	if m.src != examples[9].src {
		t.Fatal("ctrl+n after example 9 should load example 10")
	}
}

func TestExampleChord(t *testing.T) {
	cases := []struct {
		key string
		idx int
		ok  bool
	}{
		{"ctrl+1", 0, true},
		{"alt+1", 0, true},
		{"alt+9", 8, true},
		{"ctrl+c", 0, false},
		{"alt+", 0, false},
		{"ctrl+0", 0, false},
		{"ctrl+alt+1", 0, false},
		{"1", 0, false},
	}
	for _, c := range cases {
		idx, ok := exampleChord(c.key)
		if ok != c.ok || (ok && idx != c.idx) {
			t.Errorf("exampleChord(%q) = (%d, %v), want (%d, %v)", c.key, idx, ok, c.idx, c.ok)
		}
	}
}

// ctrl+g must never look like a dead key: it reports the mode it chose, or why
// it could not change it.
func TestCtrlGReportsOnTheStatusLine(t *testing.T) {
	t.Setenv("NT_KITTY", "")
	m := newTestModel(t)
	defer func() { drainPaneCmd(t, m, m.pane.Close()) }()
	next, _ := m.Update(tea.WindowSizeMsg{Width: 120, Height: 40})
	m = next.(model)
	m = drainPaneCmd(t, m, m.pane.Apply(tui.Frame{Image: image.NewRGBA(image.Rect(0, 0, 160, 96))}))
	ctrlG := tea.KeyPressMsg{Code: 'g', Mod: tea.ModCtrl}

	m = drainPaneCmd(t, m, m.pane.SetKittyCapability(ntpicture.KittyCapabilityUnsupported))
	next, cmd := m.Update(ctrlG)
	m = drainPaneCmd(t, next.(model), cmd)
	if !strings.Contains(m.msg, "NT_KITTY=supported") {
		t.Fatalf("status %q should explain why Kitty is unavailable", m.msg)
	}

	m = drainPaneCmd(t, m, m.pane.SetKittyCapability(ntpicture.KittyCapabilitySupported))
	next, cmd = m.Update(ctrlG)
	m = drainPaneCmd(t, next.(model), cmd)
	if !strings.Contains(m.msg, "Kitty graphics") {
		t.Fatalf("status %q should name the new mode", m.msg)
	}
}

func TestEditorViewIncludesTeaImagesOverlays(t *testing.T) {
	t.Setenv("NT_KITTY", "")
	m := newTestModel(t)
	defer func() { drainPaneCmd(t, m, m.pane.Close()) }()
	next, _ := m.Update(tea.WindowSizeMsg{Width: 120, Height: 40})
	m = next.(model)
	m = drainPaneCmd(t, m, m.pane.SetKittyCapability(ntpicture.KittyCapabilityUnsupported))
	m = drainPaneCmd(t, m, m.pane.SetImageProtocol(tea.ImageProtocolITerm2))
	m = drainPaneCmd(t, m, m.pane.Apply(tui.Frame{Image: image.NewRGBA(image.Rect(0, 0, 160, 96))}))

	v := m.View()
	if strings.Contains(v.Content, "(compiling…)") {
		t.Fatal("reserved overlay space must not be replaced by (compiling…)")
	}
	wantX := m.editorWidth() + 3
	if len(v.Images) != 1 || v.Images[0].X != wantX || v.Images[0].Y != 1 {
		t.Fatalf("View.Images = %+v, want 1 overlay at (%d, 1)", v.Images, wantX)
	}
}

func TestNewAtStartsOnTheChosenExample(t *testing.T) {
	r, err := compile.New(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { r.Close(context.Background()) })

	m := NewAt(r, 7).(model)
	if m.src != examples[7].src || m.ed.GetCurrentContent() != examples[7].src || m.ex != 7 {
		t.Fatal("NewAt(7) did not start on example 8")
	}
	// out of range falls back to the first example instead of panicking
	for _, i := range []int{-1, len(examples)} {
		if got := NewAt(r, i).(model); got.src != examples[0].src {
			t.Fatalf("NewAt(%d) did not fall back to example 1", i)
		}
	}
}

func TestExampleCountMatchesWhatTheHintAdvertises(t *testing.T) {
	if got := Count(); got != len(examples) {
		t.Fatalf("Count() = %d, want %d", got, len(examples))
	}
}

func sized(t *testing.T) model {
	t.Helper()
	m := newTestModel(t)
	next, _ := m.Update(tea.WindowSizeMsg{Width: 140, Height: 40})
	return renderNow(t, next.(model))
}

func pressAndRender(t *testing.T, m model, k tea.KeyPressMsg) model {
	t.Helper()
	next, cmd := m.Update(k)
	m = next.(model)
	if cmd == nil {
		t.Fatalf("%s did not fire a render", k.String())
	}
	return renderNow(t, m)
}

var ctrlR = tea.KeyPressMsg{Code: 'r', Mod: tea.ModCtrl}

func TestCtrlRTogglesTextAndRaster(t *testing.T) {
	m := sized(t) // example 1: a bar chart, text
	if m.pane.HasImage() {
		t.Fatal("example 1 starts as text")
	}
	m = pressAndRender(t, m, ctrlR)
	if !m.pane.HasImage() || !strings.Contains(m.msg, "raster") {
		t.Fatalf("ctrl+r should show the raster image; image=%v status=%q", m.pane.HasImage(), m.msg)
	}
	m = pressAndRender(t, m, ctrlR)
	if m.pane.HasImage() || strings.Contains(m.msg, "raster") {
		t.Fatalf("a second ctrl+r should return to text; image=%v status=%q", m.pane.HasImage(), m.msg)
	}
}

func TestAltRIsAnAliasForCtrlR(t *testing.T) {
	m := sized(t)
	m = pressAndRender(t, m, tea.KeyPressMsg{Code: 'r', Mod: tea.ModAlt})
	if !m.pane.HasImage() {
		t.Fatal("alt+r should toggle like ctrl+r")
	}
}

// Example 8 (a pie chart) is raster-only. Toggling to text must keep the image
// on screen and say why, not blank the chart.
func TestCtrlROnARasterOnlyChartKeepsTheImage(t *testing.T) {
	m := sized(t)
	next, _ := m.Update(tea.KeyPressMsg{Code: '8', Mod: tea.ModAlt})
	m = renderNow(t, next.(model))
	if !m.pane.HasImage() {
		t.Fatalf("example 8 should be an image; status %q", m.msg)
	}
	m = pressAndRender(t, m, ctrlR)
	if !m.pane.HasImage() {
		t.Fatal("the image must stay when text cannot draw the chart")
	}
	if m.state != 3 || !strings.Contains(m.msg, "text renderer") {
		t.Fatalf("status %q (state %d) should say the text renderer cannot draw it", m.msg, m.state)
	}
}

// The toggle is a view setting for the example on screen; loading another
// example starts from that example's own renderer.
func TestLoadingAnExampleResetsTheRendererToggle(t *testing.T) {
	m := sized(t)
	m = pressAndRender(t, m, ctrlR) // example 1 as raster
	next, _ := m.Update(tea.KeyPressMsg{Code: '2', Mod: tea.ModAlt})
	m = renderNow(t, next.(model))
	if m.pane.HasImage() {
		t.Fatal("example 2 must start as text again")
	}
}

func lastLine(v string) string {
	lines := strings.Split(v, "\n")
	return lines[len(lines)-1]
}

// The lower-right corner names the example and the kind of chart.
func TestCornerLabelNamesTheExampleAndChart(t *testing.T) {
	m := sized(t)
	last := ansi.Strip(lastLine(m.View().Content))
	if !strings.HasSuffix(last, fmt.Sprintf("1/%d · Bar Chart", len(examples))) {
		t.Fatalf("last line %q should end with the example number and chart", last)
	}
	if w := ansi.StringWidth(last); w != m.w {
		t.Fatalf("status row is %d columns wide, want the window's %d", w, m.w)
	}

	next, _ := m.Update(tea.KeyPressMsg{Code: 'n', Mod: tea.ModCtrl})
	m = next.(model)
	if last := ansi.Strip(lastLine(m.View().Content)); !strings.HasSuffix(last, fmt.Sprintf("2/%d · Line Chart", len(examples))) {
		t.Fatalf("after ctrl+n the label is %q", last)
	}

	next, _ = m.Update(tea.KeyPressMsg{Code: '8', Mod: tea.ModAlt})
	m = next.(model)
	if last := ansi.Strip(lastLine(m.View().Content)); !strings.HasSuffix(last, fmt.Sprintf("8/%d · Pie Chart", len(examples))) {
		t.Fatalf("on the raster example the label is %q", last)
	}
}

func TestCornerLabelFollowsTheEditedSpec(t *testing.T) {
	m := sized(t)
	m.src = strings.Replace(examples[0].src, `"Bar Chart"`, `"Scatter Plot"`, 1)
	last := ansi.Strip(lastLine(m.View().Content))
	if !strings.HasSuffix(last, fmt.Sprintf("1/%d (edited) · Scatter Plot", len(examples))) {
		t.Fatalf("label %q should show the edit and the chart now in the spec", last)
	}
}

func TestCornerLabelSurvivesALongStatusMessage(t *testing.T) {
	m := sized(t)
	m.msg = strings.Repeat("a very long status message ", 20)
	last := ansi.Strip(lastLine(m.View().Content))
	if !strings.HasSuffix(last, fmt.Sprintf("1/%d · Bar Chart", len(examples))) || ansi.StringWidth(last) != m.w {
		t.Fatalf("label lost or row mis-sized: %q (%d cols)", last, ansi.StringWidth(last))
	}
}

func TestChartKind(t *testing.T) {
	cases := map[string]string{
		`{"chart_spec":{"chartType":"Heatmap"}}`:              "Heatmap",
		`{"type":"bar","width":10,"height":4}`:                "bar",
		`{"spec":{"type":"line"}}`:                            "line",
		`{"nothing":true}`:                                    "unknown chart",
		`{not json`:                                           "invalid JSON",
		`{"chart_spec":{"chartType":"Bar Chart"},"type":"x"}`: "Bar Chart",
	}
	for in, want := range cases {
		if got := chartKind(in); got != want {
			t.Errorf("chartKind(%s) = %q, want %q", in, got, want)
		}
	}
}

// Switching the combo example to raster must preserve both series by
// falling back to text, since upstream ECharts does not support Combo Chart.
func TestComboExampleRasterFallback(t *testing.T) {
	m := sized(t)
	m.loadExample(8)
	m = renderNow(t, m)
	if m.state != 1 {
		t.Fatalf("combo example: %s", m.msg)
	}
	next, _ := m.Update(tea.KeyPressMsg{Code: 'r', Mod: tea.ModCtrl})
	m = renderNow(t, next.(model))
	if m.state != 2 || !strings.Contains(m.msg, "Combo Chart") {
		t.Fatalf("expected explained text fallback, state=%d msg=%q", m.state, m.msg)
	}
	if strings.TrimSpace(m.pane.View()) == "" {
		t.Fatal("empty fallback chart")
	}
}

type blockingCompiler struct {
	started chan context.Context
}

func (b blockingCompiler) Compile(ctx context.Context, _ []byte, _ ...envelope.Option) (spec.Spec, []envelope.Warning, error) {
	b.started <- ctx
	<-ctx.Done()
	return spec.Spec{}, nil, ctx.Err()
}

func TestEditorCancelsInFlightRenderOnSupersedeAndQuit(t *testing.T) {
	bc := blockingCompiler{started: make(chan context.Context, 2)}
	m := newModel(bc)
	next, _ := m.Update(tea.WindowSizeMsg{Width: 100, Height: 24})
	m = next.(model)

	next, cmd1 := m.Update(ctrlR)
	m = next.(model)
	done1 := make(chan tea.Msg, 1)
	go func() { done1 <- cmd1() }()
	ctx1 := <-bc.started

	// Toggling renderer again supersedes cmd1 and cancels ctx1 immediately.
	next, cmd2 := m.Update(ctrlR)
	m = next.(model)
	if ctx1.Err() == nil {
		t.Fatal("superseding render did not cancel in-flight render context")
	}
	<-done1

	done2 := make(chan tea.Msg, 1)
	go func() { done2 <- cmd2() }()
	ctx2 := <-bc.started

	// Pressing ctrl+c cancels the active in-flight render before quitting.
	_, _ = m.Update(tea.KeyPressMsg{Code: 'c', Mod: tea.ModCtrl})
	if ctx2.Err() == nil {
		t.Fatal("ctrl+c did not cancel in-flight render context")
	}
	<-done2
}
