// Package raster draws ECharts options as images, using go-analyze/charts.
//
// flint's ECharts backend can describe far more chart types than the ntcharts
// text renderer draws (pies, radars, treemaps, ...). Render turns one of
// those options into an image that ntpicture.Picture can show with Kitty,
// Sixel, iTerm2 graphics, or its half-block glyph fallback.
//
// go-analyze renders only part of what flint emits, and some of what it
// cannot draw it draws as an empty plot without returning an error. Render
// reports that case as [ErrBlank], so callers can fall back to a text chart
// instead of showing nothing.
package raster

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/go-analyze/charts"
)

// ErrBlank is returned when the chart rendered without error but drew no data.
var ErrBlank = errors.New("raster: chart rendered blank")

// ErrUnsupported is returned for a chart go-analyze would draw wrongly: points
// or lines against a category Y axis (a ranged dot plot), which it would place
// by their index, or a line whose X goes back and forth (a connected scatter
// plot's path), which it can only draw over X slots.
var ErrUnsupported = errors.New("raster: go-analyze cannot faithfully draw this chart")

// RenderFlint checks semantics that can be lost when Flint emits ECharts.
// In particular a temporal bump chart can become an ordinary line option
// with no indication that the rank axis must run downwards.
func RenderFlint(input, option []byte, w, h int) (image.Image, error) {
	var doc struct {
		ChartSpec struct {
			ChartType       string          `json:"chartType"`
			ChartProperties json.RawMessage `json:"chartProperties"`
			Encodings       json.RawMessage `json:"encodings"`
		} `json:"chart_spec"`
	}
	if json.Unmarshal(input, &doc) == nil {
		if doc.ChartSpec.ChartType == "Bump Chart" {
			return nil, fmt.Errorf("%w: descending rank axis", ErrUnsupported)
		}
		if len(doc.ChartSpec.ChartProperties) > 0 {
			var props struct {
				Transform json.RawMessage `json:"transform"`
			}
			if json.Unmarshal(doc.ChartSpec.ChartProperties, &props) == nil && len(props.Transform) > 0 {
				var tf struct {
					ChartType string `json:"chartType"`
				}
				if json.Unmarshal(props.Transform, &tf) == nil && tf.ChartType == "Bump Chart" {
					return nil, fmt.Errorf("%w: descending rank axis", ErrUnsupported)
				}
			}
		}
		if len(doc.ChartSpec.Encodings) > 0 {
			var encs map[string]json.RawMessage
			if json.Unmarshal(doc.ChartSpec.Encodings, &encs) == nil {
				for _, ch := range []string{"y", "x"} {
					var axisEnc struct {
						Reverse bool `json:"reverse"`
					}
					if raw, ok := encs[ch]; ok && json.Unmarshal(raw, &axisEnc) == nil && axisEnc.Reverse {
						return nil, fmt.Errorf("%w: descending rank axis", ErrUnsupported)
					}
				}
			}
		}
	}
	return Render(option, w, h)
}

// Render draws the ECharts option (as flint emits it) at w×h pixels. It
// returns [ErrBlank] when the chart's data drew nothing.
func Render(option []byte, w, h int) (image.Image, error) {
	if reason := unsupportedCategoryY(option); reason != "" {
		return nil, fmt.Errorf("%w: %s", ErrUnsupported, reason)
	}
	if invertedValueY(option) {
		return nil, fmt.Errorf("%w: descending value axis", ErrUnsupported)
	}
	if pathOnContinuousX(option) {
		return nil, fmt.Errorf("%w: a path whose X goes back and forth", ErrUnsupported)
	}
	img, ink, err := render(Sanitize(option), w, h)
	if err != nil {
		return nil, err
	}
	if ink < inkThreshold {
		return nil, ErrBlank
	}
	return img, nil
}

// dataInk is the share of the image the chart's data draws in colour, for
// calibrating and testing the blank check.
func dataInk(option []byte, w, h int) (float64, error) {
	_, ink, err := render(option, w, h)
	return ink, err
}

// inkThreshold is the data-ink share below which a chart counts as blank.
// Sparse scatter plots measure about 0.0016 and charts that drew nothing
// measure 0 (see TestDataInkIgnoresTheLegend), so the bar sits between them.
const inkThreshold = 0.0003

