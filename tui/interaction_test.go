package tui

import (
	tea "charm.land/bubbletea/v2"
	"context"
	"github.com/NimbleMarkets/flint-ntcharts/compile"
	"github.com/NimbleMarkets/ntcharts/v2/spec"
	"os"
	"testing"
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
