package tui

import (
	"image"
	"os"
	"strings"

	tea "charm.land/bubbletea/v2"
	"nimbleterminal.dev/ntpicture"

	"github.com/NimbleMarkets/flint-ntcharts/envelope"
	"github.com/NimbleMarkets/ntcharts/v2/spec"
)

// Frame is one rendered chart: terminal text from the text renderer, or an
// image from the raster renderer for a [Pane] to place. Exactly one of Text
// and Image is set.
type Frame struct {
	// Interactive is optional retained state for a text chart.
	Interactive       *spec.InteractiveModel
	Text              string
	Image             image.Image
	Warnings          []envelope.Warning
	InitialHighlights []string
	top, bottom       []string
	right             []string
	plotW             int
}

// Pane shows the chart area of a viewer. It holds the latest [Frame] and draws
// either its text or its image, so a host (flint-tui, flint-edit) treats both
// renderers alike: send it the frames, forward it the messages, put View where
// the chart goes, and append TeaImages to tea.View.Images.
//
// Images go through ntpicture.Picture: Kitty graphics when the terminal answers
// the capability probe, Sixel or iTerm2 overlays via Bubble Tea's View.Images
// when supported, and half-block glyphs otherwise. Kitty output is a grid of
// placeholder cells and TeaImages reserves a blank cell grid, so both compose
// with surrounding text (a pane joined next to an editor, say) like any other
// string.
//
// A Pane may be held by value in a Bubble Tea model; its underlying Picture is
// shared by pointer and must be closed via Close before quitting.
type Pane struct {
	interactive           *spec.InteractiveModel
	initialHighlights     []string
	frameTop, frameBottom []string
	frameRight            []string
	plotW                 int
	pic                   *ntpicture.Picture
	text                  string
	hasImage              bool
	kittyForced           bool
}

// parseKittyEnv maps a truthy/falsy Kitty override string to a capability.
func parseKittyEnv(val string) (ntpicture.KittyCapability, bool) {
	switch strings.ToLower(strings.TrimSpace(val)) {
	case "supported", "true", "1", "on", "yes":
		return ntpicture.KittyCapabilitySupported, true
	case "unsupported", "false", "0", "off", "no":
		return ntpicture.KittyCapabilityUnsupported, true
	default:
		return ntpicture.KittyCapabilityUnknown, false
	}
}

// NewPane returns an empty pane configured for automatic Kitty, Sixel/iTerm2,
// and half-block glyph selection.
//
// ntpicture reads NT_KITTY=supported|unsupported natively. When NT_KITTY is
// unset, NTCHARTS_KITTY and then FLINT_KITTY=1|0 are accepted as compatibility
// aliases.
func NewPane() Pane {
	pic := ntpicture.New(ntpicture.Options{
		Render:    ntpicture.Config{Fit: ntpicture.FitContain},
		AutoMode:  true,
		TeaImages: true,
	})
	_, kittyForced := parseKittyEnv(os.Getenv("NT_KITTY"))
	if !kittyForced && os.Getenv("NT_KITTY") == "" {
		if c, ok := parseKittyEnv(os.Getenv("NTCHARTS_KITTY")); ok {
			kittyForced = true
			pic.Session().SetKittyCapability(c)
			pic.SetMode(ntpicture.PictureAuto)
		} else if c, ok := parseKittyEnv(os.Getenv("FLINT_KITTY")); ok {
			kittyForced = true
			pic.Session().SetKittyCapability(c)
			pic.SetMode(ntpicture.PictureAuto)
		}
	}
	return Pane{pic: pic, kittyForced: kittyForced}
}

func (p *Pane) ensurePic() *ntpicture.Picture {
	if p.pic == nil {
		*p = NewPane()
	}
	return p.pic
}

// Init starts terminal capability and cell-geometry discovery. Batch it with
// the host's own Init.
func (p *Pane) Init() tea.Cmd { return p.ensurePic().Init() }

// Close cancels pending image work and deletes any terminal placements. Run
// the returned command before quitting (e.g. tea.Sequence(pane.Close(), tea.Quit)).
func (p *Pane) Close() tea.Cmd {
	if p.pic == nil {
		return nil
	}
	return p.pic.Close()
}

