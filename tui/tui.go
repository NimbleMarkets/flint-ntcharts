package tui

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	tea "charm.land/bubbletea/v2"
	"charm.land/lipgloss/v2"

	"github.com/NimbleMarkets/flint-ntcharts/envelope"
	"github.com/NimbleMarkets/ntcharts/v2/spec"
	"github.com/charmbracelet/x/ansi"
)

// MaxDocumentBytes caps the size of a single JSON document read by WatchFile
// or ReadStream (32 MiB) so an oversized push cannot exhaust process memory.
const MaxDocumentBytes = 32 << 20

// ErrDocumentTooLarge is reported via SourceErrMsg when an incoming file or
// stream document exceeds MaxDocumentBytes.
var ErrDocumentTooLarge = errors.New("tui: document exceeds maximum size")

// Compiler abstracts the flint compiler: native (embedded wasm via
// compile.Runner) or browser (ntshim flintchart via an app adapter).
// Implementations must apply opts to the input (envelope.Apply) before
// compiling; dropping them breaks fit-to-window silently.
type Compiler interface {
	Compile(ctx context.Context, input []byte, opts ...envelope.Option) (spec.Spec, []envelope.Warning, error)
}

// InputMsg delivers a new JSON document from any source (file, stdin, socket).
type InputMsg struct {
	Raw    []byte
	Source string
}

// SourceErrMsg reports a source-level failure (read error, accept error).
type SourceErrMsg struct{ Err error }

var (
	statusStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("8"))
	errStyle    = lipgloss.NewStyle().Foreground(lipgloss.Color("9"))
	warnStyle   = lipgloss.NewStyle().Foreground(lipgloss.Color("3"))
)

// Model is the flint-tui bubbletea model. Zero value is not usable; use New.
type Model struct {
	compiler Compiler

	width, height int
	raw           []byte // last received document (re-rendered on resize)
	source        string

	pane     Pane
	warnings []envelope.Warning
	err      error
	waiting  bool   // no document received yet
	notice   string // one-off message from a key (g), shown on the status line until the next render
	renderer string // the toggle key's override of the document's renderer: \"\", \"text\" or \"raster\"

	// gen is bumped on every InputMsg/WindowSizeMsg so in-flight renderedMsg
	// results from a superseded request can be told apart from the latest
	// one and dropped (renders run concurrently and can complete out of order).
	gen          int
	cancelRender context.CancelFunc
}

// New builds a Model backed by c: a native *compile.Runner (embedded wasm) or
// any other Compiler implementation (e.g. a browser/js host adapter).
func New(c Compiler) Model {
	return Model{compiler: c, waiting: true, pane: NewPane()}
}

func (m *Model) cancelInFlight() {
	if m.cancelRender != nil {
		m.cancelRender()
		m.cancelRender = nil
	}
}

func (m Model) Init() tea.Cmd { return m.pane.Init() }

func (m Model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width, m.height = msg.Width, msg.Height
		m.gen++
		cmd := m.rerenderCmd()
		return m, tea.Batch(m.pane.Update(msg), m.pane.SetSize(m.width, max(m.height-1, 0)), cmd)
	case InputMsg:
		m.raw, m.source = msg.Raw, msg.Source
		m.waiting = false
		m.gen++
		cmd := m.rerenderCmd()
		return m, cmd
	case renderedMsg:
		if msg.gen != m.gen {
			return m, nil // stale result from a superseded request
		}
		m.cancelRender = nil
		m.warnings, m.err = msg.warnings, msg.err
		m.notice = ""
		if msg.err == nil {
			// errors keep the last good chart
			return m, m.pane.Apply(Frame{
				Text:              msg.view,
				Image:             msg.img,
				Interactive:       msg.interactive,
				Warnings:          msg.warnings,
				InitialHighlights: msg.highlights,
				top:               msg.top,
				bottom:            msg.bottom,
				right:             msg.right,
				plotW:             msg.plotW,
			})
		}
		return m, nil
	case spec.InspectionMsg:
		fields, _ := json.Marshal(msg.Mark.Fields)
		m.notice = "inspect: " + string(fields) + " · enter selects · esc clears"
		return m, nil
	case spec.SelectionMsg:
		m.notice = fmt.Sprintf("%d selected · arrows inspect · enter toggles · esc clears", len(msg.Marks))
		return m, nil
	case SourceErrMsg:
		m.err = msg.Err
		return m, nil
	case tea.KeyMsg:
		switch msg.String() {
		case "q", "ctrl+c":
			m.cancelInFlight()
			return m, tea.Sequence(m.pane.Close(), tea.Quit)
		case "r":
			// Flip the chart on screen between the text and raster renderers.
			if m.raw == nil {
				return m, nil
			}
			m.renderer = ToggleRenderer(m.raw, m.renderer)
			m.notice = "renderer: " + m.renderer
			m.gen++
			cmd := m.rerenderCmd()
			return m, cmd
		case "g":
			cmd, note := m.pane.Toggle() // Kitty graphics <-> glyphs, for raster charts
			m.notice = note
			return m, cmd
		}
	}
	// Anything else is the pane's: terminal probe replies, Kitty frames.
	return m, m.pane.Update(msg)
}

