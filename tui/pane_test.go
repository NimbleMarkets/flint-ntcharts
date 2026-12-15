package tui

import (
	"image"
	"image/color"
	"reflect"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"
	"nimbleterminal.dev/ntpicture"
)

func solid(w, h int, c color.Color) image.Image {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, c)
		}
	}
	return img
}

// drivePane runs a Bubble Tea command tree (including BatchMsg and private
// sequenceMsg slices) against p.Update without opening a terminal.
func drivePane(t *testing.T, p *Pane, cmd tea.Cmd) {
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
		run(p.Update(msg))
	}
	run(cmd)
}

func TestPaneShowsText(t *testing.T) {
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	drivePane(t, &p, p.SetSize(20, 6))
	drivePane(t, &p, p.Apply(Frame{Text: "hello\nchart"}))
	if got := p.View(); got != "hello\nchart" {
		t.Fatalf("View = %q", got)
	}
}

func TestPaneShowsAnImageInTheCellArea(t *testing.T) {
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	drivePane(t, &p, p.SetSize(20, 6))
	drivePane(t, &p, p.Apply(Frame{Image: solid(160, 96, color.RGBA{R: 200, G: 40, B: 40, A: 255})}))
	v := p.View()
	if lines := strings.Split(v, "\n"); len(lines) != 6 {
		t.Fatalf("image is %d lines, want the 6 rows of the pane", len(lines))
	}
	if strings.TrimSpace(v) == "" {
		t.Fatal("image drew nothing")
	}
}

func TestPaneTextReplacesAnImage(t *testing.T) {
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	drivePane(t, &p, p.SetSize(20, 6))
	drivePane(t, &p, p.Apply(Frame{Image: solid(160, 96, color.White)}))
	drivePane(t, &p, p.Apply(Frame{Text: "back to text"}))
	if got := p.View(); got != "back to text" {
		t.Fatalf("View = %q", got)
	}
	if imgs := p.TeaImages(0, 0); len(imgs) != 0 {
		t.Fatalf("text chart must not leave TeaImages overlays: %v", imgs)
	}
}

func TestPaneReportsItsCellPixelSize(t *testing.T) {
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	w, h := p.CellPixelSize()
	if w <= 0 || h <= 0 {
		t.Fatalf("cell pixel size %dx%d", w, h)
	}
}

func TestPaneStartsInGlyphMode(t *testing.T) {
	t.Setenv("NT_KITTY", "")
	t.Setenv("NTCHARTS_KITTY", "")
	t.Setenv("FLINT_KITTY", "")
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	if p.Mode() != ntpicture.PictureGlyph {
		t.Fatal("a pane must work without Kitty until the terminal says it can")
	}
}

func TestPaneToggleSaysWhatItDid(t *testing.T) {
	t.Setenv("NT_KITTY", "")
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	drivePane(t, &p, p.SetSize(20, 6))
	drivePane(t, &p, p.SetKittyCapability(ntpicture.KittyCapabilitySupported))
	drivePane(t, &p, p.Apply(Frame{Image: solid(160, 96, color.White)}))
	if p.Mode() != ntpicture.PictureKitty {
		t.Fatalf("auto mode with Kitty supported = %v, want Kitty", p.Mode())
	}

	cmd, note := p.Toggle()
	drivePane(t, &p, cmd)
	if p.Mode() != ntpicture.PictureGlyph || !strings.Contains(note, "glyphs") {
		t.Fatalf("mode=%v note=%q, want glyphs", p.Mode(), note)
	}
	cmd, note = p.Toggle()
	drivePane(t, &p, cmd)
	if p.Mode() != ntpicture.PictureKitty || !strings.Contains(note, "Kitty graphics") {
		t.Fatalf("mode=%v note=%q, want Kitty", p.Mode(), note)
	}
}

func TestPaneTeaImagesOverlaysForSixelAndITerm2(t *testing.T) {
	t.Setenv("NT_KITTY", "")
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	drivePane(t, &p, p.SetSize(20, 6))
	drivePane(t, &p, p.SetKittyCapability(ntpicture.KittyCapabilityUnsupported))
	drivePane(t, &p, p.SetImageProtocol(tea.ImageProtocolSixel))
	drivePane(t, &p, p.Apply(Frame{Image: solid(160, 96, color.RGBA{R: 20, G: 120, B: 220, A: 255})}))

	if p.Mode() != ntpicture.PictureTeaImage {
		t.Fatalf("mode = %v, want PictureTeaImage for Sixel", p.Mode())
	}
	// View reserves the 20x6 blank cell footprint while TeaImages carries the overlay.
	if lines := strings.Split(p.View(), "\n"); len(lines) != 6 || len(lines[0]) != 20 {
		t.Fatalf("reserved grid lines=%d width=%d, want 6x20", len(lines), len(lines[0]))
	}
	imgs := p.TeaImages(43, 1)
	if len(imgs) != 1 || imgs[0].X != 43 || imgs[0].Y != 1 || imgs[0].Width != 20 || imgs[0].Height != 6 {
		t.Fatalf("TeaImages = %+v, want 1 overlay at (43,1) 20x6", imgs)
	}

	cmd, note := p.Toggle()
	drivePane(t, &p, cmd)
	if p.Mode() != ntpicture.PictureGlyph || !strings.Contains(note, "glyphs") {
		t.Fatalf("after toggle mode=%v note=%q, want glyphs", p.Mode(), note)
	}
	if got := p.TeaImages(43, 1); len(got) != 0 {
		t.Fatalf("glyph mode must not emit TeaImages: %+v", got)
	}

	cmd, note = p.Toggle()
	drivePane(t, &p, cmd)
	if p.Mode() != ntpicture.PictureTeaImage || !strings.Contains(note, "Sixel graphics") {
		t.Fatalf("after second toggle mode=%v note=%q, want Sixel graphics", p.Mode(), note)
	}
}