// CellPixelSize is the terminal cell size in pixels, used to size raster
// renders to the chart area.
func (p *Pane) CellPixelSize() (w, h int) { return p.ensurePic().CellPixelSize() }

// HasImage reports whether the pane is showing an image, not text.
func (p *Pane) HasImage() bool { return p.hasImage }

// Interactive reports whether the pane is showing a selectable text chart,
// which takes mouse and key input through Update. A host need not capture the
// mouse for any other content.
func (p *Pane) Interactive() bool { return p.interactive != nil && !p.hasImage }

// Mode reports whether images are drawn with Kitty graphics, Bubble Tea image
// overlays (Sixel/iTerm2), or half-block glyphs.
func (p *Pane) Mode() ntpicture.PictureMode { return p.ensurePic().Mode() }

// KittySupported reports the Kitty graphics capability of the pane's session.
func (p *Pane) KittySupported() ntpicture.KittyCapability {
	return p.ensurePic().KittySupported()
}

// ImageProtocol reports the Bubble Tea image protocol observed on the pane's
// session (tea.ImageProtocolAuto before discovery).
func (p *Pane) ImageProtocol() tea.ImageProtocol {
	return p.ensurePic().ImageProtocol()
}

// SetKittyCapability overrides the pane session's Kitty capability while
// preserving automatic mode selection.
func (p *Pane) SetKittyCapability(c ntpicture.KittyCapability) tea.Cmd {
	p.kittyForced = c != ntpicture.KittyCapabilityUnknown
	return p.ensurePic().SetKittyCapability(c)
}

// SetImageProtocol overrides the pane session's Bubble Tea image protocol while
// preserving automatic mode selection.
func (p *Pane) SetImageProtocol(proto tea.ImageProtocol) tea.Cmd {
	return p.ensurePic().SetImageProtocol(proto)
}

// SetSize sets the chart area in terminal cells.
func (p *Pane) SetSize(cols, rows int) tea.Cmd { return p.ensurePic().SetSize(cols, rows) }

func selectionIDs(m *spec.InteractiveModel) []string {
	if m == nil {
		return nil
	}
	marks := m.Selection().Marks
	if len(marks) == 0 {
		return nil
	}
	ids := make([]string, len(marks))
	for i, mark := range marks {
		ids[i] = mark.ID
	}
	return ids
}

func sameIDSet(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	if len(a) == 0 {
		return true
	}
	counts := make(map[string]int, len(a))
	for _, id := range a {
		counts[id]++
	}
	for _, id := range b {
		if counts[id] == 0 {
			return false
		}
		counts[id]--
	}
	return true
}

// Apply makes f the pane's content. A text frame clears any image.
func (p *Pane) Apply(f Frame) tea.Cmd {
	pic := p.ensurePic()
	if f.Interactive != nil && p.interactive != nil {
		available := make(map[string]bool, len(f.Interactive.Marks()))
		for _, mark := range f.Interactive.Marks() {
			available[mark.ID] = true
		}
		prevSel := selectionIDs(p.interactive)
		userModified := !sameIDSet(prevSel, p.initialHighlights)
		declChanged := !sameIDSet(f.InitialHighlights, p.initialHighlights)
		if userModified && !declChanged {
			var ids []string
			for _, id := range prevSel {
				if available[id] {
					ids = append(ids, id)
				}
			}
			_, _ = f.Interactive.Highlight(ids...)
		}
		if !declChanged {
			if mark, ok := p.interactive.Focused(); ok && available[mark.ID] {
				_, _ = f.Interactive.Inspect(mark.ID)
			}
		}
	}
	p.interactive = f.Interactive
	if f.Interactive != nil {
		p.initialHighlights = append([]string(nil), f.InitialHighlights...)
	} else {
		p.initialHighlights = nil
	}
	p.frameTop, p.frameBottom = f.top, f.bottom
	p.frameRight, p.plotW = f.right, f.plotW
	if f.Image != nil {
		p.hasImage = true
		return pic.SetImage(f.Image)
	}
	p.text = f.Text
	if p.hasImage {
		p.hasImage = false
		return pic.SetImage(nil)
	}
	return nil
}

