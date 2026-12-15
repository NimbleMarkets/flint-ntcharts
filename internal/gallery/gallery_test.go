package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/NimbleMarkets/flint-ntcharts/compile"
	"github.com/NimbleMarkets/flint-ntcharts/internal/editor"
)

func TestBuildGalleryAndCompare(t *testing.T) {
	exs := editor.Examples()
	if len(exs) < 30 {
		t.Fatalf("editor.Examples() returned %d items, want >= 30", len(exs))
	}

	ctx := context.Background()
	runner, err := compile.New(ctx)
	if err != nil {
		t.Fatalf("compile.New: %v", err)
	}
	defer runner.Close(ctx)

	sections := []inputSection{
		{
			ID:    "smoke",
			Title: "Smoke",
			Desc:  "Unit test cards",
			Cards: []inputCard{
				{ID: "ex-1", Title: exs[0].Name, Raw: exs[0].Src},
				{
					ID:    "declined",
					Title: "Declined N×N Bar",
					Raw: `{
						"data": {"values": [{"a": "x", "b": "y"}]},
						"chart_spec": {"chartType": "Bar Chart", "encodings": {"x": {"field": "a"}, "y": {"field": "b"}}}
					}`,
				},
			},
		},
	}

	baseDir := filepath.Join(t.TempDir(), "baseline")
	p1, err := buildGallery(ctx, runner, sections, baseDir, "")
	if err != nil {
		t.Fatalf("buildGallery baseline: %v", err)
	}
	if p1.Stats.Total != 2 || p1.Stats.TermOK != 1 || p1.Stats.Interactive != 1 || p1.Stats.TermDecline != 1 || p1.Stats.RasterOK != 1 {
		t.Fatalf("unexpected stats: %+v", p1.Stats)
	}
	htmlBytes, err := os.ReadFile(filepath.Join(baseDir, "index.html"))
	if err != nil {
		t.Fatalf("read index.html: %v", err)
	}
	if !strings.Contains(string(htmlBytes), `"markCount":5`) {
		t.Fatalf("expected interactive markCount in generated index.html")
	}

	// Modify card 1 and compare against baseline.
	sections[0].Cards[0].Raw = exs[1].Src
	cmpDir := filepath.Join(t.TempDir(), "after")
	p2, err := buildGallery(ctx, runner, sections, cmpDir, baseDir)
	if err != nil {
		t.Fatalf("buildGallery compare: %v", err)
	}
	if !p2.HasBaseline || p2.Stats.Changed != 1 {
		t.Fatalf("expected 1 changed card against baseline, got %+v", p2.Stats)
	}
}
