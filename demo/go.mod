module github.com/NimbleMarkets/flint-ntcharts/demo

go 1.26.8

require (
	github.com/NimbleMarkets/flint-ntcharts v0.4.0
	github.com/NimbleMarkets/ntcharts/v2 v2.11.0
	nimbleterminal.dev/booba v0.14.0
	nimbleterminal.dev/ntshim v0.7.0
)

require (
	charm.land/bubbles/v2 v2.2.2 // indirect
	charm.land/bubbletea/v2 v2.3.0 // indirect
	charm.land/lipgloss/v2 v2.1.1 // indirect
	github.com/alecthomas/chroma/v2 v2.27.0 // indirect
	github.com/atotto/clipboard v0.1.4 // indirect
	github.com/bits-and-blooms/bitset v1.30.0 // indirect
	github.com/charmbracelet/colorprofile v0.4.3 // indirect
	github.com/charmbracelet/ultraviolet v0.0.0-20261204153200-39a299002c94 // indirect
	github.com/charmbracelet/x/ansi v0.12.0 // indirect
	github.com/charmbracelet/x/term v0.2.2 // indirect
	github.com/charmbracelet/x/termios v0.1.1 // indirect
	github.com/charmbracelet/x/windows v0.2.2 // indirect
	github.com/clipperhouse/displaywidth v0.11.0 // indirect
	github.com/clipperhouse/uax29/v2 v2.7.0 // indirect
	github.com/dlclark/regexp2/v2 v2.12.0 // indirect
	github.com/dustin/go-humanize v1.1.0 // indirect
	github.com/go-analyze/bulk v0.1.6 // indirect
	github.com/go-analyze/charts v0.6.4 // indirect
	github.com/golang/freetype v0.0.0-20170609003504-e2365dfdc4a0 // indirect
	github.com/ionut-t/goeditor v0.14.1 // indirect
	github.com/lrstanley/bubblezone/v2 v2.0.1 // indirect
	github.com/lucasb-eyer/go-colorful v1.4.1 // indirect
	github.com/mattn/go-runewidth v0.0.33 // indirect
	github.com/muesli/cancelreader v0.2.2 // indirect
	github.com/rivo/uniseg v0.4.8-0.20261110175422-3a370411ca06 // indirect
	github.com/spf13/pflag v1.1.0 // indirect
	github.com/xo/terminfo v1.3.1 // indirect
	golang.org/x/image v0.49.0 // indirect
	golang.org/x/sync v0.25.0 // indirect
	golang.org/x/sys v0.51.0 // indirect
	nimbleterminal.dev/ntpicture v0.3.1 // indirect
)

replace github.com/NimbleMarkets/flint-ntcharts => ../

// atotto/clipboard (via bubbles' textinput) has no js/wasm support; see
// clipboard/. This module is a leaf, so the replace does not reach consumers.
replace github.com/atotto/clipboard => ./clipboard

tool (
	nimbleterminal.dev/booba/cmd/booba-assets
	nimbleterminal.dev/ntshim/cmd/ntshim-assets
)