func (p *Pane) kittyBlocked() error {
	switch p.ensurePic().KittySupported() {
	case ntpicture.KittyCapabilitySupported:
		return nil
	case ntpicture.KittyCapabilityUnknown:
		return ntpicture.ErrKittyProbePending
	default:
		if p.kittyForced {
			return ntpicture.ErrKittyNotDetected
		}
		return ntpicture.ErrKittyProbeTimeout
	}
}

// Toggle switches an image between terminal graphics (Kitty, Sixel, or iTerm2)
// and half-block glyphs and returns a one-line note saying what happened, for
// a status line. When no graphics protocol is available it stays in glyphs and
// reports ntpicture's reason, which names the NT_KITTY override. After an
// explicit toggle the pane stops switching modes automatically.
func (p *Pane) Toggle() (tea.Cmd, string) {
	if !p.hasImage {
		return nil, "ctrl+g switches raster charts between terminal graphics and glyphs; this chart is text (add \"renderer\": \"raster\" to the document, or try flint-edit -example 8)"
	}
	pic := p.ensurePic()
	before := pic.Mode()
	blocked := p.kittyBlocked()
	cmd := pic.ToggleMode()
	switch after := pic.Mode(); {
	case after == before:
		if blocked != nil {
			return cmd, "images stay as glyphs: " + blocked.Error()
		}
		return cmd, "image mode unchanged"
	case after == ntpicture.PictureKitty:
		return cmd, "image mode: Kitty graphics"
	case after == ntpicture.PictureTeaImage:
		switch pic.ImageProtocol() {
		case tea.ImageProtocolSixel:
			return cmd, "image mode: Sixel graphics"
		case tea.ImageProtocolITerm2:
			return cmd, "image mode: iTerm2 graphics"
		default:
			return cmd, "image mode: terminal graphics"
		}
	default:
		return cmd, "image mode: glyphs"
	}
}

// Update handles the pane's own messages: terminal capability and geometry
// replies, prepared image frames, and interactive chart input. Forward every
// message the host does not consume.
func (p *Pane) Update(msg tea.Msg) tea.Cmd {
	cmds := []tea.Cmd{p.ensurePic().Update(msg)}
	if p.Interactive() {
		// Host layout sizes the chart; terminal WindowSizeMsg is not pane-local.
		switch m := msg.(type) {
		case tea.WindowSizeMsg:
		case tea.MouseClickMsg:
			m.Y -= len(p.frameTop)
			if m.Y >= 0 && (p.plotW <= 0 || m.X < p.plotW) {
				cmds = append(cmds, p.interactive.Update(m))
			}
		default:
			cmds = append(cmds, p.interactive.Update(msg))
		}
	}
	return tea.Batch(cmds...)
}

// View is the chart's cell-plane content: Kitty placeholders, a blank cell grid
// reserved for TeaImages overlays, half-block glyphs, or text.
func (p *Pane) View() string {
	if p.hasImage {
		return strings.TrimRight(p.ensurePic().View(), "\n")
	}
	if p.interactive != nil {
		plotText := p.interactive.View()
		if len(p.frameRight) > 0 {
			plotText = joinPlotRight(plotText, p.frameRight, p.plotW)
		}
		if len(p.frameTop) == 0 && len(p.frameBottom) == 0 {
			return plotText
		}
		rows := make([]string, 0, len(p.frameTop)+1+len(p.frameBottom))
		rows = append(rows, p.frameTop...)
		rows = append(rows, plotText)
		rows = append(rows, p.frameBottom...)
		return strings.Join(rows, "\n")
	}
	return p.text
}

// TeaImages returns Bubble Tea View.Images overlay descriptors positioned at
// (x, y) in view coordinates when the pane is displaying a Sixel or iTerm2
// raster image, or nil otherwise.
func (p *Pane) TeaImages(x, y int, occluders ...image.Rectangle) []tea.Image {
	if !p.hasImage || p.pic == nil {
		return nil
	}
	return p.pic.TeaImages(x, y, occluders...)
}