// The picture component refuses Kitty mode unless the terminal said it supports
// it. A silent no-op looks like a broken key, so the pane reports ntpicture's
// own reason, which names the NT_KITTY override.
func TestPaneToggleExplainsWhyItCannotEnterKitty(t *testing.T) {
	t.Setenv("NT_KITTY", "")
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	drivePane(t, &p, p.SetSize(20, 6))
	drivePane(t, &p, p.SetKittyCapability(ntpicture.KittyCapabilityUnsupported))
	drivePane(t, &p, p.Apply(Frame{Image: solid(160, 96, color.White)}))

	_, note := p.Toggle()
	if p.Mode() != ntpicture.PictureGlyph {
		t.Fatal("must stay in glyph mode")
	}
	for _, want := range []string{"glyphs", "NT_KITTY=supported"} {
		if !strings.Contains(note, want) {
			t.Fatalf("note %q lacks %q", note, want)
		}
	}
	if want := ntpicture.ErrKittyNotDetected.Error(); !strings.Contains(note, want) {
		t.Fatalf("note %q should carry ntpicture's reason %q", note, want)
	}
}

// While the probe is unanswered the reason is different, and so is the advice.
func TestPaneToggleSaysWhenTheProbeIsStillPending(t *testing.T) {
	t.Setenv("NT_KITTY", "")
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	drivePane(t, &p, p.SetSize(20, 6))
	drivePane(t, &p, p.Apply(Frame{Image: solid(160, 96, color.White)}))

	_, note := p.Toggle()
	if !strings.Contains(note, ntpicture.ErrKittyProbePending.Error()) {
		t.Fatalf("note %q should say the probe is pending", note)
	}
}

func TestPaneToggleWithATextChartSaysSo(t *testing.T) {
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	drivePane(t, &p, p.Apply(Frame{Text: "text chart"}))
	_, note := p.Toggle()
	if !strings.Contains(note, "text") {
		t.Fatalf("note %q should say the chart is text", note)
	}
}

// NT_KITTY is ntpicture's variable; NTCHARTS_KITTY and FLINT_KITTY stay as
// compatibility aliases in descending precedence.
func TestKittyEnvPrecedenceAndAliases(t *testing.T) {
	t.Setenv("NT_KITTY", "")
	t.Setenv("NTCHARTS_KITTY", "")
	t.Setenv("FLINT_KITTY", "1")
	p1 := NewPane()
	defer func() { drivePane(t, &p1, p1.Close()) }()
	if p1.KittySupported() != ntpicture.KittyCapabilitySupported {
		t.Fatal("FLINT_KITTY=1 must force Kitty on")
	}

	t.Setenv("FLINT_KITTY", "0")
	p2 := NewPane()
	defer func() { drivePane(t, &p2, p2.Close()) }()
	if p2.KittySupported() != ntpicture.KittyCapabilityUnsupported {
		t.Fatal("FLINT_KITTY=0 must force Kitty off")
	}

	t.Setenv("NTCHARTS_KITTY", "unsupported")
	t.Setenv("FLINT_KITTY", "1")
	p3 := NewPane()
	defer func() { drivePane(t, &p3, p3.Close()) }()
	if p3.KittySupported() != ntpicture.KittyCapabilityUnsupported {
		t.Fatal("NTCHARTS_KITTY must win over FLINT_KITTY")
	}

	t.Setenv("NT_KITTY", "supported")
	p4 := NewPane()
	defer func() { drivePane(t, &p4, p4.Close()) }()
	if p4.KittySupported() != ntpicture.KittyCapabilitySupported {
		t.Fatal("NT_KITTY must win over NTCHARTS_KITTY and FLINT_KITTY")
	}
}

func TestPaneStaysInGlyphModeWhenForcedOff(t *testing.T) {
	t.Setenv("NT_KITTY", "")
	t.Setenv("NTCHARTS_KITTY", "")
	t.Setenv("FLINT_KITTY", "0")
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	drivePane(t, &p, p.SetSize(20, 6))
	drivePane(t, &p, p.Apply(Frame{Image: solid(160, 96, color.White)}))
	drivePane(t, &p, p.Update(nil))
	if p.Mode() != ntpicture.PictureGlyph {
		t.Fatal("FLINT_KITTY=0 must keep glyph mode")
	}
}

func TestPaneReportsWhetherItHoldsAnImage(t *testing.T) {
	p := NewPane()
	defer func() { drivePane(t, &p, p.Close()) }()
	if p.HasImage() {
		t.Fatal("an empty pane holds no image")
	}
	drivePane(t, &p, p.Apply(Frame{Image: solid(16, 16, color.White)}))
	if !p.HasImage() {
		t.Fatal("pane should hold the image")
	}
	drivePane(t, &p, p.Apply(Frame{Text: "t"}))
	if p.HasImage() {
		t.Fatal("a text frame clears the image")
	}
}