func render(option []byte, w, h int) (image.Image, float64, error) {
	if w <= 0 || h <= 0 {
		return nil, 0, fmt.Errorf("raster: bad size %dx%d", w, h)
	}
	full, err := renderImage(option, w, h)
	if err != nil {
		return nil, 0, err
	}
	ink := saturatedShare(full)
	// Axes, grid lines and text are gray, but a legend's swatches are
	// saturated, so a chart whose series drew nothing can still show colour.
	// Subtract what the same chart shows with every series' data removed.
	if bare, ok := withoutData(option); ok {
		if empty, err := renderImage(bare, w, h); err == nil {
			ink -= saturatedShare(empty)
		}
	}
	return full, ink, nil
}

func renderImage(option []byte, w, h int) (image.Image, error) {
	buf, err := renderPNG(option, w, h)
	if err != nil {
		return nil, err
	}
	img, err := png.Decode(bytes.NewReader(buf))
	if err != nil {
		return nil, fmt.Errorf("raster: decode PNG: %w", err)
	}
	return img, nil
}

// withoutData returns the option with every series' data emptied, keeping
// axes, legend and series names.
func withoutData(option []byte) ([]byte, bool) {
	var o map[string]any
	if json.Unmarshal(option, &o) != nil {
		return nil, false
	}
	series, _ := o["series"].([]any)
	for _, s := range series {
		if sm, ok := s.(map[string]any); ok {
			if _, has := sm["data"]; has {
				sm["data"] = []any{}
			}
		}
	}
	out, err := json.Marshal(o)
	return out, err == nil
}

func renderPNG(option []byte, w, h int) (buf []byte, err error) {
	// go-analyze panics on some option shapes; report them as errors.
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("raster: render panic: %v", r)
		}
	}()
	var eo charts.EChartsOption
	if err := json.Unmarshal(option, &eo); err != nil {
		return nil, fmt.Errorf("raster: parse ECharts option: %w", err)
	}
	opt, err := eo.ToOption()
	if err != nil {
		return nil, fmt.Errorf("raster: convert ECharts option: %w", err)
	}
	if err := restoreCandlesticks(&opt, option); err != nil {
		return nil, err
	}
	if opt.ValueFormatter == nil {
		opt.ValueFormatter = formatValue
	}
	breathe(&opt, w)
	p, err := charts.Render(opt, charts.DimensionsOptionFunc(w, h), charts.PNGOutputOptionFunc())
	if err != nil {
		return nil, fmt.Errorf("raster: render: %w", err)
	}
	return p.Bytes()
}

// restoreCandlesticks gives each candlestick series in opt its OHLC data.
//
// go-analyze converts full OHLC tuples itself, but draws a short tuple as a
// flat candle and has no notion of a gap inside one. This keeps a strict
// four-value check and explicit gap handling instead.
//
// Candlestick series are matched by type and order: go-analyze expands some
// series types (pie, doughnut, radar, funnel) into one series per data item,
// so positions in opt.SeriesList do not line up with the option's series.
func restoreCandlesticks(opt *charts.ChartOption, option []byte) error {
	var o struct {
		Series []struct {
			Type string            `json:"type"`
			Data []json.RawMessage `json:"data"`
		} `json:"series"`
	}
	if err := json.Unmarshal(option, &o); err != nil {
		return fmt.Errorf("raster: parse ECharts series: %w", err)
	}
	var converted []int // indexes of the candlestick series in opt.SeriesList
	for i, s := range opt.SeriesList {
		if s.Type == charts.ChartTypeCandlestick {
			converted = append(converted, i)
		}
	}
	n := 0
	for _, s := range o.Series {
		if s.Type != charts.ChartTypeCandlestick {
			continue
		}
		if n >= len(converted) {
			return fmt.Errorf("raster: candlestick series %d not in the converted chart", n)
		}
		values := make([]float64, 0, 4*len(s.Data))
		for _, item := range s.Data {
			oclh, err := candleValues(item)
			if err != nil {
				return err
			}
			values = append(values, oclh[0], oclh[3], oclh[2], oclh[1])
		}
		opt.SeriesList[converted[n]].Values = values
		n++
	}
	return nil
}

