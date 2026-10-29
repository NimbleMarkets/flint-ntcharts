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