// rerenderCmd cancels any superseded in-flight compile and re-renders the
// retained document asynchronously so the update loop stays responsive.
func (m *Model) rerenderCmd() tea.Cmd {
	m.cancelInFlight()
	if m.raw == nil || m.width <= 0 || m.height <= 1 {
		return nil
	}
	ctx, cancel := context.WithCancel(context.Background())
	m.cancelRender = cancel
	compiler, raw, gen := m.compiler, m.raw, m.gen
	w, h := m.width, m.height-1 // reserve the status line
	cellW, cellH := m.pane.CellPixelSize()
	opts := FrameOptions{CellW: cellW, CellH: cellH, Renderer: m.renderer, Interactive: true}
	return func() tea.Msg {
		defer cancel()
		msg := renderDocCtx(ctx, compiler, raw, w, h, opts)
		msg.gen = gen
		return msg
	}
}

func (m Model) View() tea.View {
	var body string
	switch {
	case m.waiting:
		body = statusStyle.Render("waiting for a chart document…")
	default:
		body = m.pane.View()
	}
	// pad/truncate body to exactly height-1 lines so the status line stays put
	lines := strings.Split(strings.TrimRight(body, "\n"), "\n")
	max := m.height - 1
	if max < 0 {
		max = 0
	}
	if len(lines) > max {
		lines = lines[:max]
	}
	for len(lines) < max {
		lines = append(lines, "")
	}
	v := tea.NewView(strings.Join(lines, "\n") + "\n" + m.statusLine())
	v.AltScreen = true
	if !m.waiting {
		v.Images = m.pane.TeaImages(0, 0)
	}
	if !m.waiting && m.pane.Interactive() {
		// Capture the mouse only for a chart that uses it; otherwise leave the
		// terminal's own text selection alone.
		v.MouseMode = tea.MouseModeCellMotion
	}
	return v
}

func (m Model) statusLine() string {
	mode := ""
	if m.pane.HasImage() {
		mode = " · raster"
	}
	left := statusStyle.Render(fmt.Sprintf("flint-tui · %s · %dx%d%s", orDash(m.source), m.width, m.height, mode))
	var line string
	switch {
	case m.err != nil:
		n := m.width - lipgloss.Width(left) - 2
		if n <= 0 {
			n = 0
		}
		line = left + "  " + errStyle.Render(ansi.Truncate(m.err.Error(), n, "…"))
	case m.notice != "":
		n := m.width - lipgloss.Width(left) - 2
		if n <= 0 {
			n = 0
		}
		line = left + "  " + statusStyle.Render(ansi.Truncate(m.notice, n, "…"))
	case len(m.warnings) > 0:
		w := fmt.Sprintf("%d warning(s): %s", len(m.warnings), m.warnings[0].Message)
		n := m.width - lipgloss.Width(left) - 2
		if n <= 0 {
			n = 0
		}
		line = left + "  " + warnStyle.Render(ansi.Truncate(w, n, "…"))
	default:
		line = left
	}
	// Safety net: the suffix budgeting above sizes the error/warning text to
	// fit, but "left" itself (e.g. a long source path) can already overflow
	// m.width, which would wrap the status line. Clamp the whole line.
	return ansi.Truncate(line, m.width, "")
}

func orDash(s string) string {
	if s == "" {
		return "—"
	}
	return s
}