// candleValues parses an ECharts candlestick data item, [open, close, low,
// high] or {"value": [...]}. A missing candle (null or "-") is all null
// values. A fifth, leading string is the candle's date or category, which the
// x axis already carries, and is ignored.
func candleValues(item json.RawMessage) ([4]float64, error) {
	null := charts.GetNullValue()
	item = bytes.TrimSpace(item)
	if len(item) > 0 && item[0] == '{' {
		var obj struct {
			Value json.RawMessage `json:"value"`
		}
		if err := json.Unmarshal(item, &obj); err != nil {
			return [4]float64{}, fmt.Errorf("raster: parse candlestick item: %w", err)
		}
		item = bytes.TrimSpace(obj.Value)
	}
	if len(item) == 0 || item[0] != '[' {
		return [4]float64{null, null, null, null}, nil
	}
	var raw []json.RawMessage
	if err := json.Unmarshal(item, &raw); err != nil {
		return [4]float64{}, fmt.Errorf("raster: parse candlestick item: %w", err)
	}
	if len(raw) == 5 && len(bytes.TrimSpace(raw[0])) > 0 && bytes.TrimSpace(raw[0])[0] == '"' {
		raw = raw[1:]
	}
	if len(raw) != 4 {
		return [4]float64{}, fmt.Errorf("raster: candlestick item has %d values, want 4 (open, close, low, high)", len(raw))
	}
	var v [4]float64
	for i, r := range raw {
		v[i] = null
		if err := json.Unmarshal(r, &v[i]); err != nil {
			v[i] = null // null or "-"
		}
	}
	return v, nil
}

// breathe gives a chart room between its parts. go-analyze ignores flint's
// grid margins and packs the plot to within a few pixels of the edges, with
// a value label every 25 pixels or so; at 640×360 that reads as crowded. The
// chart keeps a margin all round (more on the right, where the last X label
// overhangs the plot) and its value axes ask for fewer, rounder labels.
func breathe(opt *charts.ChartOption, w int) {
	opt.Padding = charts.NewBox(16, 16, 28, 14)
	for i := range opt.YAxis {
		a := &opt.YAxis[i]
		if a.LabelCount != 0 || a.LabelCountAdjustment != 0 {
			continue
		}
		// A range flint pinned (a fitted domain) is split evenly between
		// its bounds, so labels read 3.06k, 3.57k, ...: round bounds and a
		// label on each round step instead, as flint's own nice scales do.
		if a.Min != nil && a.Max != nil && *a.Max > *a.Min {
			lo, hi := *a.Min, *a.Max
			if dataLo, dataHi, ok := yAxisSeriesBounds(opt.SeriesList, i); ok {
				if dataLo >= 0 && lo < 0 {
					lo = 0
				}
				if dataHi <= 0 && hi > 0 {
					hi = 0
				}
			}
			lo, hi, step := niceBounds(lo, hi)
			a.Min, a.Max = &lo, &hi
			a.LabelCount = int(math.Round((hi-lo)/step)) + 1
			no := false
			a.PreferNiceIntervals = &no
			continue
		}
		a.LabelCountAdjustment = -3
	}
	x := &opt.XAxis
	if x.LabelCountAdjustment == 0 && len(opt.YAxis) > 0 && len(x.Labels) == 0 {
		x.LabelCountAdjustment = -2 // a horizontal bar chart's value axis
	}
	// When go-analyze subsamples unrotated centered X category labels, it places
	// the penultimate tick at round((lc-1)*n/lc) and unconditionally right-aligns
	// the final category label (n-1). If those two labels actually overlap at the
	// right edge (common with YYYY-MM-DD candlestick dates), step LabelCount down
	// until the penultimate and final labels clear each other.
	if x.LabelCount == 0 && x.LabelRotation == 0 && len(x.Labels) > 2 && (x.BoundaryGap == nil || *x.BoundaryGap) {
		n := len(x.Labels)
		maxRunes := 0
		for _, lbl := range x.Labels {
			if r := utf8.RuneCountInString(lbl); r > maxRunes {
				maxRunes = r
			}
		}
		textW := maxRunes * 7
		axisW := max(w-96, 120)
		maxLC := max(axisW/max(textW+textW/2, 1), 2)
		if maxLC < n {
			step := 1
			lc := 2 + (n-2)/step
			for lc > maxLC {
				step++
				lc = 2 + (n-2)/step
			}
			lc = max(lc, 2)
			finalW := utf8.RuneCountInString(x.Labels[n-1]) * 8
			reduced := false
			for lc > 2 {
				s := float64(n) / float64(lc)
				lastIdx := int(float64(lc-1)*s + 0.5)
				if lastIdx >= n {
					lastIdx = n - 1
				}
				prevW := utf8.RuneCountInString(x.Labels[lastIdx]) * 8
				rightEdge := (float64(lastIdx)+0.5)/float64(n)*float64(axisW) + float64(prevW)/2
				if rightEdge+10 <= float64(axisW-finalW) {
					break
				}
				lc--
				reduced = true
			}
			if reduced {
				x.LabelCount = lc
			}
		}
	}
}

