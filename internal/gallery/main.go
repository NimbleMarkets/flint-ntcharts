// Command gallery builds a static HTML contact sheet of flint-ntcharts renders:
// flint-edit's built-in examples and Flint corpus cases rendered side-by-side at
// 72×18 terminal cells, 44×15 compact terminal cells, interactive mark
// selection, and 640×360 raster PNGs.
//
// Run from the repository root:
//
//	go run ./internal/gallery
//	go run ./internal/gallery -all
//	go run ./internal/gallery -compare /tmp/gallery-baseline
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"image/png"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/NimbleMarkets/flint-ntcharts/compile"
	"github.com/NimbleMarkets/flint-ntcharts/envelope"
	"github.com/NimbleMarkets/flint-ntcharts/internal/editor"
	"github.com/NimbleMarkets/flint-ntcharts/raster"
	"github.com/NimbleMarkets/flint-ntcharts/tui"
)

//go:embed page.html
var pageTemplate string

type inputCard struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Raw   string `json:"raw"`
}

type inputSection struct {
	ID    string      `json:"id"`
	Title string      `json:"title"`
	Desc  string      `json:"desc"`
	Cards []inputCard `json:"cards"`
}

type warnItem struct {
	Severity string `json:"severity"`
	Code     string `json:"code"`
	Message  string `json:"message"`
}

type outCard struct {
	ID            string     `json:"id"`
	Title         string     `json:"title"`
	Warnings      []warnItem `json:"warnings,omitempty"`
	Term72        string     `json:"term72,omitempty"`
	Term72Sel     string     `json:"term72Sel,omitempty"`
	SelSummary    string     `json:"selSummary,omitempty"`
	MarkCount     int        `json:"markCount,omitempty"`
	Term44        string     `json:"term44,omitempty"`
	Term44Err     string     `json:"term44Err,omitempty"`
	TermNote      string     `json:"termNote,omitempty"`
	TermErr       string     `json:"termErr,omitempty"`
	RasterImg     string     `json:"rasterImg,omitempty"`
	RasterSHA256  string     `json:"rasterSHA256,omitempty"`
	RasterErr     string     `json:"rasterErr,omitempty"`
	RasterDefault bool       `json:"rasterDefault,omitempty"`

	// Populated when -compare points at a baseline gallery directory.
	HasPrev       bool   `json:"hasPrev,omitempty"`
	Changed       bool   `json:"changed,omitempty"`
	PrevTerm72    string `json:"prevTerm72,omitempty"`
	PrevTermNote  string `json:"prevTermNote,omitempty"`
	PrevTermErr   string `json:"prevTermErr,omitempty"`
	PrevRasterImg string `json:"prevRasterImg,omitempty"`
	PrevRasterErr string `json:"prevRasterErr,omitempty"`
}

type outSection struct {
	ID    string    `json:"id"`
	Title string    `json:"title"`
	Desc  string    `json:"desc"`
	Cards []outCard `json:"cards"`
}

type galleryStats struct {
	Total       int `json:"total"`
	TermOK      int `json:"termOK"`
	TermDecline int `json:"termDecline"`
	Interactive int `json:"interactive"`
	RasterOK    int `json:"rasterOK"`
	Changed     int `json:"changed"`
}

type galleryPayload struct {
	HasBaseline   bool         `json:"hasBaseline,omitempty"`
	BaselineLabel string       `json:"baselineLabel,omitempty"`
	Stats         galleryStats `json:"stats"`
	Sections      []outSection `json:"sections"`
}

func docWantsRaster(raw []byte) bool {
	var probe struct {
		Renderer string `json:"renderer"`
	}
	return json.Unmarshal(raw, &probe) == nil && probe.Renderer == "raster"
}

func loadCorpusSections(jsDir string, all bool) ([]inputSection, error) {
	tsxBin, err := filepath.Abs(filepath.Join(jsDir, "node_modules", ".bin", "tsx"))
	if err != nil {
		return nil, err
	}
	args := []string{filepath.Join("scripts", "gallery-cases.ts")}
	if all {
		args = append(args, "--all")
	}
	var cmd *exec.Cmd
	if _, err := os.Stat(tsxBin); err == nil {
		cmd = exec.Command(tsxBin, args...)
	} else {
		npxArgs := append([]string{"tsx"}, args...)
		cmd = exec.Command("npx", npxArgs...)
	}
	cmd.Dir = jsDir
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("gallery-cases.ts: %w\n%s", err, stderr.String())
	}
	var sections []inputSection
	if err := json.Unmarshal(stdout.Bytes(), &sections); err != nil {
		return nil, fmt.Errorf("decode gallery-cases.ts output: %w", err)
	}
	return sections, nil
}