func yAxisSeriesBounds(list charts.GenericSeriesList, yAxisIndex int) (lo, hi float64, ok bool) {
	null := charts.GetNullValue()
	for _, s := range list {
		if s.YAxisIndex != yAxisIndex {
			continue
		}
		for _, v := range s.Values {
			if math.IsNaN(v) || math.IsInf(v, 0) || v >= null/2 {
				continue
			}
			if !ok {
				lo, hi, ok = v, v, true
				continue
			}
			if v < lo {
				lo = v
			}
			if v > hi {
				hi = v
			}
		}
	}
	return lo, hi, ok
}

// niceBounds widens lo..hi outward to multiples of a round step (1, 2 or 5
// times a power of ten) that splits it into about five intervals, and
// returns the step.
func niceBounds(lo, hi float64) (float64, float64, float64) {
	raw := (hi - lo) / 5
	p := math.Pow(10, math.Floor(math.Log10(raw)))
	step := 10 * p
	for _, m := range []float64{1, 2, 5} {
		if m*p >= raw {
			step = m * p
			break
		}
	}
	return math.Floor(lo/step+1e-9) * step, math.Ceil(hi/step-1e-9) * step, step
}

// formatValue formats axis and data values: as go-analyze does (two
// decimals, then k, M, ...) from 1 up, and with three significant digits
// below 1, where two decimals would print 0.012, 0.010 and 0.008 all as 0.01.
func formatValue(v float64) string {
	if a := math.Abs(v); a == 0 || a >= 1 {
		return trimDecimalZeros(charts.FormatValueHumanizeShort(v, 2, false))
	}
	s := strconv.FormatFloat(v, 'f', 2-int(math.Floor(math.Log10(math.Abs(v)))), 64)
	return strings.TrimRight(strings.TrimRight(s, "0"), ".")
}

func trimDecimalZeros(s string) string {
	dot := strings.IndexByte(s, '.')
	if dot < 0 {
		return s
	}
	end := dot + 1
	for end < len(s) && s[end] >= '0' && s[end] <= '9' {
		end++
	}
	return strings.TrimRight(strings.TrimRight(s[:end], "0"), ".") + s[end:]
}

// saturatedShare is the fraction of (sampled) pixels with a saturated colour.
// Series are drawn in saturated colours; axes, grid lines and labels are gray.
func saturatedShare(img image.Image) float64 {
	b := img.Bounds()
	const stride = 2
	var sampled, saturated int
	for y := b.Min.Y; y < b.Max.Y; y += stride {
		for x := b.Min.X; x < b.Max.X; x += stride {
			r, g, bl, _ := img.At(x, y).RGBA()
			sampled++
			if chroma(r>>8, g>>8, bl>>8) > 40 {
				saturated++
			}
		}
	}
	if sampled == 0 {
		return 0
	}
	return float64(saturated) / float64(sampled)
}

func chroma(r, g, b uint32) uint32 {
	hi, lo := max(r, g, b), min(r, g, b)
	return hi - lo
}