func editorSection() inputSection {
	exs := editor.Examples()
	cards := make([]inputCard, len(exs))
	for i, ex := range exs {
		cards[i] = inputCard{
			ID:    fmt.Sprintf("example-%d", i+1),
			Title: fmt.Sprintf("%d · %s", i+1, ex.Name),
			Raw:   ex.Src,
		}
	}
	return inputSection{
		ID:    "examples",
		Title: fmt.Sprintf("flint-edit examples (%d)", len(cards)),
		Desc:  "The built-in examples of <code>flint-edit</code>: terminal chart at 72×18 cells (with optional 44×15 compact &amp; interactive mark selection) alongside the <code>ctrl+r</code> raster render (640×360).",
		Cards: cards,
	}
}

func loadBaseline(compareDir string) (map[string]outCard, error) {
	data, err := os.ReadFile(filepath.Join(compareDir, "gallery.json"))
	if err != nil {
		return nil, err
	}
	var prev galleryPayload
	if err := json.Unmarshal(data, &prev); err != nil {
		return nil, err
	}
	byID := make(map[string]outCard, prev.Stats.Total)
	for _, sec := range prev.Sections {
		for _, c := range sec.Cards {
			byID[c.ID] = c
		}
	}
	return byID, nil
}

func buildGallery(ctx context.Context, runner *compile.Runner, sections []inputSection, outDir, compareDir string) (galleryPayload, error) {
	var baseline map[string]outCard
	if compareDir != "" {
		b, err := loadBaseline(compareDir)
		if err != nil {
			return galleryPayload{}, fmt.Errorf("load baseline %s: %w", compareDir, err)
		}
		baseline = b
	}

	imgDir := filepath.Join(outDir, "img")
	if err := os.RemoveAll(outDir); err != nil {
		return galleryPayload{}, err
	}
	if err := os.MkdirAll(imgDir, 0o755); err != nil {
		return galleryPayload{}, err
	}

	var payload galleryPayload
	if baseline != nil {
		payload.HasBaseline = true
		payload.BaselineLabel = filepath.Base(filepath.Clean(compareDir))
	}

	cardIdx := 0
	for _, sec := range sections {
		osec := outSection{
			ID:    sec.ID,
			Title: sec.Title,
			Desc:  sec.Desc,
			Cards: make([]outCard, 0, len(sec.Cards)),
		}
		for _, c := range sec.Cards {
			idx := cardIdx
			cardIdx++
			payload.Stats.Total++

			raw := []byte(c.Raw)
			oc := outCard{
				ID:            c.ID,
				Title:         c.Title,
				RasterDefault: docWantsRaster(raw),
			}

			// 1. Terminal 72x18 (with Interactive: true)
			f72, err72 := tui.RenderFrame(runner, raw, 72, 18, tui.FrameOptions{
				Renderer:    "text",
				Interactive: true,
			})
			if err72 != nil {
				if oc.RasterDefault {
					oc.TermNote = "Raster only: the text renderer does not draw this chart type."
				} else {
					oc.TermErr = err72.Error()
					payload.Stats.TermDecline++
				}
			} else {
				payload.Stats.TermOK++
				oc.Term72 = f72.Text
				for _, w := range f72.Warnings {
					if w.Code == "interaction-unavailable" {
						continue
					}
					oc.Warnings = append(oc.Warnings, warnItem{
						Severity: w.Severity,
						Code:     w.Code,
						Message:  w.Message,
					})
				}
				if f72.Interactive != nil {
					marks := f72.Interactive.Marks()
					if len(marks) > 0 {
						payload.Stats.Interactive++
						oc.MarkCount = len(marks)
						pick := marks[len(marks)/2]
						_, _ = f72.Interactive.Highlight(pick.ID)
						_, _ = f72.Interactive.Inspect(pick.ID)
						var p tui.Pane
						_ = p.Apply(f72)
						oc.Term72Sel = p.View()
						_ = p.Close()
						fieldsJSON, _ := json.Marshal(pick.Fields)
						oc.SelSummary = fmt.Sprintf("mark %s (%d/%d): %s", pick.ID, len(marks)/2+1, len(marks), string(fieldsJSON))
					}
				}

				// 2. Compact Terminal 44x15
				f44, err44 := tui.RenderFrame(runner, raw, 44, 15, tui.FrameOptions{
					Renderer: "text",
				})
				if err44 != nil {
					oc.Term44Err = err44.Error()
				} else {
					oc.Term44 = f44.Text
				}
			}

			// 3. Raster 640x360
			res, rerr := runner.CompileResult(ctx, raw, envelope.WithBaseSize(640, 360), envelope.WithRenderer("raster"))
			if rerr != nil {
				oc.RasterErr = rerr.Error()
			} else if res.ECharts == nil {
				oc.RasterErr = "compiler returned no ECharts option"
			} else {
				img, ierr := raster.RenderFlint(raw, res.ECharts, 640, 360)
				if ierr != nil {
					msg := ierr.Error()
					if strings.HasPrefix(msg, "raster:") {
						oc.RasterErr = msg
					} else {
						oc.RasterErr = "raster: " + msg
					}
				} else {
					fname := fmt.Sprintf("r%03d.png", idx)
					var buf bytes.Buffer
					if err := png.Encode(&buf, img); err != nil {
						return galleryPayload{}, fmt.Errorf("png encode %s: %w", c.ID, err)
					}
					sum := sha256.Sum256(buf.Bytes())
					oc.RasterSHA256 = hex.EncodeToString(sum[:])
					if err := os.WriteFile(filepath.Join(imgDir, fname), buf.Bytes(), 0o644); err != nil {
						return galleryPayload{}, err
					}
					oc.RasterImg = "img/" + fname
					payload.Stats.RasterOK++
				}
			}

			// 4. Attach baseline comparison if requested
			if baseline != nil {
				if prev, ok := baseline[c.ID]; ok {
					oc.HasPrev = true
					oc.PrevTerm72 = prev.Term72
					oc.PrevTermNote = prev.TermNote
					oc.PrevTermErr = prev.TermErr
					oc.PrevRasterErr = prev.RasterErr
					if prev.RasterImg != "" {
						srcImg := filepath.Join(compareDir, filepath.FromSlash(prev.RasterImg))
						if imgBytes, err := os.ReadFile(srcImg); err == nil {
							pfname := fmt.Sprintf("prev-r%03d.png", idx)
							if err := os.WriteFile(filepath.Join(imgDir, pfname), imgBytes, 0o644); err == nil {
								oc.PrevRasterImg = "img/" + pfname
							}
						}
					}
					oc.Changed = oc.Term72 != prev.Term72 ||
						oc.TermErr != prev.TermErr ||
						oc.TermNote != prev.TermNote ||
						oc.RasterSHA256 != prev.RasterSHA256 ||
						oc.RasterErr != prev.RasterErr
				} else {
					oc.Changed = true
				}
				if oc.Changed {
					payload.Stats.Changed++
				}
			}

			osec.Cards = append(osec.Cards, oc)
		}
		payload.Sections = append(payload.Sections, osec)
	}

	jsonBytes, err := json.Marshal(payload)
	if err != nil {
		return galleryPayload{}, err
	}
	if err := os.WriteFile(filepath.Join(outDir, "gallery.json"), jsonBytes, 0o644); err != nil {
		return galleryPayload{}, err
	}
	safeJSON := strings.ReplaceAll(string(jsonBytes), "</", `<\/`)
	finalHTML := strings.Replace(pageTemplate, "__GALLERY_JSON__", safeJSON, 1)
	if err := os.WriteFile(filepath.Join(outDir, "index.html"), []byte(finalHTML), 0o644); err != nil {
		return galleryPayload{}, err
	}
	return payload, nil
}

func main() {
	outFlag := flag.String("out", filepath.Join("gallery", "dist"), "output directory for index.html, gallery.json, and img/")
	jsFlag := flag.String("js", "js", "path to js/ directory containing scripts/gallery-cases.ts")
	allFlag := flag.Bool("all", false, "include all supported Flint corpus cases instead of the curated 48")
	examplesOnly := flag.Bool("examples-only", false, "render only flint-edit's built-in examples (skips Node/TSX corpus extraction)")
	compareFlag := flag.String("compare", "", "optional baseline gallery directory (with gallery.json) for side-by-side comparison")
	flag.Parse()

	sections := []inputSection{editorSection()}
	if !*examplesOnly {
		corpus, err := loadCorpusSections(*jsFlag, *allFlag)
		if err != nil {
			log.Fatal(err)
		}
		sections = append(sections, corpus...)
	}

	ctx := context.Background()
	runner, err := compile.New(ctx)
	if err != nil {
		log.Fatalf("compile.New: %v", err)
	}
	defer runner.Close(ctx)

	payload, err := buildGallery(ctx, runner, sections, *outFlag, *compareFlag)
	if err != nil {
		log.Fatal(err)
	}
	s := payload.Stats
	if payload.HasBaseline {
		log.Printf("Built contact sheet (%d cards: %d terminal, %d interactive, %d declined, %d raster, %d changed vs %s) -> %s",
			s.Total, s.TermOK, s.Interactive, s.TermDecline, s.RasterOK, s.Changed, payload.BaselineLabel, filepath.Join(*outFlag, "index.html"))
	} else {
		log.Printf("Built contact sheet (%d cards: %d terminal, %d interactive, %d declined, %d raster) -> %s",
			s.Total, s.TermOK, s.Interactive, s.TermDecline, s.RasterOK, filepath.Join(*outFlag, "index.html"))
	}
}
